-- The store panel reads its board every 5 seconds, and each read walked through every order and route
-- the store ever had, only to number them ("R-12", "#345"), and listed every conversation not yet
-- deleted by the close of the day. The answer stays the same shape and the numbers stay the same; only
-- the work changes: it now follows what is on screen, not the store's age.
--
-- One visible change: a conversation leaves the list 12 hours after its last message, like the
-- finished orders, unless the shift or the delivery is still open. No message is deleted here.
begin;

-- =========================================================
-- INDEXES
-- =========================================================
-- Counting what came before the oldest thing on screen. The first one replaces an index without the id.
create index orders_restaurant_position_idx on public.orders (restaurant_id, created_at, id);
drop index public.orders_restaurant_created_idx;
create index routes_restaurant_position_idx on public.routes (restaurant_id, created_at, id);
-- What is on screen: still in play, or touched in the last hours.
create index deliveries_restaurant_open_idx on public.deliveries (restaurant_id)
  where status not in ('DELIVERED','CANCELLED');
create index deliveries_restaurant_updated_idx on public.deliveries (restaurant_id, updated_at);
create index delivery_attempts_far_idx on public.delivery_attempts (restaurant_id, reported_at)
  where outcome = 'DELIVERED' and far_from_address;

-- =========================================================
-- BOARD: couriers, routes, orders and occurrences
-- =========================================================
create or replace function private.operations_board_core(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_since timestamptz := clock_timestamp() - interval '12 hours';
  v_restaurant public.restaurants;
  v_shifts jsonb;
  v_routes jsonb;
  v_orders jsonb;
  v_issues jsonb;
  -- What is on screen, found first: as a list, the rest of the read goes straight to those rows.
  v_shown uuid[];
  -- The oldest thing on screen that needs a number, and how many came before it.
  v_from_at timestamptz;
  v_from_id uuid;
  v_before bigint;
begin
  if auth.uid() is null then
    raise exception 'RPM_AUTH_REQUIRED' using errcode='28000';
  end if;
  if not private.is_restaurant_member(p_restaurant_id) then
    raise exception 'RPM_MEMBER_REQUIRED' using errcode='42501';
  end if;
  select * into v_restaurant from public.restaurants where id = p_restaurant_id and is_active;
  if not found then
    raise exception 'RPM_MEMBER_REQUIRED' using errcode='42501';
  end if;

  -- Couriers on an open shift, first come first served.
  select coalesce(jsonb_agg(jsonb_build_object(
      'shiftId', s.id,
      'name', p.name,
      'status', s.status,
      'linkActive', rc.status = 'ACTIVE',
      'requestedAt', s.requested_at,
      'availableSince', s.available_since)
    order by s.available_since nulls last, s.requested_at, s.id), '[]')
    into v_shifts
    from public.courier_shifts s
    join public.couriers c on c.id = s.courier_id
    join public.profiles p on p.id = c.user_id
    join public.restaurant_couriers rc on rc.id = s.restaurant_courier_id
    where s.restaurant_id = p_restaurant_id and s.status not in ('ENDED','REJECTED');

  -- Active routes, and today's completed ones while the courier is still on shift.
  v_shown := array(
    select r.id from public.routes r
      where r.restaurant_id = p_restaurant_id and r.status in ('PREPARING','ON_ROUTE','RETURNING')
    union
    select r.id from public.courier_shifts s
      join public.routes r on r.courier_shift_id = s.id
      where s.restaurant_id = p_restaurant_id and s.status not in ('ENDED','REJECTED')
        and r.status = 'COMPLETED' and r.completed_at >= v_since);
  -- The reference is the route's position in the store's history (R-1, R-2...): how many came before
  -- the oldest one shown, then one by one from there.
  with candidates as materialized (
    select r.created_at, r.id from public.routes r where r.id = any(v_shown)
  )
  select c.created_at, c.id into v_from_at, v_from_id from candidates c order by c.created_at, c.id limit 1;
  select count(*) into v_before from public.routes r
    where r.restaurant_id = p_restaurant_id and (r.created_at, r.id) < (v_from_at, v_from_id);
  with numbered as materialized (
    select r.id, v_before + row_number() over (order by r.created_at, r.id) as number
      from public.routes r
      where r.restaurant_id = p_restaurant_id and (r.created_at, r.id) >= (v_from_at, v_from_id)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id,
      'reference', 'R-' || n.number,
      'shiftId', r.courier_shift_id,
      'status', r.status,
      'compositionVersion', r.composition_version,
      'pickupReleasedAt', r.pickup_released_at,
      'startedAt', r.started_at,
      'deliveryIds', (select coalesce(jsonb_agg(rd.delivery_id order by rd.sequence), '[]')
        from public.route_deliveries rd where rd.route_id = r.id),
      'retryDeliveryIds', (select coalesce(jsonb_agg(rd.delivery_id order by rd.retry_queued_at), '[]')
        from public.route_deliveries rd where rd.route_id = r.id and rd.retry_queued_at is not null))
    order by r.created_at desc, r.id), '[]')
    into v_routes
    from public.routes r
    join numbered n on n.id = r.id
    where r.id = any(v_shown);

  -- Orders still in play, today's finished ones and everything on a shown route.
  v_shown := array(
    select d.id from public.deliveries d
      where d.restaurant_id = p_restaurant_id and d.status not in ('DELIVERED','CANCELLED')
    union
    select d.id from public.deliveries d
      where d.restaurant_id = p_restaurant_id and d.updated_at >= v_since
    union
    select rd.delivery_id from public.route_deliveries rd where rd.route_id = any(v_shown));
  -- Without a store reference the order gets its position in the store's history, counted like the
  -- routes' and only when some order on screen needs it.
  with candidates as materialized (
    select o.created_at, o.id from public.deliveries d
      join public.orders o on o.id = d.order_id
      where d.id = any(v_shown) and nullif(btrim(o.reference), '') is null
  )
  select c.created_at, c.id into v_from_at, v_from_id from candidates c order by c.created_at, c.id limit 1;
  select count(*) into v_before from public.orders o
    where o.restaurant_id = p_restaurant_id and (o.created_at, o.id) < (v_from_at, v_from_id);
  with numbered as materialized (
    select o.id, v_before + row_number() over (order by o.created_at, o.id) as number
      from public.orders o
      where o.restaurant_id = p_restaurant_id and (o.created_at, o.id) >= (v_from_at, v_from_id)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'deliveryId', d.id,
      'orderId', o.id,
      'reference', coalesce(nullif(btrim(o.reference), ''), n.number::text),
      'customer', o.customer_name,
      'phone', o.customer_phone,
      'address', o.delivery_address,
      'neighborhood', o.neighborhood,
      'complement', o.complement,
      'notes', o.notes,
      'latitude', o.latitude,
      'longitude', o.longitude,
      'orderedAt', coalesce(o.ordered_at, o.created_at),
      'createdAt', o.created_at,
      'promisedMinutes', coalesce(o.promised_minutes, v_restaurant.default_delivery_promise_minutes),
      'orderStatus', o.status,
      'deliveryStatus', d.status,
      'failedAttempts', (select count(*) from public.delivery_attempts a
        where a.delivery_id = d.id and a.outcome = 'FAILED'
          and a.route_id = (select rd.route_id from public.route_deliveries rd
            join public.routes r on r.id = rd.route_id
            where rd.delivery_id = d.id and r.status <> 'CANCELLED'
            order by r.created_at desc limit 1)))
    order by o.created_at desc, o.id), '[]')
    into v_orders
    from public.deliveries d
    join public.orders o on o.id = d.order_id
    left join numbered n on n.id = o.id
    where d.id = any(v_shown);

  -- Failed attempts of the shown routes, open or closed.
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id,
      'deliveryId', a.delivery_id,
      'routeId', a.route_id,
      'attempt', a.attempt,
      'reason', a.reason,
      'notes', a.notes,
      'reportedAt', a.reported_at,
      'decisionDeadline', a.decision_deadline,
      'decision', a.decision,
      'decidedAt', a.decided_at,
      'decidedBy', a.decided_by)
    order by a.reported_at desc, a.id), '[]')
    into v_issues
    from jsonb_array_elements(v_routes) shown
    join public.delivery_attempts a on a.route_id = (shown->>'id')::uuid
    where a.outcome = 'FAILED';

  return jsonb_build_object(
    'serverNow', v_now,
    'restaurant', jsonb_build_object(
      'defaultPromiseMinutes', v_restaurant.default_delivery_promise_minutes,
      'issueTimeoutMinutes', v_restaurant.delivery_issue_timeout_minutes),
    'couriers', v_shifts,
    'routes', v_routes,
    'orders', v_orders,
    'issues', v_issues);
end; $$;

-- =========================================================
-- BOARD: how each stop ended, positions, links and origins (same answer; only the routes shown are read)
-- =========================================================
create or replace function private.operations_board_sources(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_board jsonb := private.operations_board_core(p_restaurant_id);
  v_routes uuid[] := array(select (r->>'id')::uuid from jsonb_array_elements(v_board->'routes') r);
  v_since timestamptz := clock_timestamp() - interval '12 hours';
begin
  -- Membership was checked by the core.
  return v_board || jsonb_build_object(
    'farDeliveries', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'deliveryId', a.delivery_id,
          'routeId', a.route_id,
          'distanceMeters', a.distance_meters,
          'reportedAt', a.reported_at)
        order by a.reported_at desc, a.id), '[]')
        from public.delivery_attempts a
        where a.restaurant_id = p_restaurant_id and a.outcome = 'DELIVERED' and a.far_from_address
          and a.reported_at >= v_since),
    -- How each stop ended on each route ("at": when it was delivered there).
    'routeOutcomes', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'routeId', x.route_id, 'deliveryId', x.delivery_id, 'outcome', x.outcome, 'at', x.at)
        order by x.route_id, x.delivery_id), '[]')
      from (
        select rd.route_id, rd.delivery_id,
          (select max(a.reported_at) from public.delivery_attempts a
            where a.route_id = rd.route_id and a.delivery_id = rd.delivery_id and a.outcome = 'DELIVERED') as at,
          case
            when exists (select 1 from public.delivery_attempts a
              where a.route_id = rd.route_id and a.delivery_id = rd.delivery_id and a.outcome = 'DELIVERED')
              then 'DELIVERED'
            when d.status = 'CANCELLED' then 'CANCELLED'
            when r.status = 'COMPLETED' or d.status = 'WAITING' or exists (
              select 1 from public.route_deliveries other
                join public.routes o on o.id = other.route_id
                where other.delivery_id = rd.delivery_id and other.route_id <> rd.route_id
                  and o.status in ('PREPARING','ON_ROUTE','RETURNING'))
              then 'RETURNED'
          end as outcome
        from public.routes r
        join public.route_deliveries rd on rd.route_id = r.id
        join public.deliveries d on d.id = rd.delivery_id
        where r.id = any(v_routes)
      ) x
      where x.outcome is not null),
    -- Last GPS point of each route on the street, if it is from the last 15 minutes.
    'routePositions', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'routeId', p.route_id, 'latitude', p.latitude, 'longitude', p.longitude, 'recordedAt', p.recorded_at)
        order by p.route_id), '[]')
      from jsonb_array_elements(v_board->'routes') shown
      join public.routes r on r.id = (shown->>'id')::uuid and r.status in ('ON_ROUTE','RETURNING')
      cross join lateral (
        select l.route_id, l.latitude::double precision as latitude, l.longitude::double precision as longitude, l.recorded_at
          from public.courier_locations l
          where l.route_id = r.id and l.recorded_at >= clock_timestamp() - interval '15 minutes'
          order by l.recorded_at desc limit 1) p),
    -- The customer's tracking link of each order on the board (the store sends it).
    'trackingTokens', (
      select coalesce(jsonb_agg(jsonb_build_object('deliveryId', d.id, 'token', d.tracking_token)
        order by d.id), '[]')
      from jsonb_array_elements(v_board->'orders') o
      join public.deliveries d on d.id = (o->>'deliveryId')::uuid
      where d.tracking_token is not null),
    -- Where each imported order on the board came from.
    'orderSources', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'deliveryId', d.id, 'source', ord.source, 'app', ord.source_app, 'externalId', ord.external_id)
        order by d.id), '[]')
      from jsonb_array_elements(v_board->'orders') o
      join public.deliveries d on d.id = (o->>'deliveryId')::uuid
      join public.orders ord on ord.id = d.order_id
      where ord.source <> 'PANEL'),
    'storeLocation', (
      select case when s.latitude is null then null
        else jsonb_build_object('latitude', s.latitude, 'longitude', s.longitude) end
      from public.restaurants s where s.id = p_restaurant_id));
end; $$;

-- =========================================================
-- BOARD: conversations of the open shifts and of the last 12 hours
-- =========================================================
create or replace function private.operations_board_shift_chat(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_board jsonb := private.operations_board_ifood(p_restaurant_id);
begin
  -- Membership was checked by the core.
  return v_board || jsonb_build_object('chats', (
    select coalesce(jsonb_agg(jsonb_build_object(
        'shiftId', c.shift_id, 'courierName', coalesce(p.name, 'Motoboy'),
        'open', s.status in ('PENDING', 'AVAILABLE', 'ON_ROUTE', 'RETURNING'),
        'unread', c.unread, 'lastAt', c.last_at, 'lastFrom', c.last_from, 'lastBody', left(c.last_body, 120))
        order by c.last_at desc, c.shift_id), '[]'::jsonb)
    from (
      select m.shift_id,
        count(*) filter (where m.sender = 'COURIER' and m.read_at is null)::integer as unread,
        max(m.created_at) as last_at,
        (array_agg(m.sender order by m.created_at desc, m.id desc))[1] as last_from,
        (array_agg(m.body order by m.created_at desc, m.id desc))[1] as last_body
      from (
        select x.shift_id from public.shift_messages x
          where x.restaurant_id = p_restaurant_id and x.created_at >= clock_timestamp() - interval '12 hours'
        union
        select o.id from public.courier_shifts o
          where o.restaurant_id = p_restaurant_id and o.status in ('PENDING', 'AVAILABLE', 'ON_ROUTE', 'RETURNING')
      ) listed
      join public.shift_messages m on m.shift_id = listed.shift_id
      group by m.shift_id
    ) c
    join public.courier_shifts s on s.id = c.shift_id
    join public.couriers k on k.id = s.courier_id
    left join public.profiles p on p.id = k.user_id));
end; $$;

create or replace function private.operations_board_customer_chats(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_board jsonb := private.operations_board_shift_chat(p_restaurant_id);
begin
  -- Membership was checked by the core.
  return v_board || jsonb_build_object('customerChats', (
    select coalesce(jsonb_agg(jsonb_build_object(
        'deliveryId', x.delivery_id, 'customerName', o.customer_name,
        'courierName', private.delivery_courier_name(x.delivery_id),
        'open', private.delivery_chat_open(d.status), 'count', x.total,
        'lastAt', x.last_at, 'lastFrom', x.last_from, 'lastBody', left(x.last_body, 120))
        order by x.last_at desc, x.delivery_id), '[]'::jsonb)
    from (
      select m.delivery_id, count(*)::integer as total, max(m.created_at) as last_at,
        (array_agg(m.sender order by m.created_at desc, m.id desc))[1] as last_from,
        (array_agg(m.body order by m.created_at desc, m.id desc))[1] as last_body
      from (
        select x.delivery_id from public.delivery_messages x
          where x.restaurant_id = p_restaurant_id and x.created_at >= clock_timestamp() - interval '12 hours'
        union
        select a.id from public.deliveries a
          where a.restaurant_id = p_restaurant_id and a.status not in ('DELIVERED','CANCELLED')
            and private.delivery_chat_open(a.status)
      ) listed
      join public.delivery_messages m on m.delivery_id = listed.delivery_id
      group by m.delivery_id
    ) x
    join public.deliveries d on d.id = x.delivery_id
    join public.orders o on o.id = d.order_id));
end; $$;

-- "create or replace" keeps the grants; said again so this file stands on its own.
revoke all on function private.operations_board_core(uuid) from public, anon, authenticated;
revoke all on function private.operations_board_sources(uuid) from public, anon, authenticated;
revoke all on function private.operations_board_shift_chat(uuid) from public, anon, authenticated;
revoke all on function private.operations_board_customer_chats(uuid) from public, anon, authenticated;

commit;
