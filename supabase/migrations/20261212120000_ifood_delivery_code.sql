-- Pedidos do iFood (módulo Logistics), fase 3: o código de entrega.
-- Forward-only; hosted application requires separate approval.
--
-- When an order needs it, iFood sends the event DELIVERY_DROP_CODE_REQUESTED (DDCR). The customer
-- tells the courier a 4-digit code at the door and iFood checks it (POST verifyDeliveryCode), only
-- after arrivedAtDestination. Without it the order stays "entrega pendente" in iFood.
--
--   1. ifood-sync (the panel, every 30 s) reads DDCR and records it here (mark_ifood_code_requested).
--   2. get_courier_route says codeRequired for that stop: the app shows "Digitar código de entrega"
--      in the place of the "Entregue" swipe.
--   3. The app sends the code to the Edge Function ifood-delivery-code, with the courier's JWT. It
--      checks here that the courier carries that stop now (begin_ifood_delivery_code), sends
--      arrivedAtDestination if it was not sent yet, asks iFood to verify the code, records the
--      answer (finish_ifood_delivery_code) and, when iFood accepts, runs complete_delivery as the
--      courier. The code itself is never stored or logged.
--
-- Wrong codes are counted: after 10 the stop refuses more tries (a 4-digit code must not be
-- guessed), and the courier reports "Não consegui entregar" or calls the store.
begin;

create table private.ifood_delivery_codes (
  delivery_id uuid primary key references public.deliveries(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  requested_at timestamptz not null default clock_timestamp(),
  -- iFood accepted the code. The delivery is then completed; a retry after a lost answer only completes.
  verified_at timestamptz,
  wrong_attempts integer not null default 0,
  last_wrong_at timestamptz,
  constraint ifood_delivery_codes_attempts_check check (wrong_attempts >= 0)
);
alter table private.ifood_delivery_codes enable row level security;

-- =========================================================
-- 1. iFood asked for the code (service_role: ifood-sync, on behalf of a member of the store)
-- =========================================================
-- p_order_ids: iFood's order ids from DDCR events. Only this store's iFood orders, not cancelled.
-- Repeating is harmless. Returns how many stops now ask for the code for the first time.
create function public.mark_ifood_code_requested(p_user_id uuid, p_restaurant_id uuid, p_order_ids text[])
returns integer language plpgsql security definer set search_path='' as $$
declare v_count integer;
begin
  if p_user_id is null or p_restaurant_id is null or not exists (
    select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
      where rm.restaurant_id = p_restaurant_id and rm.user_id = p_user_id and rm.active and r.is_active) then
    raise exception 'RPM_STORE_NOT_FOUND' using errcode='P0002';
  end if;
  if p_order_ids is null or cardinality(p_order_ids) > 100 then
    raise exception 'RPM_IFOOD_FIELDS' using errcode='22023';
  end if;
  insert into private.ifood_delivery_codes (delivery_id, restaurant_id)
  select d.id, d.restaurant_id
    from public.orders o join public.deliveries d on d.order_id = o.id
    where o.restaurant_id = p_restaurant_id and o.source = 'IFOOD'
      and o.external_id = any(p_order_ids) and d.status <> 'CANCELLED'
  on conflict (delivery_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end; $$;

-- =========================================================
-- 2. The courier types the code (service_role: ifood-delivery-code, on behalf of the courier)
-- =========================================================
-- Only the courier of the started route, only for the stop they are at now (NEXT), only when iFood
-- asked for the code. Returns iFood's order id and what is still to do:
--   verified: iFood already accepted the code (an answer got lost): only complete the delivery.
--   arrivedSent: arrivedAtDestination already reached iFood.
--   stepsPending: steps 1-4 (courier, pickup, dispatch) still wait to be sent by ifood-sync; iFood
--     would refuse arrivedAtDestination before them, so the app asks to try again in a moment.
create function public.begin_ifood_delivery_code(p_user_id uuid, p_delivery_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_courier uuid;
  v_route uuid;
  v_code private.ifood_delivery_codes;
  v_order text;
begin
  select id into v_courier from public.couriers where user_id = p_user_id;
  if p_user_id is null or v_courier is null then
    raise exception 'RPM_COURIER_REQUIRED' using errcode='42501';
  end if;
  select * into v_code from private.ifood_delivery_codes where delivery_id = p_delivery_id for update;
  -- After the code was accepted the last stop may have sent the route back (RETURNING): a retry of
  -- a lost answer still reaches complete_delivery, which recognizes its own request.
  select r.id into v_route from public.route_deliveries rd join public.routes r on r.id = rd.route_id
    where rd.delivery_id = p_delivery_id and r.courier_id = v_courier
      and (r.status = 'ON_ROUTE' or (r.status = 'RETURNING' and v_code.verified_at is not null));
  if v_route is null then
    raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002';
  end if;
  if v_code.delivery_id is null then
    raise exception 'RPM_IFOOD_CODE_NOT_REQUESTED' using errcode='55000';
  end if;
  select o.external_id into v_order from public.deliveries d join public.orders o on o.id = d.order_id
    where d.id = p_delivery_id and o.source = 'IFOOD';
  if v_order is null then
    raise exception 'RPM_IFOOD_CODE_NOT_REQUESTED' using errcode='55000';
  end if;
  if v_code.verified_at is null then
    if private.route_delivery_status(v_route, p_delivery_id) <> 'NEXT' then
      raise exception 'RPM_DELIVERY_STATE' using errcode='55000';
    end if;
    if v_code.wrong_attempts >= 10 then
      raise exception 'RPM_IFOOD_CODE_LOCKED' using errcode='55000';
    end if;
  end if;
  return jsonb_build_object(
    'routeId', v_route,
    'orderId', v_order,
    'verified', v_code.verified_at is not null,
    'arrivedSent', exists (select 1 from private.ifood_order_actions a
      where a.delivery_id = p_delivery_id and a.action = 'arrivedAtDestination' and a.status = 'SENT'),
    'stepsPending', exists (select 1 from private.ifood_order_actions a
      where a.delivery_id = p_delivery_id and a.step < 5 and a.status in ('PENDING', 'SENDING')));
end; $$;

-- What iFood answered:
--   ARRIVED: arrivedAtDestination accepted (sent by the function, at the door): step 5 is done, and
--     ifood-sync never sends it again.
--   WRONG: the code did not match.
--   VERIFIED: the code matched.
-- Returns the wrong attempts so far.
create function public.finish_ifood_delivery_code(p_delivery_id uuid, p_route_id uuid, p_outcome text)
returns integer language plpgsql security definer set search_path='' as $$
declare v_code private.ifood_delivery_codes;
begin
  if p_outcome is null or p_outcome not in ('ARRIVED', 'WRONG', 'VERIFIED') then
    raise exception 'RPM_IFOOD_FIELDS' using errcode='22023';
  end if;
  select * into v_code from private.ifood_delivery_codes where delivery_id = p_delivery_id for update;
  if not found or not exists (select 1 from public.route_deliveries
      where route_id = p_route_id and delivery_id = p_delivery_id) then
    raise exception 'RPM_IFOOD_CODE_NOT_REQUESTED' using errcode='55000';
  end if;
  if p_outcome = 'ARRIVED' then
    insert into private.ifood_order_actions (restaurant_id, delivery_id, route_id, action, step, status, attempts, sent_at)
      values (v_code.restaurant_id, p_delivery_id, p_route_id, 'arrivedAtDestination', 5, 'SENT', 1, clock_timestamp())
    on conflict (delivery_id, action) do update
      set status = 'SENT', sent_at = coalesce(private.ifood_order_actions.sent_at, clock_timestamp()),
        claimed_until = null, error_message = null
      where private.ifood_order_actions.status <> 'SENT';
  elsif p_outcome = 'WRONG' then
    update private.ifood_delivery_codes set wrong_attempts = wrong_attempts + 1, last_wrong_at = clock_timestamp()
      where delivery_id = p_delivery_id and verified_at is null
      returning wrong_attempts into v_code.wrong_attempts;
  else
    update private.ifood_delivery_codes set verified_at = coalesce(verified_at, clock_timestamp())
      where delivery_id = p_delivery_id;
  end if;
  return v_code.wrong_attempts;
end; $$;

-- =========================================================
-- 3. Courier: which stop asks for the code. Same as 20261204120000, plus codeRequired.
--    Still no customer phone, nor the app's contact.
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
        'deliveryId', d.id,
        'sequence', rd.sequence,
        'status', d.status,
        'retryQueuedAt', rd.retry_queued_at,
        'customerName', o.customer_name,
        'address', o.delivery_address,
        'complement', o.complement,
        'neighborhood', o.neighborhood,
        'reference', o.reference,
        'notes', o.notes,
        'latitude', o.latitude,
        'longitude', o.longitude,
        'deadlineAt', o.ordered_at + make_interval(mins => o.promised_minutes),
        'attempts', (select count(*) from public.delivery_attempts a
          where a.route_id = v_route.id and a.delivery_id = d.id),
        -- Null when the store did not say how the customer pays.
        'payment', case when o.payment_method is null then null else jsonb_build_object(
          'method', o.payment_method, 'amountDueCents', o.amount_due_cents,
          'changeForCents', o.change_for_cents) end,
        -- iFood asked for the delivery code: the app shows "Digitar código de entrega" instead of "Entregue".
        'codeRequired', exists (select 1 from private.ifood_delivery_codes c where c.delivery_id = d.id))
        order by rd.sequence), '[]'::jsonb)
      from public.route_deliveries rd
      join public.deliveries d on d.id = rd.delivery_id
      join public.orders o on o.id = d.order_id
      where rd.route_id = v_route.id));
end; $$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on table private.ifood_delivery_codes from public, anon, authenticated;
revoke all on function public.mark_ifood_code_requested(uuid, uuid, text[]),
  public.begin_ifood_delivery_code(uuid, uuid),
  public.finish_ifood_delivery_code(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.mark_ifood_code_requested(uuid, uuid, text[]),
  public.begin_ifood_delivery_code(uuid, uuid),
  public.finish_ifood_delivery_code(uuid, uuid, text)
  to service_role;
revoke all on function public.get_courier_route() from public, anon;
grant execute on function public.get_courier_route() to authenticated;

notify pgrst, 'reload schema';
commit;
