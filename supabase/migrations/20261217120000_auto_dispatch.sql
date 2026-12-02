-- Despacho automático: the panel builds the route by itself for the courier first in line.
-- Forward-only; hosted application requires separate approval.
--
-- Optional per store, off by default. The store's panel does the work (the same "Sugerir rotas"
-- grouping, then create_route), so nothing runs on the server: the database only keeps the choice
-- and how long to wait so orders can go together. A route made this way still waits for the store
-- to release the pickup, as any other.
begin;

alter table public.restaurants
  add column auto_dispatch boolean not null default false,
  add column auto_dispatch_hold_minutes smallint not null default 5
    check (auto_dispatch_hold_minutes between 0 and 30);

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
    'canEdit', private.is_restaurant_manager(p_restaurant_id));
end; $$;

-- On or off, and the wait (0 to 30 minutes) counted from the oldest order waiting. Owner or manager.
create function public.set_auto_dispatch(p_restaurant_id uuid, p_on boolean, p_hold_minutes integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'RPM_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if not private.is_restaurant_manager(p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode = '42501';
  end if;
  if p_on is null or p_hold_minutes is null or p_hold_minutes not between 0 and 30 then
    raise exception 'RPM_ROUTE_SETTINGS_INVALID' using errcode = '22023';
  end if;
  update public.restaurants
     set auto_dispatch = p_on, auto_dispatch_hold_minutes = p_hold_minutes, updated_at = now()
   where id = p_restaurant_id;
  return public.get_route_settings(p_restaurant_id);
end; $$;

revoke all on function public.get_route_settings(uuid) from public, anon;
grant execute on function public.get_route_settings(uuid) to authenticated;
revoke all on function public.set_auto_dispatch(uuid, boolean, integer) from public, anon;
grant execute on function public.set_auto_dispatch(uuid, boolean, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
