-- O motoboy adianta a nova tentativa: vai agora na entrega que a loja mandou tentar de novo.
-- Forward-only; hosted application requires separate approval. Publish BEFORE the app that calls it.
--
-- Before: a retried delivery (decide_delivery_failure RETRY) always waited for every remaining first
-- attempt, even with the courier still around the corner. Now the courier may pick it from the list of
-- the route and go there first; the stop he was going to waits and is the next one after it.
--   * Only a retry can be picked, not any stop: the order of the route is still the store's.
--   * The one exception undoes a pick: the stop the normal order would give is always accepted.
--   * Nothing is stored about the pick: the stop becomes NEXT, and advance_route goes on in the same
--     order as before (first attempts by sequence, then retries), so the interrupted stop comes back first.
begin;

-- Repeating it (a lost answer) returns the same state. The courier of the started route only.
create function public.go_to_retry_now(p_route_id uuid, p_delivery_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_courier uuid := private.require_courier();
  v_route public.routes;
  v_status public.delivery_status;
  v_current uuid;
  v_first uuid;
begin
  perform private.courier_route_id(v_courier, p_route_id);
  v_route := private.lock_route_execution(p_route_id);
  if v_route.status <> 'ON_ROUTE' then
    raise exception 'RPM_ROUTE_STATE' using errcode='55000';
  end if;
  perform private.settle_route_issues(v_route.id, v_now);

  v_status := private.route_delivery_status(v_route.id, p_delivery_id);
  if v_status is null then
    raise exception 'RPM_DELIVERY_NOT_FOUND' using errcode='P0002';
  end if;
  if v_status = 'NEXT' then
    return private.route_progress(v_route.id) || jsonb_build_object('changed', false);
  end if;
  -- Delivered, cancelled or still waiting for the store meanwhile.
  if v_status <> 'ON_ROUTE' then
    raise exception 'RPM_DELIVERY_STATE' using errcode='55000', detail=v_status::text;
  end if;

  select rd.delivery_id into v_first from public.route_deliveries rd
    join public.deliveries d on d.id = rd.delivery_id
    where rd.route_id = v_route.id and d.status in ('ON_ROUTE','NEXT')
    order by (rd.retry_queued_at is not null), rd.retry_queued_at, rd.sequence
    limit 1;
  if p_delivery_id <> v_first and not exists (select 1 from public.route_deliveries
    where route_id = v_route.id and delivery_id = p_delivery_id and retry_queued_at is not null) then
    raise exception 'RPM_DELIVERY_NOT_RETRY' using errcode='55000';
  end if;

  select rd.delivery_id into v_current from public.route_deliveries rd
    join public.deliveries d on d.id = rd.delivery_id
    where rd.route_id = v_route.id and d.status = 'NEXT';
  if v_current is not null then
    -- The courier leaves without delivering: "chegou" starts over when he comes back.
    update public.deliveries set status='ON_ROUTE', arrived_at=null, arrival_source=null where id = v_current;
    -- "Você é o próximo", "está chegando" and "chegou" that did not leave yet would be wrong now. Deleted, not
    -- closed: there is one of each per delivery, and they must still go out on this customer's turn.
    delete from public.delivery_notifications
      where delivery_id = v_current and status = 'PENDING' and claimed_at is null and attempts = 0
        and type::text in ('NEXT_DELIVERY','COURIER_NEARBY','COURIER_ARRIVED');
  end if;
  update public.deliveries set status='NEXT' where id = p_delivery_id;
  return private.route_progress(v_route.id) || jsonb_build_object('changed', true);
end; $$;

-- The customer's page. Same as 20261123120100, plus: the stop the courier is going to counts first, so
-- the customer who was next reads "1 entrega antes da sua" while the retry is made.
create or replace function private.tracking_area(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_delivery public.deliveries;
  v_order public.orders;
  v_restaurant_name text;
  v_route public.routes;
  v_status text;
  v_final_at timestamptz;
  v_stops_before integer;
  v_courier jsonb;
  v_area jsonb;
  v_destination jsonb;
  v_distance integer;
  v_lat double precision;
  v_lng double precision;
  v_at timestamptz;
begin
  select * into v_delivery from public.deliveries where tracking_token = p_token;
  if not found then
    raise exception 'RPM_TRACKING_NOT_FOUND' using errcode='P0002';
  end if;
  -- Finished deliveries stay visible for 24 h; anything else expires a week
  -- after it was created. Expired and unknown tokens look the same.
  v_final_at := case v_delivery.status
    when 'DELIVERED' then v_delivery.delivered_at
    when 'CANCELLED' then v_delivery.cancelled_at
    else v_delivery.created_at + interval '6 days' end;
  if coalesce(v_final_at, v_delivery.updated_at) < v_now - interval '24 hours' then
    raise exception 'RPM_TRACKING_NOT_FOUND' using errcode='P0002';
  end if;

  select * into v_order from public.orders where id = v_delivery.order_id;
  select name into v_restaurant_name from public.restaurants where id = v_delivery.restaurant_id;
  -- Latest route that carried the delivery (a returned order may be retried).
  select r.* into v_route from public.route_deliveries rd
    join public.routes r on r.id = rd.route_id
    where rd.delivery_id = v_delivery.id and r.status <> 'CANCELLED'
    order by r.created_at desc
    limit 1;

  v_status := case v_delivery.status
    when 'WAITING' then 'PREPARING'
    when 'ASSIGNED' then 'PREPARING'
    when 'RETURN_TO_STORE' then 'RETURNING_TO_STORE'
    else v_delivery.status::text end;

  if v_delivery.status in ('ON_ROUTE','NEXT') and v_route.status = 'ON_ROUTE' then
    -- Same execution order as the route: the stop the courier is going to, first attempts, then retries.
    select q.pos - 1 into v_stops_before from (
      select rd.delivery_id, row_number() over (
        order by (d.status <> 'NEXT'), (rd.retry_queued_at is not null), rd.retry_queued_at, rd.sequence) as pos
      from public.route_deliveries rd
      join public.deliveries d on d.id = rd.delivery_id
      where rd.route_id = v_route.id and d.status in ('ON_ROUTE','NEXT')
    ) q where q.delivery_id = v_delivery.id;

    if v_order.latitude is not null then
      v_destination := jsonb_build_object('latitude', v_order.latitude, 'longitude', v_order.longitude);
    end if;

    -- Only a recent point: a stale one would show the courier standing still.
    select l.latitude::double precision, l.longitude::double precision, l.recorded_at
      into v_lat, v_lng, v_at
      from public.courier_locations l
      where l.route_id = v_route.id and l.recorded_at >= v_now - interval '10 minutes'
      order by l.recorded_at desc
      limit 1;

    if v_at is not null then
      if v_delivery.status = 'NEXT' then
        v_courier := jsonb_build_object('latitude', v_lat, 'longitude', v_lng, 'recordedAt', v_at);
      else
        -- Center of the 0.01° cell (~1.1 km × 1 km here); 800 m covers its corners.
        v_area := jsonb_build_object(
          'latitude', round(((floor(v_lat * 100) + 0.5) / 100)::numeric, 3),
          'longitude', round(((floor(v_lng * 100) + 0.5) / 100)::numeric, 3),
          'radiusMeters', 800,
          'recordedAt', date_trunc('minute', v_at));
      end if;
      if v_order.latitude is not null then
        v_distance := private.distance_meters(v_lat, v_lng, v_order.latitude, v_order.longitude);
        v_distance := case when v_delivery.status = 'NEXT'
          then greatest(50, (round(v_distance / 50.0) * 50)::integer)
          else greatest(500, (ceil(v_distance / 500.0) * 500)::integer) end;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'status', v_status,
    'restaurantName', v_restaurant_name,
    'issueReason', case when v_delivery.status = 'ATTEMPT_FAILED' then v_delivery.issue_reason end,
    'stopsBefore', v_stops_before,
    'courier', v_courier,
    'courierArea', v_area,
    'distanceMeters', v_distance,
    'destination', v_destination,
    'startedAt', case when v_delivery.status not in ('WAITING','ASSIGNED','CANCELLED')
      then v_delivery.started_at end,
    'deliveredAt', v_delivery.delivered_at);
end; $$;

revoke all on function private.tracking_area(uuid) from public, anon, authenticated;
revoke all on function public.go_to_retry_now(uuid, uuid) from public, anon;
grant execute on function public.go_to_retry_now(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
