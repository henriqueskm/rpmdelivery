-- "Fechar o dia sozinho": the store picks a time, the database closes the day by itself.
-- Forward-only; hosted application requires separate approval.
--
--   1. private.store_day_schedules: on/off, the time, and when the next close is due. A job
--      (pg_cron, every minute) runs private.close_due_days(), so the day closes with the store's
--      computer off. At the due time:
--        * nothing happened since the last close (no shift, order or delivery): no close, next day;
--        * an order still waits without a route: does not close, the panel asks the store;
--        * a courier is out on a route: waits for them to be back at the store;
--        * three hours later it closes anyway, and the report says what was pending.
--      The store may push a close 30 minutes ahead (once per press, whoever presses it).
--   2. The report also keeps each delivery of the period (how it was paid, by whom it was done), the
--      occurrences and the orders left waiting. Customers' names are not copied: they are read from
--      the order. Reports saved before this have none of it and still read as they were.
--   3. A payment may be corrected after the close: the order, that delivery in the report and the
--      report's totals change together. The first value, who corrected it and when stay in the report.
--   4. Encosta: once per courier per calendar day, as in the courier's earnings, also when the store
--      closes twice on the same day (it counted again in the second report).
begin;

-- =========================================================
-- TABLES
-- =========================================================
create table private.store_day_schedules (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  enabled boolean not null default false,
  close_time time not null default '23:30',
  -- The close as scheduled, and when it is due: later than scheduled when the store pushed it.
  planned_at timestamptz not null,
  due_at timestamptz not null,
  -- Couriers it waited for since it was due.
  waited_for text[] not null default '{}',
  updated_at timestamptz not null default now(),
  constraint store_day_schedules_due_check check (due_at >= planned_at)
);
create index store_day_schedules_due_idx on private.store_day_schedules (due_at) where enabled;
alter table private.store_day_schedules enable row level security;
revoke all on table private.store_day_schedules from public, anon, authenticated;

alter table private.store_day_closes
  add column automatic boolean not null default false,
  -- When someone at the store closed the summary of an automatic close: until then the panel opens it.
  add column seen_at timestamptz;

-- =========================================================
-- REPORT
-- =========================================================
-- What the store calls each order: its own reference, or its position in the store's history (as on
-- the board).
create function private.order_references(p_restaurant uuid, p_orders uuid[])
returns table (order_id uuid, reference text) language sql stable security definer set search_path='' as $$
  with wanted as materialized (
    select o.id, o.created_at, nullif(btrim(o.reference), '') as own
      from public.orders o where o.id = any(p_orders)
  ), oldest as materialized (
    select w.created_at, w.id from wanted w where w.own is null order by w.created_at, w.id limit 1
  ), numbered as (
    select o.id, (select count(*) from public.orders b
        where b.restaurant_id = p_restaurant and (b.created_at, b.id) < (f.created_at, f.id))
        + row_number() over (order by o.created_at, o.id) as number
      from oldest f
      join public.orders o on o.restaurant_id = p_restaurant and (o.created_at, o.id) >= (f.created_at, f.id)
  )
  select w.id, coalesce(w.own, n.number::text)
    from wanted w left join numbered n on w.own is null and n.id = w.id;
$$;

-- The totals that follow from how each delivery was paid.
create function private.recount_day_report(p_report jsonb)
returns jsonb language sql immutable set search_path='' as $$
  with paid as (
    select x->>'courierId' as courier, x->>'method' as method, coalesce((x->>'amountCents')::integer, 0) as cents
      from jsonb_array_elements(p_report->'deliveries') x
  )
  select p_report || jsonb_build_object(
    'couriers', (select coalesce(jsonb_agg(c.value || jsonb_build_object(
          'cashCents', (select coalesce(sum(cents), 0) from paid where courier = c.value->>'courierId' and method = 'CASH'),
          'cardCents', (select coalesce(sum(cents), 0) from paid where courier = c.value->>'courierId' and method = 'CARD'),
          'pixCents', (select coalesce(sum(cents), 0) from paid where courier = c.value->>'courierId' and method = 'PIX'))
        order by c.position), '[]'::jsonb)
      from jsonb_array_elements(p_report->'couriers') with ordinality as c(value, position)),
    'payments', (select jsonb_build_object(
        'paid', count(*) filter (where method = 'PAID'),
        'cashCents', coalesce(sum(cents) filter (where method = 'CASH'), 0),
        'cardCents', coalesce(sum(cents) filter (where method = 'CARD'), 0),
        'pixCents', coalesce(sum(cents) filter (where method = 'PIX'), 0),
        'notInformed', count(*) filter (where method is null))
      from paid));
$$;

-- The report of [p_from, p_to). Couriers by name; amounts in cents.
create or replace function private.day_report(p_restaurant uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language sql stable security definer set search_path='' as $$
  with delivered as materialized (
    -- Each delivery done in the period, by whom, with what the courier earned and collected.
    select a.delivery_id, d.order_id, a.reported_at, r.courier_id, coalesce(a.courier_fee_cents, 0) as fee,
           o.payment_method as method, o.amount_due_cents as due
      from public.delivery_attempts a
      join public.routes r on r.id = a.route_id
      join public.deliveries d on d.id = a.delivery_id
      join public.orders o on o.id = d.order_id
      where r.restaurant_id = p_restaurant and a.outcome = 'DELIVERED'
        and a.reported_at >= p_from and a.reported_at < p_to
  ), encosta as (
    -- The encosta counts once per courier per day, with the day's first shift, as in the courier's
    -- earnings: a second close on the same day does not count it again.
    select s.courier_id, sum(coalesce(s.shift_fee_cents, 0))::integer as fee
      from public.courier_shifts s
      where s.restaurant_id = p_restaurant and s.approved_at >= p_from and s.approved_at < p_to
        and not exists (select 1 from public.courier_shifts e
          where e.restaurant_id = p_restaurant and e.courier_id = s.courier_id
            and (e.approved_at at time zone 'America/Sao_Paulo')::date = (s.approved_at at time zone 'America/Sao_Paulo')::date
            and (e.approved_at, e.id) < (s.approved_at, s.id))
      group by s.courier_id
  ), per_courier as (
    select coalesce(e.courier_id, d.courier_id) as courier_id,
           coalesce(d.deliveries, 0) as deliveries, coalesce(e.fee, 0) as shift_fee, coalesce(d.fees, 0) as delivery_fees
      from encosta e
      full join (select courier_id, count(*)::integer as deliveries, sum(fee)::integer as fees
                 from delivered group by courier_id) d on d.courier_id = e.courier_id
  ), received as (
    select o.status, d.status as delivery_status
      from public.orders o join public.deliveries d on d.order_id = o.id
      where o.restaurant_id = p_restaurant and o.created_at >= p_from and o.created_at < p_to
  ), waiting as materialized (
    -- Without a route right now, received in this period or before it.
    select d.order_id, o.neighborhood, o.created_at
      from public.deliveries d join public.orders o on o.id = d.order_id
      where d.restaurant_id = p_restaurant and d.status = 'WAITING' and o.status = 'OPEN'
  ), occurrences as materialized (
    -- The last failed attempt of each delivery in the period, and each "Faltou item".
    (select distinct on (a.delivery_id) d.order_id, r.courier_id, a.reported_at, 'FAILED' as kind,
        a.reason::text as reason, a.decision, d.status::text as delivery_status
      from public.delivery_attempts a
      join public.routes r on r.id = a.route_id
      join public.deliveries d on d.id = a.delivery_id
      where a.restaurant_id = p_restaurant and a.outcome = 'FAILED'
        and a.reported_at >= p_from and a.reported_at < p_to
      order by a.delivery_id, a.reported_at desc, a.id)
    union all
    select d.order_id, m.courier_id, m.reported_at, 'MISSING_ITEMS', null, m.resolution, d.status::text
      from public.missing_item_reports m
      join public.deliveries d on d.id = m.delivery_id
      where m.restaurant_id = p_restaurant and m.reported_at >= p_from and m.reported_at < p_to
  ), refs as materialized (
    select * from private.order_references(p_restaurant, array(
      select order_id from delivered union select order_id from waiting union select order_id from occurrences))
  )
  select private.recount_day_report(jsonb_build_object(
    'periodStart', p_from,
    'periodEnd', p_to,
    'couriers', coalesce((select jsonb_agg(jsonb_build_object(
        'courierId', c.courier_id, 'name', p.name, 'deliveries', c.deliveries,
        'shiftFeeCents', c.shift_fee, 'deliveryFeesCents', c.delivery_fees,
        'totalCents', c.shift_fee + c.delivery_fees)
        order by p.name, c.courier_id)
      from per_courier c
      join public.couriers k on k.id = c.courier_id
      join public.profiles p on p.id = k.user_id), '[]'::jsonb),
    'orders', (select jsonb_build_object(
        'received', count(*),
        'delivered', count(*) filter (where status = 'DELIVERED'),
        'cancelled', count(*) filter (where status = 'CANCELLED'),
        'waiting', count(*) filter (where status = 'OPEN' and delivery_status = 'WAITING'),
        'onTheWay', count(*) filter (where status not in ('DELIVERED', 'CANCELLED')
          and not (status = 'OPEN' and delivery_status = 'WAITING')))
      from received),
    'deliveries', coalesce((select jsonb_agg(jsonb_build_object(
        'deliveryId', x.delivery_id, 'courierId', x.courier_id, 'reference', n.reference,
        'at', x.reported_at, 'method', x.method, 'amountCents', x.due)
        order by x.reported_at, x.delivery_id)
      from delivered x join refs n on n.order_id = x.order_id), '[]'::jsonb),
    'waitingOrders', coalesce((select jsonb_agg(jsonb_build_object(
        'reference', n.reference, 'neighborhood', w.neighborhood) order by w.created_at, w.order_id)
      from waiting w join refs n on n.order_id = w.order_id), '[]'::jsonb),
    'occurrences', coalesce((select jsonb_agg(jsonb_build_object(
        'kind', x.kind, 'reference', n.reference, 'courier', p.name, 'reason', x.reason,
        'decision', x.decision, 'deliveryStatus', x.delivery_status)
        order by x.reported_at, x.order_id)
      from occurrences x
      join refs n on n.order_id = x.order_id
      join public.couriers k on k.id = x.courier_id
      join public.profiles p on p.id = k.user_id), '[]'::jsonb)));
$$;

-- What the store reads: the report, with the customer of each delivery and who corrected a payment.
create function private.day_report_view(p_report jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when p_report ? 'deliveries' then p_report || jsonb_build_object('deliveries', (
    select coalesce(jsonb_agg(x.value || jsonb_build_object(
        'customer', o.customer_name, 'neighborhood', o.neighborhood, 'correctedBy', p.name)
        order by x.position), '[]'::jsonb)
      from jsonb_array_elements(p_report->'deliveries') with ordinality as x(value, position)
      left join public.deliveries d on d.id = (x.value->>'deliveryId')::uuid
      left join public.orders o on o.id = d.order_id
      left join public.profiles p on p.id = (x.value->>'correctedBy')::uuid))
    else p_report end;
$$;

create function private.day_close_view(c private.store_day_closes)
returns jsonb language sql stable security definer set search_path='' as $$
  select private.day_report_view(c.report) || jsonb_build_object('automatic', c.automatic, 'closedBy',
    case when c.automatic then null else coalesce((select p.name from public.profiles p where p.id = c.closed_by), 'Conta excluída') end);
$$;

-- The last 60 closes, newest first, with what each line of the list says.
create function private.day_close_list(p_restaurant uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'periodStart', c.period_start, 'closedAt', c.closed_at, 'automatic', c.automatic,
      'closedBy', case when c.automatic then 'Fechamento automático' else coalesce(p.name, 'Conta excluída') end,
      'deliveries', (select coalesce(sum((x->>'deliveries')::integer), 0) from jsonb_array_elements(c.report->'couriers') x),
      'collectedCents', (c.report->'payments'->>'cashCents')::bigint + (c.report->'payments'->>'cardCents')::bigint
        + (c.report->'payments'->>'pixCents')::bigint,
      'corrected', coalesce(c.report->'deliveries' @> '[{"was":{}}]'::jsonb, false))
      order by c.closed_at desc), '[]'::jsonb)
    from (select * from private.store_day_closes
            where restaurant_id = p_restaurant order by closed_at desc limit 60) c
    left join public.profiles p on p.id = c.closed_by;
$$;

create or replace function public.get_day_close(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
begin
  perform private.require_member_to_read(p_restaurant_id);
  return jsonb_build_object(
    'openShifts', private.open_shifts(p_restaurant_id),
    'preview', private.day_report_view(private.day_report(p_restaurant_id, private.day_period_start(p_restaurant_id, v_now), v_now)),
    'closes', private.day_close_list(p_restaurant_id));
end; $$;

-- "Dias fechados", in Relatórios: the list alone.
create function public.get_closed_days(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.require_member_to_read(p_restaurant_id);
  return private.day_close_list(p_restaurant_id);
end; $$;

create or replace function public.get_day_close_report(p_restaurant_id uuid, p_close_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_close private.store_day_closes;
begin
  perform private.require_member_to_read(p_restaurant_id);
  select * into v_close from private.store_day_closes c
    where c.id = p_close_id and c.restaurant_id = p_restaurant_id;
  if not found then
    raise exception 'RPM_DAY_CLOSE_NOT_FOUND' using errcode='P0002';
  end if;
  return private.day_close_view(v_close);
end; $$;

-- =========================================================
-- CLOSING
-- =========================================================
-- close_store_day as it was (20261205120000), for whoever closes it: a member, or the schedule.
create function private.close_day(p_restaurant_id uuid, p_request_id uuid, p_actor uuid, p_automatic boolean, p_waited_for text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz;
  v_from timestamptz;
  v_close private.store_day_closes;
  v_ended jsonb;
  v_report jsonb;
begin
  -- One close at a time per store: two counters pressing it together make one close, then a second
  -- one for the (empty) moment between them, never two overlapping periods. "No key update" still
  -- lets orders and routes of the store be saved meanwhile.
  perform 1 from public.restaurants where id = p_restaurant_id for no key update;

  select * into v_close from private.store_day_closes
    where restaurant_id = p_restaurant_id and client_request_id = p_request_id;
  if found then
    return jsonb_build_object('closeId', v_close.id, 'created', false, 'report', private.day_close_view(v_close));
  end if;

  v_now := clock_timestamp();
  v_from := private.day_period_start(p_restaurant_id, v_now);

  -- Lock first, check after, in two statements: a statement that waited for a lock still sees the
  -- rows as they were before the wait (READ COMMITTED), so a route the store created meanwhile would
  -- be missed. The next statement takes a fresh look. Shifts are locked in id order.
  perform 1 from public.courier_shifts s
    where s.restaurant_id = p_restaurant_id and s.status in ('PENDING', 'AVAILABLE')
    order by s.id
    for update;
  with ended as (
    update public.courier_shifts s set status = 'ENDED', ended_at = v_now, ended_by = p_actor
      where s.restaurant_id = p_restaurant_id and s.status in ('PENDING', 'AVAILABLE')
        and not exists (select 1 from public.routes r
          where r.courier_shift_id = s.id and r.status in ('PREPARING', 'ON_ROUTE', 'RETURNING'))
      returning s.courier_id
  )
  select coalesce(jsonb_agg(p.name order by p.name), '[]'::jsonb) into v_ended
    from ended e
    join public.couriers k on k.id = e.courier_id
    join public.profiles p on p.id = k.user_id;

  v_report := private.day_report(p_restaurant_id, v_from, v_now) || jsonb_build_object(
    'endedShifts', v_ended,
    -- Still out on a route: their shift goes on until they come back.
    'stillOut', (select coalesce(jsonb_agg(x->>'name' order by x->>'name'), '[]'::jsonb)
      from jsonb_array_elements(private.open_shifts(p_restaurant_id)) x),
    'waitedFor', to_jsonb(p_waited_for));

  insert into private.store_day_closes (restaurant_id, period_start, closed_at, closed_by, client_request_id, report, automatic)
    values (p_restaurant_id, v_from, v_now, p_actor, p_request_id, v_report, p_automatic)
    returning * into v_close;
  -- Also when no shift ended: an open panel shows the summary at once.
  perform private.live_signal('store:' || p_restaurant_id);
  return jsonb_build_object('closeId', v_close.id, 'created', true, 'report', private.day_close_view(v_close));
end; $$;

-- The first time the clock of the store shows p_time after p_after.
create function private.next_day_close(p_time time, p_after timestamptz)
returns timestamptz language sql immutable set search_path='' as $$
  select case when today.at > p_after then today.at
      else (((p_after at time zone 'America/Sao_Paulo')::date + 1) + p_time) at time zone 'America/Sao_Paulo' end
    from (select ((p_after at time zone 'America/Sao_Paulo')::date + p_time) at time zone 'America/Sao_Paulo' as at) today;
$$;

create function private.advance_day_schedule(p_restaurant_id uuid, p_now timestamptz)
returns void language sql security definer set search_path='' as $$
  update private.store_day_schedules s
    set planned_at = n.at, due_at = n.at, waited_for = '{}', updated_at = p_now
    from (select restaurant_id, private.next_day_close(close_time, greatest(planned_at, p_now)) as at
            from private.store_day_schedules where restaurant_id = p_restaurant_id) n
    where s.restaurant_id = n.restaurant_id;
$$;

-- Something to close: a shift still open, or an order or a delivery since the last close.
create function private.day_has_activity(p_restaurant_id uuid, p_now timestamptz)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.courier_shifts s
      where s.restaurant_id = p_restaurant_id and s.status in ('PENDING', 'AVAILABLE', 'ON_ROUTE', 'RETURNING'))
    or exists (select 1 from public.orders o
      where o.restaurant_id = p_restaurant_id and o.created_at >= private.day_period_start(p_restaurant_id, p_now))
    or exists (select 1 from public.delivery_attempts a
      where a.restaurant_id = p_restaurant_id and a.outcome = 'DELIVERED'
        and a.reported_at >= private.day_period_start(p_restaurant_id, p_now));
$$;

-- What holds a close that is due: an order without a route (the store decides), a courier out, or null.
create function private.day_close_blocked_by(p_restaurant_id uuid, p_now timestamptz)
returns text language sql stable security definer set search_path='' as $$
  select case
    when not private.day_has_activity(p_restaurant_id, p_now) then null
    when exists (select 1 from public.deliveries d join public.orders o on o.id = d.order_id
      where d.restaurant_id = p_restaurant_id and d.status = 'WAITING' and o.status = 'OPEN') then 'ORDERS'
    when exists (select 1 from public.routes r
      where r.restaurant_id = p_restaurant_id and r.status in ('PREPARING', 'ON_ROUTE', 'RETURNING')) then 'ROUTES'
  end;
$$;

create function private.day_close_wait_limit() returns interval language sql immutable set search_path='' as $$
  select interval '3 hours';
$$;

-- Run every minute. One store failing never holds the others.
create function private.close_due_days()
returns integer language plpgsql security definer set search_path='' as $$
declare
  v_store uuid;
  v_now timestamptz;
  v_schedule private.store_day_schedules;
  v_blocked text;
  v_closed integer := 0;
begin
  for v_store in
    select s.restaurant_id from private.store_day_schedules s
      join public.restaurants r on r.id = s.restaurant_id
      where s.enabled and s.due_at <= clock_timestamp() and r.is_active
      order by s.due_at, s.restaurant_id
  loop
    begin
      -- The store first, then its schedule: the order close_store_day locks them in. Someone closing
      -- it right now holds the store: next minute.
      perform 1 from public.restaurants where id = v_store for no key update skip locked;
      if not found then continue; end if;
      v_now := clock_timestamp();
      select * into v_schedule from private.store_day_schedules
        where restaurant_id = v_store and enabled and due_at <= v_now for update;
      if not found then continue; end if;

      v_blocked := private.day_close_blocked_by(v_store, v_now);
      if v_blocked is not null and v_now < v_schedule.due_at + private.day_close_wait_limit() then
        update private.store_day_schedules s set waited_for = w.names
          from (select array(select n from unnest(v_schedule.waited_for) n
                  union
                  select p.name from public.routes r
                    join public.couriers k on k.id = r.courier_id
                    join public.profiles p on p.id = k.user_id
                    where r.restaurant_id = v_store and r.status in ('PREPARING', 'ON_ROUTE', 'RETURNING')
                  order by 1) as names) w
          where s.restaurant_id = v_store and s.waited_for is distinct from w.names;
        continue;
      end if;

      if private.day_has_activity(v_store, v_now) then
        perform private.close_day(v_store, gen_random_uuid(), null, true, v_schedule.waited_for);
        v_closed := v_closed + 1;
      end if;
      perform private.advance_day_schedule(v_store, v_now);
    exception when others then
      raise warning 'Automatic day close of store % failed: % (%)', v_store, sqlerrm, sqlstate;
    end;
  end loop;
  return v_closed;
end; $$;

create or replace function public.close_store_day(p_restaurant_id uuid, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_answer jsonb;
begin
  perform private.require_restaurant_member(p_restaurant_id);
  if p_request_id is null then
    raise exception 'RPM_REQUEST_ID_REQUIRED' using errcode='22023';
  end if;
  v_answer := private.close_day(p_restaurant_id, p_request_id, auth.uid(), false, '{}');
  -- Closed by hand when the automatic close was due or about to be: that was today's close.
  if (v_answer->>'created')::boolean and exists (select 1 from private.store_day_schedules
      where restaurant_id = p_restaurant_id and enabled and due_at <= clock_timestamp() + interval '10 minutes') then
    perform private.advance_day_schedule(p_restaurant_id, clock_timestamp());
  end if;
  return v_answer;
end; $$;

-- =========================================================
-- THE STORE'S CHOICE (Dados da loja)
-- =========================================================
create or replace function public.get_route_settings(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v public.restaurants;
  v_day private.store_day_schedules;
begin
  if auth.uid() is null then
    raise exception 'RPM_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if not private.is_restaurant_member(p_restaurant_id) then
    raise exception 'RPM_MEMBER_REQUIRED' using errcode = '42501';
  end if;
  select * into v from public.restaurants where id = p_restaurant_id;
  select * into v_day from private.store_day_schedules where restaurant_id = p_restaurant_id;
  return jsonb_build_object(
    'maxStops', v.route_max_stops,
    'maxDetourMinutes', v.route_max_detour_minutes,
    'neighborMeters', v.route_neighbor_meters,
    'autoDispatch', v.auto_dispatch,
    'autoDispatchHoldMinutes', v.auto_dispatch_hold_minutes,
    'deliveryCodeRequired', v.delivery_code_required,
    'dayClose', jsonb_build_object(
      'on', coalesce(v_day.enabled, false),
      'time', to_char(coalesce(v_day.close_time, '23:30'::time), 'HH24:MI'),
      'nextAt', case when v_day.enabled then v_day.due_at end),
    'canEdit', private.is_restaurant_manager(p_restaurant_id));
end; $$;

-- Owner or manager. Saving what is already saved changes nothing, a pushed close included.
create function public.set_day_close_schedule(p_restaurant_id uuid, p_on boolean, p_time time)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_time time := date_trunc('minute', p_time);
  v_next timestamptz;
begin
  if auth.uid() is null then
    raise exception 'RPM_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if not private.is_restaurant_manager(p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode = '42501';
  end if;
  if p_on is null or p_time is null or p_time = '24:00'::time then
    raise exception 'RPM_DAY_SCHEDULE_INVALID' using errcode = '22023';
  end if;
  v_next := private.next_day_close(v_time, v_now);
  insert into private.store_day_schedules as s (restaurant_id, enabled, close_time, planned_at, due_at)
    values (p_restaurant_id, p_on, v_time, v_next, v_next)
    on conflict (restaurant_id) do update
      set enabled = excluded.enabled, close_time = excluded.close_time, planned_at = excluded.planned_at,
        due_at = excluded.due_at, waited_for = '{}', updated_at = v_now
      where (s.enabled, s.close_time) is distinct from (excluded.enabled, excluded.close_time);
  perform private.live_signal('store:' || p_restaurant_id);
  return public.get_route_settings(p_restaurant_id);
end; $$;

-- =========================================================
-- THE PANEL
-- =========================================================
-- The next close, and what holds it once it is due.
create function private.day_close_status(p_restaurant_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('dueAt', s.due_at, 'plannedAt', s.planned_at,
      'limitAt', s.due_at + private.day_close_wait_limit(),
      -- Asked only when the close is near: a day off gets no warning, since nothing will be closed.
      'closes', s.due_at <= clock_timestamp() + interval '1 hour'
        and private.day_has_activity(p_restaurant_id, clock_timestamp()),
      'blockedBy', case when s.due_at <= clock_timestamp()
        then private.day_close_blocked_by(p_restaurant_id, clock_timestamp()) end)
    from private.store_day_schedules s where s.restaurant_id = p_restaurant_id and s.enabled;
$$;

alter function public.get_operations_board(uuid) set schema private;
alter function private.get_operations_board(uuid) rename to operations_board_location_off;

create function public.get_operations_board(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_board jsonb := private.operations_board_location_off(p_restaurant_id);
begin
  -- Membership was checked by the core.
  return v_board || jsonb_build_object(
    'dayClose', private.day_close_status(p_restaurant_id),
    -- The last close, when it was automatic and nobody has seen its summary yet.
    'daySummary', (select case when c.automatic and c.seen_at is null and c.closed_at >= clock_timestamp() - interval '7 days'
        then c.id end
      from private.store_day_closes c where c.restaurant_id = p_restaurant_id order by c.closed_at desc limit 1));
end; $$;

-- "Adiar 30 min", any active member. p_due_at is the close the store was looking at: pressed twice, or
-- at two counters, it moves once.
create function public.postpone_day_close(p_restaurant_id uuid, p_due_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_schedule private.store_day_schedules;
  v_due timestamptz;
begin
  perform private.require_restaurant_member(p_restaurant_id);
  select * into v_schedule from private.store_day_schedules
    where restaurant_id = p_restaurant_id and enabled for update;
  if found and v_schedule.due_at = p_due_at then
    v_due := date_trunc('minute', greatest(v_schedule.due_at, v_now)) + interval '30 minutes';
    -- Never into the next day's close.
    if v_due > v_schedule.planned_at + interval '12 hours' then
      raise exception 'RPM_DAY_CLOSE_POSTPONE_LIMIT' using errcode='55000';
    end if;
    update private.store_day_schedules set due_at = v_due, waited_for = '{}', updated_at = v_now
      where restaurant_id = p_restaurant_id;
    perform private.live_signal('store:' || p_restaurant_id);
  end if;
  return private.day_close_status(p_restaurant_id);
end; $$;

-- Back to the scheduled time, while it has not passed.
create function public.restore_day_close(p_restaurant_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform private.require_restaurant_member(p_restaurant_id);
  update private.store_day_schedules set due_at = planned_at, updated_at = clock_timestamp()
    where restaurant_id = p_restaurant_id and enabled and planned_at > clock_timestamp() and due_at <> planned_at;
  if found then perform private.live_signal('store:' || p_restaurant_id); end if;
  return private.day_close_status(p_restaurant_id);
end; $$;

create function public.mark_day_close_seen(p_restaurant_id uuid, p_close_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.require_restaurant_member(p_restaurant_id);
  update private.store_day_closes set seen_at = clock_timestamp()
    where id = p_close_id and restaurant_id = p_restaurant_id and seen_at is null;
  if found then perform private.live_signal('store:' || p_restaurant_id); end if;
end; $$;

-- How a delivery of a closed day was really paid. Any active member; the report says who and when.
create function public.correct_day_payment(
  p_restaurant_id uuid, p_close_id uuid, p_delivery_id uuid, p_method text, p_amount_cents integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_close private.store_day_closes;
  v_position integer;
  v_old jsonb;
  v_was jsonb;
  v_new jsonb;
begin
  perform private.require_restaurant_member(p_restaurant_id);
  if p_method is null then
    raise exception 'RPM_ORDER_FIELDS' using errcode='22023', detail='payment';
  end if;
  perform private.check_order_payment(p_method, p_amount_cents, null);
  select * into v_close from private.store_day_closes
    where id = p_close_id and restaurant_id = p_restaurant_id for update;
  if not found then
    raise exception 'RPM_DAY_CLOSE_NOT_FOUND' using errcode='P0002';
  end if;
  select x.position - 1, x.value into v_position, v_old
    from jsonb_array_elements(v_close.report->'deliveries') with ordinality as x(value, position)
    where x.value->>'deliveryId' = p_delivery_id::text;
  if not found then
    raise exception 'RPM_DAY_PAYMENT_NOT_FOUND' using errcode='P0002';
  end if;
  v_new := jsonb_build_object('method', p_method, 'amountCents', p_amount_cents);
  if v_new = jsonb_build_object('method', v_old->'method', 'amountCents', v_old->'amountCents') then
    return private.day_close_view(v_close);
  end if;

  -- The first value stays; back to it, the correction is gone.
  v_was := coalesce(v_old->'was', jsonb_build_object('method', v_old->'method', 'amountCents', v_old->'amountCents'));
  v_new := (v_old - '{was,correctedBy,correctedAt}'::text[]) || v_new || case when v_was = v_new then '{}'::jsonb
    else jsonb_build_object('was', v_was, 'correctedBy', auth.uid(), 'correctedAt', clock_timestamp()) end;
  update private.store_day_closes
    set report = private.recount_day_report(jsonb_set(report, array['deliveries', v_position::text], v_new))
    where id = v_close.id returning * into v_close;
  update public.orders o set payment_method = p_method, amount_due_cents = p_amount_cents, change_for_cents = null
    from public.deliveries d
    where d.id = p_delivery_id and d.restaurant_id = p_restaurant_id and o.id = d.order_id;
  return private.day_close_view(v_close);
end; $$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on function
  private.order_references(uuid, uuid[]), private.recount_day_report(jsonb),
  private.day_report(uuid, timestamptz, timestamptz), private.day_report_view(jsonb),
  private.day_close_view(private.store_day_closes), private.day_close_list(uuid),
  private.close_day(uuid, uuid, uuid, boolean, text[]), private.next_day_close(time, timestamptz),
  private.advance_day_schedule(uuid, timestamptz), private.day_has_activity(uuid, timestamptz),
  private.day_close_blocked_by(uuid, timestamptz), private.day_close_wait_limit(), private.close_due_days(),
  private.day_close_status(uuid), private.operations_board_location_off(uuid)
  from public, anon, authenticated;
revoke all on function
  public.get_closed_days(uuid), public.set_day_close_schedule(uuid, boolean, time),
  public.get_operations_board(uuid), public.postpone_day_close(uuid, timestamptz), public.restore_day_close(uuid),
  public.mark_day_close_seen(uuid, uuid), public.correct_day_payment(uuid, uuid, uuid, text, integer)
  from public, anon;
grant execute on function
  public.get_closed_days(uuid), public.set_day_close_schedule(uuid, boolean, time),
  public.get_operations_board(uuid), public.postpone_day_close(uuid, timestamptz), public.restore_day_close(uuid),
  public.mark_day_close_seen(uuid, uuid), public.correct_day_payment(uuid, uuid, uuid, text, integer)
  to authenticated;

-- =========================================================
-- THE JOB (hosted project; the test databases have no pg_cron and call the function themselves)
-- =========================================================
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available: days do not close by themselves here';
    return;
  end if;
  create extension if not exists pg_cron with schema pg_catalog;
  perform cron.schedule('close-store-days', '* * * * *', 'select private.close_due_days()');
  -- pg_cron keeps every run forever.
  perform cron.schedule('close-store-days-history', '17 8 * * *',
    $job$delete from cron.job_run_details where end_time < now() - interval '7 days'$job$);
end $$;

notify pgrst, 'reload schema';
commit;
