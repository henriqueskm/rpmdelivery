-- A rota cancelada pela loja não volta sozinha, nem o pedido que ela tirou de uma rota: esperam a loja, fora
-- do despacho automático.
-- Forward-only; hosted application requires separate approval. Publish BEFORE or together with the panel:
-- the panel without this column behaves as before, and the previous panel ignores the new board key.
--
-- Before: a cancelled route sent its orders back to WAITING with their old creation time and its courier
-- back to the line, so every open panel found the route due at once and built the same one again. An order
-- taken out of a route not released yet joined it again the same way.
-- Now the orders are held until the store puts them on a route, or gives them back to the automatic
-- dispatch. Kept here, not in the browser, because two panels may be open and any of them may dispatch.
--   * Only with the automatic dispatch on; without it nothing dispatches alone and nothing is held.
--   * Only the store undoing a route holds (cancel_route, update_route_composition); the automatic dispatch
--     itself only adds orders to a route. An order sent back to the line (requeue_delivery) goes as before.
begin;

alter table public.deliveries add column auto_dispatch_held_at timestamptz;
comment on column public.deliveries.auto_dispatch_held_at is
  'Set when the store cancelled its route or took it out of one: the automatic dispatch leaves it alone until the store places or returns it.';

-- Same as 20261111130000, plus: with the automatic dispatch on, the orders are held.
create or replace function public.cancel_route(p_restaurant_id uuid, p_route_id uuid)
returns text language plpgsql security definer set search_path='' as $$
declare
  v_route public.routes;
  v_ids uuid[];
begin
  perform private.require_restaurant_member(p_restaurant_id);
  select * into v_route from public.routes
    where id = p_route_id and restaurant_id = p_restaurant_id
    for update;
  if not found then
    raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002';
  end if;
  if v_route.status = 'CANCELLED' then return 'CANCELLED'; end if;
  if v_route.status <> 'PREPARING' then
    raise exception 'RPM_ROUTE_STATE' using errcode='55000';
  end if;
  v_ids := private.route_delivery_ids(v_route.id);
  perform private.lock_deliveries(p_restaurant_id, v_ids);
  update public.deliveries set status='WAITING', assigned_at=null,
    auto_dispatch_held_at = (select case when r.auto_dispatch then clock_timestamp() end
      from public.restaurants r where r.id = p_restaurant_id)
    where id = any(v_ids) and status = 'ASSIGNED';
  -- route_deliveries rows are kept as history of the cancelled route.
  update public.routes set status='CANCELLED', cancelled_at=clock_timestamp(),
    cancelled_by=auth.uid(), pickup_released_at=null, pickup_released_by=null
    where id = v_route.id;
  return 'CANCELLED';
end; $$;

-- Same as 20261111130000, plus: with the automatic dispatch on, the orders taken out are held.
create or replace function public.update_route_composition(
  p_restaurant_id uuid, p_route_id uuid, p_expected_version integer, p_delivery_ids uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_route public.routes;
  v_current uuid[];
  v_added uuid[];
  v_removed uuid[];
  v_same_set boolean;
  v_locked integer;
begin
  perform private.require_restaurant_member(p_restaurant_id);
  perform private.check_route_delivery_ids(p_delivery_ids);
  select * into v_route from public.routes
    where id = p_route_id and restaurant_id = p_restaurant_id
    for update;
  if not found then
    raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002';
  end if;
  if v_route.status <> 'PREPARING' then
    raise exception 'RPM_ROUTE_STATE' using errcode='55000';
  end if;
  if p_expected_version is distinct from v_route.composition_version then
    raise exception 'RPM_ROUTE_STALE' using errcode='55000';
  end if;

  v_current := private.route_delivery_ids(v_route.id);
  if v_current = p_delivery_ids then
    return private.route_state(v_route) || jsonb_build_object('changed', false);
  end if;
  v_added := array(select x from unnest(p_delivery_ids) x except select y from unnest(v_current) y);
  v_removed := array(select y from unnest(v_current) y except select x from unnest(p_delivery_ids) x);
  v_same_set := cardinality(v_added) = 0 and cardinality(v_removed) = 0;

  -- One ordered lock pass over every touched delivery, then a separate
  -- statement (fresh snapshot) to check availability. See create_route.
  v_locked := private.lock_deliveries(p_restaurant_id, v_added || v_removed);
  if v_locked <> cardinality(v_added) + cardinality(v_removed)
    or exists (select 1 from public.deliveries
      where id = any(v_added) and status <> 'WAITING') then
    raise exception 'RPM_DELIVERY_UNAVAILABLE' using errcode='55000';
  end if;

  update public.deliveries set status='WAITING', assigned_at=null,
    auto_dispatch_held_at = (select case when r.auto_dispatch then clock_timestamp() end
      from public.restaurants r where r.id = p_restaurant_id)
    where id = any(v_removed) and status = 'ASSIGNED';
  delete from public.route_deliveries where route_id = v_route.id;
  perform private.assign_route_deliveries(v_route.id, p_restaurant_id, p_delivery_ids);

  -- Reordering keeps the release; changing which orders go clears it.
  update public.routes set composition_version = composition_version + 1,
    pickup_released_at = case when v_same_set then pickup_released_at end,
    pickup_released_by = case when v_same_set then pickup_released_by end
    where id = v_route.id
    returning * into v_route;
  return private.route_state(v_route) || jsonb_build_object('changed', true);
end; $$;

-- Same as 20261111130000, plus: on a route again, the order is no longer held.
create or replace function private.assign_route_deliveries(p_route_id uuid, p_restaurant_id uuid, p_ids uuid[])
returns void language plpgsql security definer set search_path='' as $$
begin
  insert into public.route_deliveries (restaurant_id, route_id, delivery_id, sequence)
    select p_restaurant_id, p_route_id, t.id, t.ord::integer
    from unnest(p_ids) with ordinality as t(id, ord);
  update public.deliveries set status='ASSIGNED', assigned_at=clock_timestamp(), auto_dispatch_held_at=null
    where restaurant_id = p_restaurant_id and id = any(p_ids) and status = 'WAITING';
end; $$;

-- "Devolver ao automático", any active member. Returns how many were given back: repeated, or already on
-- a route from another panel, it changes nothing.
create function public.return_to_auto_dispatch(p_restaurant_id uuid, p_delivery_ids uuid[])
returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  perform private.require_restaurant_member(p_restaurant_id);
  perform private.lock_deliveries(p_restaurant_id, p_delivery_ids);
  update public.deliveries set auto_dispatch_held_at=null
    where restaurant_id = p_restaurant_id and id = any(p_delivery_ids)
      and status = 'WAITING' and auto_dispatch_held_at is not null;
  get diagnostics n = row_count;
  return n;
end; $$;

-- Same as 20270106120000, plus the held orders.
create or replace function public.get_operations_board(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_board jsonb := private.operations_board_location_off(p_restaurant_id);
begin
  -- Membership was checked by the core.
  return v_board || jsonb_build_object(
    'dayClose', private.day_close_status(p_restaurant_id),
    -- The last close, when it was automatic and nobody has seen its summary yet.
    'daySummary', (select case when c.automatic and c.seen_at is null and c.closed_at >= clock_timestamp() - interval '7 days'
        then c.id end
      from private.store_day_closes c where c.restaurant_id = p_restaurant_id order by c.closed_at desc limit 1),
    -- Orders of a cancelled route, or taken out of one, waiting for the store: the automatic dispatch leaves them alone.
    'autoDispatchHeld', (
      select coalesce(jsonb_agg(d.id order by d.id), '[]')
      from jsonb_array_elements(v_board->'orders') o
      join public.deliveries d on d.id = (o->>'deliveryId')::uuid
      where d.status = 'WAITING' and d.auto_dispatch_held_at is not null));
end; $$;

revoke all on function public.return_to_auto_dispatch(uuid, uuid[]) from public, anon;
grant execute on function public.return_to_auto_dispatch(uuid, uuid[]) to authenticated;

notify pgrst, 'reload schema';
commit;
