-- WhatsApp "o motoboy chegou", only when "está chegando" (500 m) did not go out.
-- Forward-only; hosted application requires separate approval. Publish dispatch-notifications BEFORE this
-- migration: the version before it refuses the type COURIER_ARRIVED.
--
-- "Está chegando" depends on the courier's GPS and on the order's pin (20261209120000). With no pin, a
-- wrong one or a phone without signal, nothing was said by WhatsApp when the courier got there.
-- Now the arrival ("Cheguei" in the app, or the GPS at the door) queues the same message, and what it
-- says is decided when it leaves: "está chegando" on the way, "chegou" at the door.
-- One row per delivery (delivery_notifications_once_idx) holds both, so a customer gets one of the two,
-- never both. The limits stay: 10 minutes (counted from the arrival), 3 tries, only while the stop is
-- the next one.
begin;

-- Same as 20261222120100, plus the WhatsApp.
create or replace function private.mark_delivery_arrived(p_delivery uuid, p_source text, p_at timestamptz)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare
  v_delivery public.deliveries;
begin
  update public.deliveries set arrived_at = p_at, arrival_source = p_source
    where id = p_delivery and status = 'NEXT' and arrived_at is null
    returning * into v_delivery;
  if not found then
    return (select arrived_at from public.deliveries where id = p_delivery and status = 'NEXT');
  end if;
  perform private.queue_push(v_delivery.id, v_delivery.restaurant_id, 'COURIER_ARRIVED');
  -- WhatsApp, only when "está chegando" was not sent: the same row, so the customer never gets both.
  -- Being sent right now, sent, or tried and refused: left as it is.
  insert into public.delivery_notifications as n
    (restaurant_id, delivery_id, channel, type, destination, provider, status)
    select v_delivery.restaurant_id, v_delivery.id, 'WHATSAPP', 'COURIER_NEARBY', o.customer_phone, 'meta_cloud', 'PENDING'
      from public.orders o where o.id = v_delivery.order_id and o.customer_phone is not null
  on conflict (delivery_id, channel, type) do update
    set status = 'PENDING', error_message = null, claimed_at = null, created_at = clock_timestamp()
    where (n.status = 'PENDING' and (n.claimed_at is null or n.claimed_at < clock_timestamp() - interval '2 minutes'))
      or (n.status = 'FAILED' and n.attempts = 0 and n.error_message in ('EXPIRED', 'NOT_NEXT'));
  -- iFood: step 5 now; ifood-sync and the courier's app send it after steps 1-4, in order. Already
  -- queued or sent (the delivery code flow) stays as it is.
  insert into private.ifood_order_actions (restaurant_id, delivery_id, route_id, action, step)
    select v_delivery.restaurant_id, v_delivery.id, rd.route_id, 'arrivedAtDestination', 5
      from public.orders o
      join public.route_deliveries rd on rd.delivery_id = v_delivery.id
      join public.routes r on r.id = rd.route_id and r.status = 'ON_ROUTE'
      where o.id = v_delivery.order_id and o.source = 'IFOOD'
  on conflict (delivery_id, action) do nothing;
  return v_delivery.arrived_at;
end; $$;

-- Same as 20270104120000, plus the type at the door.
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
      -- The words follow the moment it leaves: at the door already, "chegou" instead of "está chegando".
      'type', case when c.type = 'COURIER_NEARBY' and d.arrived_at is not null then 'COURIER_ARRIVED' else c.type::text end,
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

revoke all on function private.mark_delivery_arrived(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_route_notifications(uuid,uuid) from public, anon, authenticated;
grant execute on function public.claim_route_notifications(uuid,uuid) to service_role;

notify pgrst, 'reload schema';
commit;
