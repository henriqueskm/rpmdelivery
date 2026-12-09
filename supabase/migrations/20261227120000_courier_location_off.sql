-- The store sees when a courier on the street has the phone's location off ("Sem GPS · 5 min").
-- Until now only the courier was told (app 1.0.15). Counting "no point for X minutes" would cry wolf:
-- the app only sends a point after moving 10 m, so a courier waiting at a door sends nothing for minutes.
-- So the app itself says when the location went off and when it came back.
-- Additive: two nullable columns on routes, one command for the courier, one key more on the board.
begin;

alter table public.routes
  add column location_off_since timestamptz,
  add column location_off_reason text
    constraint routes_location_off_reason check (location_off_reason in ('SWITCHED_OFF', 'NO_PERMISSION')),
  add constraint routes_location_off_together check ((location_off_since is null) = (location_off_reason is null));

-- =========================================================
-- COURIER: the app reports the location off (or back on)
-- =========================================================
-- p_problem: 'SWITCHED_OFF' (the phone's switch), 'NO_PERMISSION' (the app lost the permission) or null (working).
-- Only the courier of the route. Off the street (the route ended while the call was on its way) it changes
-- nothing and does not fail: the app would only try again. The time is the server's, so a phone with a wrong
-- clock never shows "Sem GPS há 3 h"; it keeps the first moment while the location stays off.
create function public.report_courier_location_state(p_route_id uuid, p_problem text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_courier uuid := private.require_courier();
  v_route public.routes;
begin
  perform private.courier_route_id(v_courier, p_route_id);
  if p_problem is not null and p_problem not in ('SWITCHED_OFF', 'NO_PERMISSION') then
    raise exception 'RPM_LOCATION_FIELDS' using errcode='22023';
  end if;
  select * into v_route from public.routes where id = p_route_id;
  if v_route.status not in ('ON_ROUTE', 'RETURNING') then
    return jsonb_build_object('locationOffSince', null);
  end if;
  -- Only a real change writes (and wakes the store's board): the app repeats the state after a restart.
  if v_route.location_off_reason is distinct from p_problem then
    update public.routes
       set location_off_since = case when p_problem is null then null
             else coalesce(location_off_since, clock_timestamp()) end,
           location_off_reason = p_problem
     where id = p_route_id
     returning * into v_route;
  end if;
  return jsonb_build_object('locationOffSince', v_route.location_off_since);
end; $$;

-- =========================================================
-- Board: the routes on the street whose courier has the location off
-- =========================================================
alter function public.get_operations_board(uuid) set schema private;
alter function private.get_operations_board(uuid) rename to operations_board_missing_items;

create function public.get_operations_board(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_board jsonb := private.operations_board_missing_items(p_restaurant_id);
begin
  -- Membership was checked by the core.
  return v_board || jsonb_build_object('locationOff', (
    select coalesce(jsonb_agg(jsonb_build_object(
        'routeId', r.id, 'since', r.location_off_since, 'reason', r.location_off_reason)
        order by r.id), '[]'::jsonb)
    from public.routes r
    where r.restaurant_id = p_restaurant_id
      and r.status in ('ON_ROUTE', 'RETURNING')
      and r.location_off_since is not null));
end; $$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on function public.report_courier_location_state(uuid, text) from public, anon;
grant execute on function public.report_courier_location_state(uuid, text) to authenticated;
revoke all on function private.operations_board_missing_items(uuid) from public, anon, authenticated;
revoke all on function public.get_operations_board(uuid) from public, anon;
grant execute on function public.get_operations_board(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
