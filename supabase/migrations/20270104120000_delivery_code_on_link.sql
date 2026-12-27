-- Código na entrega: a página do cliente passa a mostrar os 4 números, e o aviso "saiu para entrega" diz
-- que o código está no link.
-- Forward-only; hosted application requires separate approval.
--
-- Until now the page only said the code is the last 4 digits of the customer's phone (20261228120000).
-- Showing them is the store's choice made by its owner (2026-12-27). What it changes: whoever has the
-- link reads the code. The link goes only to the customer's own phone or is shared by the store, and
-- the courier must not get it: the code would prove nothing (section 3).
-- When there is a code is unchanged, private.store_delivery_code: the store's option on, not an iFood
-- order (iFood has its own code), and the customer's mobile in the order.
--
--   1. get_tracking: deliveryCodeDigits, only while the order is still coming. deliveryCode stays, for
--      pages already open.
--   2. claim_route_notifications: deliveryCode, whether this order asks for one. Never the digits.
--   3. The courier no longer selects the deliveries table (tracking_token included): the app reads its
--      route only through get_courier_route, as it already does for orders (20261112200000).
begin;

-- =========================================================
-- 1. The customer's page. Same as 20270101120000, plus the digits
-- =========================================================
create or replace function public.get_tracking(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  -- Unknown and expired links raise here, exactly as before.
  v_tracking jsonb := private.tracking_chat(p_token);
  v_delivery public.deliveries := private.tracking_delivery(p_token);
  v_order public.orders;
  v_coming boolean := v_tracking->>'status' in ('PREPARING', 'ON_ROUTE', 'NEXT');
  -- Only on this customer's turn, with a recent reading.
  v_courier jsonb := nullif(v_tracking->'courier', 'null'::jsonb);
  v_code text := case when v_coming then private.store_delivery_code(v_delivery.id) end;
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
    'deliveryCode', v_code is not null,
    'deliveryCodeDigits', v_code,
    'courierWay', case when v_courier is not null then private.tracking_street_way(v_delivery.id,
      (v_courier->>'latitude')::double precision, (v_courier->>'longitude')::double precision,
      (v_courier->>'recordedAt')::timestamptz) end);
end; $$;

-- =========================================================
-- 2. The message. Same as 20261209120000, plus deliveryCode
-- =========================================================
create or replace function public.claim_route_notifications(p_user_id uuid, p_route_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_route public.routes;
  v_claimed jsonb;
begin
  select * into v_route from public.routes where id = p_route_id;
  if not found or p_user_id is null or not (
    exists (select 1 from public.couriers where id = v_route.courier_id and user_id = p_user_id)
    or exists (select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
      where rm.restaurant_id = v_route.restaurant_id and rm.user_id = p_user_id and rm.active and r.is_active)) then
    raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002';
  end if;

  update public.delivery_notifications n
    set status='FAILED', error_message=case
      when n.attempts >= 3 then 'MAX_ATTEMPTS'
      when n.type = 'COURIER_NEARBY' and d.status <> 'NEXT' then 'NOT_NEXT'
      else 'EXPIRED' end
    from public.route_deliveries rd
    join public.deliveries d on d.id = rd.delivery_id
    where rd.route_id = p_route_id and rd.delivery_id = n.delivery_id
      and n.channel = 'WHATSAPP' and n.status = 'PENDING'
      and (n.claimed_at is null or n.claimed_at < v_now - interval '2 minutes')
      and (n.attempts >= 3 or n.created_at < v_now - interval '30 minutes'
        or (n.type = 'COURIER_NEARBY' and (d.status <> 'NEXT' or n.created_at < v_now - interval '10 minutes')));

  with candidates as (
    select n.id from public.delivery_notifications n
      join public.route_deliveries rd on rd.delivery_id = n.delivery_id and rd.route_id = p_route_id
      where n.channel = 'WHATSAPP' and n.status = 'PENDING'
        and (n.claimed_at is null or n.claimed_at < v_now - interval '2 minutes')
      order by n.created_at, n.id
      limit 30
      for update of n skip locked
  ), claimed as (
    update public.delivery_notifications n set claimed_at = v_now, attempts = n.attempts + 1
      from candidates c where n.id = c.id
      returning n.id, n.delivery_id, n.type, n.destination
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'notificationId', c.id,
      'type', c.type,
      'to', c.destination,
      'trackingToken', d.tracking_token,
      'restaurantName', r.name,
      'deliveryCode', private.store_delivery_code(d.id) is not null) order by c.id), '[]'::jsonb)
    into v_claimed
    from claimed c
    join public.deliveries d on d.id = c.delivery_id
    join public.restaurants r on r.id = d.restaurant_id;
  return v_claimed;
end; $$;

-- =========================================================
-- 3. The courier does not read the link
-- =========================================================
alter policy deliveries_select_allowed on public.deliveries
  using (private.is_restaurant_member(restaurant_id));

revoke all on function public.get_tracking(uuid) from public;
grant execute on function public.get_tracking(uuid) to anon, authenticated;
revoke all on function public.claim_route_notifications(uuid,uuid) from public, anon, authenticated;
grant execute on function public.claim_route_notifications(uuid,uuid) to service_role;

notify pgrst, 'reload schema';
commit;
