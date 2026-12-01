-- "Cheguei" pelo botão só com a posição do celular; a loja marca a volta pelo painel.
-- Forward-only; hosted application requires separate approval.
--
-- Until now a swipe without a position was accepted (old apps sent none). In the test of 2026-12-01
-- the courier joined the line twice and closed a route away from the store: the app had no fresh GPS
-- reading and sent nothing. The app (1.0.3) now asks the GPS for a reading at the swipe; the server
-- refuses a swipe without one at a store with a pin:
--   arrive_for_shift (p_auto = false) and arrive_at_store on the way back → RPM_POSITION_REQUIRED.
-- A store without a pin keeps accepting it (nothing to compare), and so does a way back the GPS
-- already saw at the store. For a phone without location the counter decides:
--   mark_shift_arrived (already there) and mark_route_arrived (new): "Chegou" in the panel.
begin;

-- =========================================================
-- 1. Arrival for the shift: the swipe needs a position
-- =========================================================
create or replace function public.arrive_for_shift(
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_accuracy double precision default null,
  p_auto boolean default false
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_courier uuid := private.require_courier();
  v_shift public.courier_shifts;
  v_store record;
  v_meters integer;
begin
  perform private.check_position(p_latitude, p_longitude, p_accuracy);
  select * into v_shift from public.courier_shifts
    where courier_id = v_courier and status not in ('ENDED','REJECTED')
    for update;
  if not found then
    raise exception 'RPM_SHIFT_NOT_FOUND' using errcode='P0002';
  end if;
  if v_shift.arrived_at is not null then
    return jsonb_build_object('shiftId', v_shift.id, 'arrivedAt', v_shift.arrived_at, 'changed', false);
  end if;
  if v_shift.status <> 'AVAILABLE' then
    raise exception 'RPM_SHIFT_STATE' using errcode='55000';
  end if;

  select latitude, longitude into v_store from public.restaurants where id = v_shift.restaurant_id;
  if p_latitude is not null and v_store.latitude is not null then
    v_meters := private.distance_meters(p_latitude, p_longitude,
      v_store.latitude::double precision, v_store.longitude::double precision);
  end if;
  if coalesce(p_auto, false) then
    if v_meters is null or v_meters > 100 or coalesce(p_accuracy, 0) > 50 then
      raise exception 'RPM_NOT_AT_STORE' using errcode='55000';
    end if;
  elsif v_store.latitude is not null and p_latitude is null then
    raise exception 'RPM_POSITION_REQUIRED' using errcode='55000';
  elsif v_meters is not null and private.is_far(v_meters, p_accuracy) then
    raise exception 'RPM_FAR_FROM_STORE %', v_meters using errcode='55000', detail=v_meters::text;
  end if;

  perform private.enter_queue(v_shift.id, v_now, case when coalesce(p_auto, false) then 'GPS' else 'BUTTON' end);
  return jsonb_build_object('shiftId', v_shift.id, 'arrivedAt', v_now, 'changed', true);
end; $$;

-- =========================================================
-- 2. Back from the route: the swipe needs a position too
-- =========================================================
create or replace function public.arrive_at_store(
  p_route_id uuid,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_accuracy double precision default null
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_courier uuid := private.require_courier();
  v_store record;
  v_meters integer;
begin
  perform private.courier_route_id(v_courier, p_route_id);
  perform private.check_position(p_latitude, p_longitude, p_accuracy);
  select r.status, s.latitude, s.longitude into v_store
    from public.routes r join public.restaurants s on s.id = r.restaurant_id
    where r.id = p_route_id;
  if v_store.status = 'RETURNING' and v_store.latitude is not null then
    if p_latitude is null then
      -- The GPS already saw the courier at the store (a batch that reached the server): that counts.
      if private.store_arrival_at(p_route_id) is null then
        raise exception 'RPM_POSITION_REQUIRED' using errcode='55000';
      end if;
    else
      v_meters := private.distance_meters(p_latitude, p_longitude, v_store.latitude, v_store.longitude);
      if private.is_far(v_meters, p_accuracy) then
        raise exception 'RPM_FAR_FROM_STORE %', v_meters using errcode='55000', detail=v_meters::text;
      end if;
    end if;
  end if;
  return private.arrive_at_store_core(p_route_id);
end; $$;

-- =========================================================
-- 3. The counter closes the way back: "Chegou" in the panel
-- =========================================================
alter table public.routes drop constraint routes_arrival_source_check;
alter table public.routes add constraint routes_arrival_source_check
  check (arrival_source is null or arrival_source in ('BUTTON','GPS','STORE'));

-- Any active member of the store, for a route on its way back. The courier goes back to the line at
-- the GPS arrival when the GPS saw it first, else now. Repeating after the arrival changes nothing.
create function public.mark_route_arrived(p_restaurant_id uuid, p_route_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_route public.routes;
begin
  perform private.require_restaurant_member(p_restaurant_id);
  if not exists (select 1 from public.routes where id = p_route_id and restaurant_id = p_restaurant_id) then
    raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002';
  end if;
  v_route := private.lock_route_execution(p_route_id);
  if v_route.status = 'COMPLETED' then
    return jsonb_build_object('routeId', v_route.id, 'changed', false);
  end if;
  if v_route.status <> 'RETURNING' then
    raise exception 'RPM_ROUTE_STATE' using errcode='55000';
  end if;
  perform private.finish_return(v_route, least(coalesce(private.store_arrival_at(v_route.id), v_now), v_now), v_now, 'STORE');
  return jsonb_build_object('routeId', v_route.id, 'changed', true);
end; $$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on function public.arrive_for_shift(double precision, double precision, double precision, boolean) from public, anon;
grant execute on function public.arrive_for_shift(double precision, double precision, double precision, boolean) to authenticated;
revoke all on function public.arrive_at_store(uuid, double precision, double precision, double precision) from public, anon;
grant execute on function public.arrive_at_store(uuid, double precision, double precision, double precision) to authenticated;
revoke all on function public.mark_route_arrived(uuid, uuid) from public, anon;
grant execute on function public.mark_route_arrived(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
