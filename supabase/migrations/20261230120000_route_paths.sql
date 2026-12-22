-- Linha pelas ruas, km e minutos das rotas no painel (docs/route-paths.md).
--
-- The way between two consecutive points of a route (store → stop, stop → stop, stop → store), kept per
-- store so each one is asked to Mapbox once (the Directions API is billed per request). A reordered
-- route asks only for the pairs it did not have yet. Same rules as private.route_legs (20261127120000):
-- points rounded to 5 decimals (~1 m), 90 days, private table behind member-checked RPCs called by the
-- panel's server route. A member could only ever write bad paths into their own store's cache.
-- Additive only: nothing that exists changes.
begin;

create table private.route_paths (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  from_latitude numeric(8,5) not null check (from_latitude between -90 and 90),
  from_longitude numeric(8,5) not null check (from_longitude between -180 and 180),
  to_latitude numeric(8,5) not null check (to_latitude between -90 and 90),
  to_longitude numeric(8,5) not null check (to_longitude between -180 and 180),
  seconds integer not null check (seconds between 0 and 86400),
  meters integer not null check (meters between 0 and 1000000),
  -- Encoded polyline, 5 decimals (Mapbox's "polyline").
  path text not null check (length(path) between 1 and 60000),
  fetched_at timestamptz not null default now(),
  primary key (restaurant_id, from_latitude, from_longitude, to_latitude, to_longitude)
);
revoke all on table private.route_paths from public, anon, authenticated;

-- p_points: [{latitude, longitude}, ...] in the route's order (at most 40). Answers the known ways between
-- each point and the next, by the index of the first: [{leg, seconds, meters, path}].
create function public.read_route_paths(p_restaurant_id uuid, p_points jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'RPM_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if not private.is_restaurant_member(p_restaurant_id) then
    raise exception 'RPM_MEMBER_REQUIRED' using errcode = '42501';
  end if;
  if jsonb_typeof(p_points) is distinct from 'array' or jsonb_array_length(p_points) > 40 then
    raise exception 'RPM_ROUTE_PATHS_INPUT' using errcode = '22023';
  end if;
  return coalesce((
    with points as (
      select (p.ordinality - 1)::int as idx,
             round((p.value->>'latitude')::numeric, 5) as lat,
             round((p.value->>'longitude')::numeric, 5) as lng
        from jsonb_array_elements(p_points) with ordinality as p(value, ordinality)
    )
    select jsonb_agg(jsonb_build_object('leg', a.idx, 'seconds', r.seconds, 'meters', r.meters, 'path', r.path) order by a.idx)
      from points a
      join points b on b.idx = a.idx + 1
      join private.route_paths r
        on r.restaurant_id = p_restaurant_id
       and r.from_latitude = a.lat and r.from_longitude = a.lng
       and r.to_latitude = b.lat and r.to_longitude = b.lng
     where r.fetched_at > now() - interval '90 days'), '[]'::jsonb);
end; $$;

-- p_paths: [{fromLatitude, fromLongitude, toLatitude, toLongitude, seconds, meters, path}] (at most 40).
create function public.save_route_paths(p_restaurant_id uuid, p_paths jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_saved integer;
begin
  if auth.uid() is null then
    raise exception 'RPM_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if not private.is_restaurant_member(p_restaurant_id) then
    raise exception 'RPM_MEMBER_REQUIRED' using errcode = '42501';
  end if;
  if jsonb_typeof(p_paths) is distinct from 'array' or jsonb_array_length(p_paths) > 40 then
    raise exception 'RPM_ROUTE_PATHS_INPUT' using errcode = '22023';
  end if;
  insert into private.route_paths as r
    (restaurant_id, from_latitude, from_longitude, to_latitude, to_longitude, seconds, meters, path)
  -- The same pair twice in one call (a route back to an address) would break the upsert.
  select distinct on (from_lat, from_lng, to_lat, to_lng) p_restaurant_id, from_lat, from_lng, to_lat, to_lng, seconds, meters, path
    from (select round((item->>'fromLatitude')::numeric, 5) as from_lat, round((item->>'fromLongitude')::numeric, 5) as from_lng,
                 round((item->>'toLatitude')::numeric, 5) as to_lat, round((item->>'toLongitude')::numeric, 5) as to_lng,
                 (item->>'seconds')::numeric::int as seconds, (item->>'meters')::numeric::int as meters, item->>'path' as path
            from jsonb_array_elements(p_paths) as item) as items
  on conflict (restaurant_id, from_latitude, from_longitude, to_latitude, to_longitude)
  do update set seconds = excluded.seconds, meters = excluded.meters, path = excluded.path, fetched_at = now();
  get diagnostics v_saved = row_count;
  return jsonb_build_object('saved', v_saved);
exception
  when check_violation or invalid_text_representation or numeric_value_out_of_range or not_null_violation then
    raise exception 'RPM_ROUTE_PATHS_INPUT' using errcode = '22023';
end; $$;

revoke all on function public.read_route_paths(uuid, jsonb) from public, anon;
revoke all on function public.save_route_paths(uuid, jsonb) from public, anon;
grant execute on function public.read_route_paths(uuid, jsonb) to authenticated;
grant execute on function public.save_route_paths(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
