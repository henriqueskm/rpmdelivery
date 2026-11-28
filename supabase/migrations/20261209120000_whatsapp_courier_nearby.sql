-- WhatsApp "Seu pedido está chegando" in place of "Você é o próximo".
-- Forward-only; hosted application requires separate approval.
-- Design: docs/customer-notifications.md
--
-- "Você é o próximo" could arrive 20 minutes before the courier and the customer
-- forgets it; "está chegando" arrives when it is time to go to the door. Each order
-- now gets at most two WhatsApp messages: "saiu para entrega" and "está chegando".
-- "Você é o próximo" stays on the tracking page and in the browser notifications.
--
-- Same moment as the browser's "está chegando": the courier's live position within
-- 500 m of the next customer's pin, once per delivery (delivery_notifications_once_idx).
-- A "chegando" nobody sent within 10 minutes, or whose stop is no longer the next
-- one (delivered, failed, route changed), is dropped: late, it would be wrong.
begin;

-- No more WhatsApp "você é o próximo". Messages already queued still go out.
drop trigger deliveries_enqueue_next_notification on public.deliveries;
drop function private.enqueue_next_delivery_notification();

-- The browser push keeps its rule (only when someone turned the notifications on,
-- checked by queue_push); the WhatsApp goes to every customer with a pin.
create or replace function private.enqueue_courier_nearby_push()
returns trigger language plpgsql security definer set search_path='' as $$
declare v record;
begin
  for v in
    select d.id, d.restaurant_id, o.latitude, o.longitude, o.customer_phone
      from public.routes r
      join public.route_deliveries rd on rd.route_id = r.id
      join public.deliveries d on d.id = rd.delivery_id and d.status = 'NEXT'
      join public.orders o on o.id = d.order_id
      where r.courier_id = new.id and r.status = 'ON_ROUTE' and o.latitude is not null
  loop
    if private.distance_meters(new.last_latitude::double precision, new.last_longitude::double precision,
        v.latitude, v.longitude) <= 500 then
      perform private.queue_push(v.id, v.restaurant_id, 'COURIER_NEARBY');
      insert into public.delivery_notifications
        (restaurant_id, delivery_id, channel, type, destination, provider, status)
      values (v.restaurant_id, v.id, 'WHATSAPP', 'COURIER_NEARBY', v.customer_phone, 'meta_cloud', 'PENDING')
      on conflict (delivery_id, channel, type) do nothing;
    end if;
  end loop;
  return null;
end; $$;

-- Same as 20261112220000, plus: a WhatsApp "chegando" closes as EXPIRED after
-- 10 minutes, and as NOT_NEXT once its stop stopped being the next one.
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
      'restaurantName', r.name) order by c.id), '[]'::jsonb)
    into v_claimed
    from claimed c
    join public.deliveries d on d.id = c.delivery_id
    join public.restaurants r on r.id = d.restaurant_id;
  return v_claimed;
end; $$;

revoke all on function private.enqueue_courier_nearby_push() from public, anon, authenticated;
revoke all on function public.claim_route_notifications(uuid,uuid) from public, anon, authenticated;
grant execute on function public.claim_route_notifications(uuid,uuid) to service_role;

commit;
