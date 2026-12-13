-- Código na entrega também fora do iFood: a loja escolhe pedir ao cliente os 4 últimos números do
-- telefone dele para o motoboy concluir a entrega.
-- Forward-only; hosted application requires separate approval.
--
-- The store stops handing paper slips to the courier, so the courier never sees the customer's
-- phone (get_courier_route never had it, 20261112200000). With the option on, a stop asks for a code
-- at the door when:
--   * the order is not iFood's (iFood has its own code, 20261212120000), and
--   * the order has the customer's mobile (customer_phone; app contacts and marketplace numbers stay
--     in customer_contact and never count).
-- The code is the last 4 digits of that mobile. The customer already knows it; the tracking page
-- tells them a code will be asked, without showing it.
--
--   1. get_courier_route: codeRequired for that stop too, and codeKind 'STORE' (iFood's: 'IFOOD').
--      The app shows "Digitar código de entrega" in the place of the "Entregue" swipe.
--   2. complete_delivery_with_code: the app sends the 4 digits; the database compares them and, when
--      they match, completes the delivery as the courier (complete_delivery, every rule of "Entregue").
--      A wrong code answers outcome WRONG_CODE (counted, not raised, so the count survives); after 10
--      the stop refuses more tries (RPM_DELIVERY_CODE_LOCKED) and the courier reports "Não consegui
--      entregar" or calls the store. The digits are never stored.
--   3. complete_delivery without the code is refused (RPM_DELIVERY_CODE_REQUIRED) for such a stop.
--   4. The store can still mark it "Entregue" in the panel (store_complete_delivery): its own decision,
--      for a dead phone or a customer who does not know the code.
-- Turning the option on or off changes the stops still on the street at once.
begin;

alter table public.restaurants add column delivery_code_required boolean not null default false;

create table private.store_delivery_codes (
  delivery_id uuid primary key references public.deliveries(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  wrong_attempts integer not null default 0,
  last_wrong_at timestamptz,
  -- The right code was typed; the delivery is completed in the same command.
  verified_at timestamptz,
  constraint store_delivery_codes_attempts_check check (wrong_attempts >= 0)
);
alter table private.store_delivery_codes enable row level security;

-- The code this delivery asks for at the door, or null when it asks for none.
create function private.store_delivery_code(p_delivery_id uuid)
returns text language sql stable security definer set search_path='' as $$
  select right(o.customer_phone, 4)
    from public.deliveries d
    join public.orders o on o.id = d.order_id
    join public.restaurants r on r.id = o.restaurant_id
    where d.id = p_delivery_id and r.delivery_code_required
      and o.source is distinct from 'IFOOD' and o.customer_phone is not null
$$;

-- =========================================================
-- 1. The store's choice (Dados da loja), next to the other route settings
-- =========================================================
create or replace function public.get_route_settings(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v public.restaurants;
begin
  if auth.uid() is null then
    raise exception 'RPM_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if not private.is_restaurant_member(p_restaurant_id) then
    raise exception 'RPM_MEMBER_REQUIRED' using errcode = '42501';
  end if;
  select * into v from public.restaurants where id = p_restaurant_id;
  return jsonb_build_object(
    'maxStops', v.route_max_stops,
    'maxDetourMinutes', v.route_max_detour_minutes,
    'neighborMeters', v.route_neighbor_meters,
    'autoDispatch', v.auto_dispatch,
    'autoDispatchHoldMinutes', v.auto_dispatch_hold_minutes,
    'deliveryCodeRequired', v.delivery_code_required,
    'canEdit', private.is_restaurant_manager(p_restaurant_id));
end; $$;

-- On or off. Owner or manager.
create function public.set_delivery_code_required(p_restaurant_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'RPM_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if not private.is_restaurant_manager(p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode = '42501';
  end if;
  if p_on is null then
    raise exception 'RPM_ROUTE_SETTINGS_INVALID' using errcode = '22023';
  end if;
  update public.restaurants set delivery_code_required = p_on, updated_at = now()
   where id = p_restaurant_id;
  return public.get_route_settings(p_restaurant_id);
end; $$;

-- =========================================================
-- 2. "Entregue" refuses a stop that waits for the store's code
-- =========================================================
-- complete_delivery (20261120120000) keeps its behavior under a new name; the public command checks
-- the code first. A replay (same request id) was checked when it was first applied.
alter function public.complete_delivery(uuid, uuid, uuid, double precision, double precision, double precision, boolean)
  set schema private;
alter function private.complete_delivery(uuid, uuid, uuid, double precision, double precision, double precision, boolean)
  rename to complete_delivery_far;

create function public.complete_delivery(
  p_request_id uuid,
  p_route_id uuid,
  p_delivery_id uuid,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_accuracy double precision default null,
  p_confirm_far boolean default false
)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not (p_request_id is not null and exists (select 1 from public.delivery_attempts
      where route_id = p_route_id and client_request_id = p_request_id))
    and private.store_delivery_code(p_delivery_id) is not null
    and not exists (select 1 from private.store_delivery_codes
      where delivery_id = p_delivery_id and verified_at is not null) then
    raise exception 'RPM_DELIVERY_CODE_REQUIRED' using errcode='55000';
  end if;
  return private.complete_delivery_far(p_request_id, p_route_id, p_delivery_id,
    p_latitude, p_longitude, p_accuracy, p_confirm_far);
end; $$;

-- =========================================================
-- 3. The courier types the code at the door
-- =========================================================
-- Only the courier of the route, only for the stop they are at now (NEXT). Answers:
--   complete_delivery's answer, plus outcome DELIVERED, when the code matches (or for a replay);
--   { outcome: 'WRONG_CODE', attemptsLeft } when it does not: nothing else changes.
-- The code proves the courier was at the door, so a far reading is accepted; the store still sees
-- the distance.
create function public.complete_delivery_with_code(
  p_request_id uuid,
  p_route_id uuid,
  p_delivery_id uuid,
  p_code text,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_accuracy double precision default null
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_courier uuid := private.require_courier();
  v_expected text;
  v_row private.store_delivery_codes;
begin
  perform private.courier_route_id(v_courier, p_route_id);
  if p_request_id is null then
    raise exception 'RPM_REQUEST_ID_REQUIRED' using errcode='22023';
  end if;
  -- A lost answer: the delivery was already completed with this request.
  if exists (select 1 from public.delivery_attempts
      where route_id = p_route_id and client_request_id = p_request_id) then
    return public.complete_delivery(p_request_id, p_route_id, p_delivery_id,
      p_latitude, p_longitude, p_accuracy, true);
  end if;
  if private.route_delivery_status(p_route_id, p_delivery_id) is distinct from 'NEXT' then
    raise exception 'RPM_DELIVERY_STATE' using errcode='55000';
  end if;
  v_expected := private.store_delivery_code(p_delivery_id);
  if v_expected is null then
    -- The store turned the option off, or the order lost its phone: the plain "Entregue" works.
    raise exception 'RPM_DELIVERY_CODE_NOT_REQUIRED' using errcode='55000';
  end if;

  insert into private.store_delivery_codes (delivery_id, restaurant_id)
    select p_delivery_id, d.restaurant_id from public.deliveries d where d.id = p_delivery_id
  on conflict (delivery_id) do nothing;
  select * into v_row from private.store_delivery_codes where delivery_id = p_delivery_id for update;

  if v_row.verified_at is null then
    if v_row.wrong_attempts >= 10 then
      raise exception 'RPM_DELIVERY_CODE_LOCKED' using errcode='55000';
    end if;
    if p_code is null or p_code !~ '^[0-9]{4}$' then
      raise exception 'RPM_DELIVERY_CODE_FIELDS' using errcode='22023';
    end if;
    if p_code <> v_expected then
      update private.store_delivery_codes
        set wrong_attempts = wrong_attempts + 1, last_wrong_at = clock_timestamp()
        where delivery_id = p_delivery_id
        returning wrong_attempts into v_row.wrong_attempts;
      return jsonb_build_object('outcome', 'WRONG_CODE', 'attemptsLeft', greatest(10 - v_row.wrong_attempts, 0));
    end if;
    update private.store_delivery_codes set verified_at = clock_timestamp() where delivery_id = p_delivery_id;
  end if;

  -- In the same transaction: if completing fails, the code is not spent either.
  return public.complete_delivery(p_request_id, p_route_id, p_delivery_id,
    p_latitude, p_longitude, p_accuracy, true);
end; $$;

-- =========================================================
-- 4. Courier: which stop asks for a code, and whose. Same as 20261224120000, plus the store's code
--    and codeKind. Still no customer phone, nor the app's contact.
-- =========================================================
create or replace function public.get_courier_route()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_courier uuid := private.require_courier();
  v_route public.routes;
begin
  select * into v_route from public.routes
    where courier_id = v_courier and status in ('PREPARING','ON_ROUTE','RETURNING');
  if not found then
    return null;
  end if;

  return private.route_progress(v_route.id) || jsonb_build_object(
    'pickupReleasedAt', v_route.pickup_released_at,
    'startedAt', v_route.started_at,
    'restaurant', (select jsonb_build_object('name', r.name, 'phone', r.phone,
        'address', r.address, 'latitude', r.latitude, 'longitude', r.longitude)
      from public.restaurants r where r.id = v_route.restaurant_id),
    'stops', (select coalesce(jsonb_agg(jsonb_build_object(
        'deliveryId', s.id,
        'sequence', s.sequence,
        'status', s.status,
        'retryQueuedAt', s.retry_queued_at,
        'customerName', s.customer_name,
        'address', s.delivery_address,
        'complement', s.complement,
        'neighborhood', s.neighborhood,
        'reference', s.reference,
        'notes', s.notes,
        'latitude', s.latitude,
        'longitude', s.longitude,
        'deadlineAt', s.deadline_at,
        'attempts', (select count(*) from public.delivery_attempts a
          where a.route_id = v_route.id and a.delivery_id = s.id),
        -- Null when the store did not say how the customer pays.
        'payment', case when s.payment_method is null then null else jsonb_build_object(
          'method', s.payment_method, 'amountDueCents', s.amount_due_cents,
          'changeForCents', s.change_for_cents) end,
        -- A code at the door: the app shows "Digitar código de entrega" instead of "Entregue".
        -- IFOOD: iFood asked for it and checks it (ifood-delivery-code). STORE: the store's option, the
        -- customer's last 4 digits, checked here (complete_delivery_with_code).
        'codeRequired', s.code_kind is not null,
        'codeKind', s.code_kind,
        'arrivedAt', s.arrived_at,
        'items', s.items)
        order by s.sequence), '[]'::jsonb)
      from (select d.id, rd.sequence, d.status, rd.retry_queued_at, o.customer_name, o.delivery_address,
          o.complement, o.neighborhood, o.reference, o.notes, o.latitude, o.longitude,
          o.ordered_at + make_interval(mins => o.promised_minutes) as deadline_at,
          o.payment_method, o.amount_due_cents, o.change_for_cents, d.arrived_at, o.items,
          case
            when exists (select 1 from private.ifood_delivery_codes c where c.delivery_id = d.id) then 'IFOOD'
            when private.store_delivery_code(d.id) is not null then 'STORE'
          end as code_kind
        from public.route_deliveries rd
        join public.deliveries d on d.id = rd.delivery_id
        join public.orders o on o.id = d.order_id
        where rd.route_id = v_route.id) s));
end; $$;

-- =========================================================
-- 5. The tracking page: "the courier will ask for a code" while the order is coming. Same as
--    20261222120100, plus deliveryCode. Never the digits.
-- =========================================================
create or replace function public.get_tracking(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  -- Unknown and expired links raise here, exactly as before.
  v_tracking jsonb := private.tracking_chat(p_token);
  v_delivery public.deliveries := private.tracking_delivery(p_token);
  v_order public.orders;
  v_coming boolean := v_tracking->>'status' in ('PREPARING', 'ON_ROUTE', 'NEXT');
begin
  select * into v_order from public.orders where id = v_delivery.order_id;
  return v_tracking || jsonb_build_object(
    'promisedAt', v_order.ordered_at + make_interval(mins => v_order.promised_minutes),
    'storeLocation', case when v_coming then (
      select jsonb_build_object('latitude', r.latitude, 'longitude', r.longitude)
      from public.restaurants r where r.id = v_order.restaurant_id and r.latitude is not null) end,
    'destination', case
      when v_tracking->>'status' = 'PREPARING' and v_order.latitude is not null
        then jsonb_build_object('latitude', v_order.latitude, 'longitude', v_order.longitude)
      else v_tracking->'destination' end,
    'arrivedAt', case when v_tracking->>'status' = 'NEXT' then v_delivery.arrived_at end,
    'deliveryCode', v_coming and private.store_delivery_code(v_delivery.id) is not null);
end; $$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on table private.store_delivery_codes from public, anon, authenticated;
revoke all on function private.store_delivery_code(uuid) from public, anon, authenticated;
revoke all on function private.complete_delivery_far(uuid, uuid, uuid, double precision, double precision, double precision, boolean)
  from public, anon, authenticated;
revoke all on function public.complete_delivery(uuid, uuid, uuid, double precision, double precision, double precision, boolean)
  from public, anon;
grant execute on function public.complete_delivery(uuid, uuid, uuid, double precision, double precision, double precision, boolean)
  to authenticated;
revoke all on function public.complete_delivery_with_code(uuid, uuid, uuid, text, double precision, double precision, double precision)
  from public, anon;
grant execute on function public.complete_delivery_with_code(uuid, uuid, uuid, text, double precision, double precision, double precision)
  to authenticated;
revoke all on function public.set_delivery_code_required(uuid, boolean) from public, anon;
grant execute on function public.set_delivery_code_required(uuid, boolean) to authenticated;
revoke all on function public.get_route_settings(uuid) from public, anon;
grant execute on function public.get_route_settings(uuid) to authenticated;
revoke all on function public.get_courier_route() from public, anon;
grant execute on function public.get_courier_route() to authenticated;
revoke all on function public.get_tracking(uuid) from public;
grant execute on function public.get_tracking(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
