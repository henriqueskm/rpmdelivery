-- "O entregador chegou": the courier at the customer's door, before the delivery is done.
-- Forward-only; hosted application requires separate approval.
--
-- Before: "está chegando" (500 m, 20261209120000) was the last thing the customer heard before
-- "entregue", and iFood got arrivedAtDestination only at the delivered/failed swipe
-- (20261211120000), so an iFood customer saw "chegou" together with "entregue".
-- Now the arrival is its own moment, recorded once per attempt:
--   GPS     the route's GPS point within 100 m of the customer's pin, accuracy 50 m or better
--           (unknown accuracy counts: older apps did not send it), recent (2 minutes: a late "chegou"
--           from a buffered point is wrong), while that stop is the NEXT one of a started route.
--   BUTTON  "Cheguei" in the courier's app (mark_arrived_at_customer), for a wrong pin or a weak GPS.
-- At the arrival: the tracking page says "O entregador chegou!", the customer's browser hears it
-- (push COURIER_ARRIVED, only when they turned the notifications on) and iFood gets
-- arrivedAtDestination right then. No WhatsApp: "está chegando" went a minute before.
-- A failed attempt clears the arrival, so a retry arrives again; a delivered one keeps it.
begin;

alter table public.deliveries
  add column arrived_at timestamptz,
  add column arrival_source text
    constraint deliveries_arrival_source_check check (arrival_source is null or arrival_source in ('GPS','BUTTON'));

-- Records the arrival once (the stop must still be NEXT) and tells the customer and iFood.
-- Returns the arrival time, the earlier one when it was already recorded, or null when the stop is
-- not NEXT.
create function private.mark_delivery_arrived(p_delivery uuid, p_source text, p_at timestamptz)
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

-- Each GPS point of a started route: at the next customer's door?
create function private.mark_arrived_by_gps()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_delivery uuid;
begin
  select d.id into v_delivery
    from public.routes r
    join public.route_deliveries rd on rd.route_id = r.id
    join public.deliveries d on d.id = rd.delivery_id and d.status = 'NEXT' and d.arrived_at is null
    join public.orders o on o.id = d.order_id
    where r.id = new.route_id and r.status = 'ON_ROUTE'
      and o.latitude is not null and o.longitude is not null
      and private.distance_meters(new.latitude::double precision, new.longitude::double precision,
        o.latitude::double precision, o.longitude::double precision) <= 100
    limit 1;
  if v_delivery is not null then
    perform private.mark_delivery_arrived(v_delivery, 'GPS', least(new.recorded_at, clock_timestamp()));
  end if;
  return null;
end; $$;

create trigger courier_locations_mark_arrived
after insert on public.courier_locations
for each row
when (coalesce(new.accuracy, 0) <= 50 and new.recorded_at >= clock_timestamp() - interval '2 minutes')
execute function private.mark_arrived_by_gps();

-- "Está chegando" (same as 20261209120000) runs on every point within 500 m, and queue_push closes
-- the other pending pushes: after the arrival it would close "chegou" before it went out. So no
-- "chegando" push once the courier is at the door. The WhatsApp "chegando" still goes: it is the
-- customer's only WhatsApp warning, also when the first point near them is already at the door.
-- The point's row goes in before couriers.last_*, so the arrival is known when this runs.
create or replace function private.enqueue_courier_nearby_push()
returns trigger language plpgsql security definer set search_path='' as $$
declare v record;
begin
  for v in
    select d.id, d.restaurant_id, d.arrived_at, o.latitude, o.longitude, o.customer_phone
      from public.routes r
      join public.route_deliveries rd on rd.route_id = r.id
      join public.deliveries d on d.id = rd.delivery_id and d.status = 'NEXT'
      join public.orders o on o.id = d.order_id
      where r.courier_id = new.id and r.status = 'ON_ROUTE' and o.latitude is not null
  loop
    if private.distance_meters(new.last_latitude::double precision, new.last_longitude::double precision,
        v.latitude, v.longitude) <= 500 then
      if v.arrived_at is null then
        perform private.queue_push(v.id, v.restaurant_id, 'COURIER_NEARBY');
      end if;
      insert into public.delivery_notifications
        (restaurant_id, delivery_id, channel, type, destination, provider, status)
      values (v.restaurant_id, v.id, 'WHATSAPP', 'COURIER_NEARBY', v.customer_phone, 'meta_cloud', 'PENDING')
      on conflict (delivery_id, channel, type) do nothing;
    end if;
  end loop;
  return null;
end; $$;

-- "Não consegui entregar": the next try arrives again.
create function private.clear_arrival_on_failure()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.deliveries set arrived_at = null, arrival_source = null
    where id = new.delivery_id and arrived_at is not null;
  return null;
end; $$;

create trigger delivery_attempts_clear_arrival
after insert on public.delivery_attempts
for each row
when (new.outcome = 'FAILED')
execute function private.clear_arrival_on_failure();

-- "Cheguei" in the courier's app: only the courier of the started route, only for its NEXT stop.
-- Repeating it (a lost answer) returns the same time.
create function public.mark_arrived_at_customer(p_route_id uuid, p_delivery_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_courier uuid := private.require_courier();
  v_at timestamptz;
begin
  if not exists (select 1 from public.routes r
      join public.route_deliveries rd on rd.route_id = r.id and rd.delivery_id = p_delivery_id
      where r.id = p_route_id and r.courier_id = v_courier and r.status = 'ON_ROUTE') then
    raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002';
  end if;
  v_at := private.mark_delivery_arrived(p_delivery_id, 'BUTTON', clock_timestamp());
  if v_at is null then
    raise exception 'RPM_DELIVERY_STATE' using errcode='55000';
  end if;
  return jsonb_build_object('deliveryId', p_delivery_id, 'arrivedAt', v_at);
end; $$;

-- The tracking page: arrivedAt while the courier is at the door (NEXT). Same as 20261221120000, plus it.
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
    'arrivedAt', case when v_tracking->>'status' = 'NEXT' then v_delivery.arrived_at end);
end; $$;

-- The courier's route: arrivedAt per stop, so the app shows "Cheguei" only until the arrival.
-- Same as 20261212120000, plus it.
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
        'codeRequired', exists (select 1 from private.ifood_delivery_codes c where c.delivery_id = d.id),
        'arrivedAt', d.arrived_at)
        order by rd.sequence), '[]'::jsonb)
      from public.route_deliveries rd
      join public.deliveries d on d.id = rd.delivery_id
      join public.orders o on o.id = d.order_id
      where rd.route_id = v_route.id));
end; $$;

revoke all on function private.mark_delivery_arrived(uuid, text, timestamptz), private.mark_arrived_by_gps(),
  private.clear_arrival_on_failure() from public, anon, authenticated;
revoke all on function public.mark_arrived_at_customer(uuid, uuid) from public, anon;
grant execute on function public.mark_arrived_at_customer(uuid, uuid) to authenticated;
revoke all on function public.get_tracking(uuid) from public;
grant execute on function public.get_tracking(uuid) to anon, authenticated;
revoke all on function public.get_courier_route() from public, anon;
grant execute on function public.get_courier_route() to authenticated;

notify pgrst, 'reload schema';
commit;
