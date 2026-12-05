-- A loja pula as etapas do motoboy quando o celular dele descarrega.
-- Forward-only; hosted application requires separate approval.
--
-- The courier's phone died during the shift: it stays charging at the store and the courier goes out
-- with the paper slips, as before the app. The panel then does what the app would do:
--   * "Saiu" (store_start_route): the route goes on the street as if the courier had swiped "Iniciar
--     rota". A pickup not released yet is released in the same command.
--   * "Entregue" (store_complete_delivery): any stop still on the route, in any order (the store
--     hears from the courier which ones went well), not only the current one.
--     Except an iFood stop whose customer code iFood still waits for: only the app can send it.
--   * "Chegou" on the way back already exists (mark_route_arrived, 20261214120000).
-- Everything else follows as from the app: the triggers notify the customers and iFood, the courier
-- earns the delivery fee, and the day close counts it. When the phone is back, the app shows the route
-- as the store left it. Who did it stays recorded: routes.started_by_store, delivery_attempts.by_store
-- (reported_by is the store member).
begin;

alter table public.routes add column started_by_store boolean not null default false;
alter table public.delivery_attempts add column by_store boolean not null default false;

-- The store's route, or the same "not found" for anything else.
create function private.store_route_id(p_restaurant_id uuid, p_route_id uuid)
returns uuid language plpgsql stable security definer set search_path='' as $$
begin
  if not exists (select 1 from public.routes where id = p_route_id and restaurant_id = p_restaurant_id) then
    raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002';
  end if;
  return p_route_id;
end; $$;

-- =========================================================
-- "Saiu": the store starts the route for the courier
-- =========================================================
-- Same checks and effects as start_route (20261112120000), without the courier and the composition
-- version: the store sees the route as it is. Repeating after the start changes nothing.
create function public.store_start_route(p_restaurant_id uuid, p_route_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_route public.routes;
  v_shift public.courier_shifts;
  v_ids uuid[];
begin
  perform private.require_restaurant_member(p_restaurant_id);
  perform private.store_route_id(p_restaurant_id, p_route_id);
  v_route := private.lock_route_execution(p_route_id);

  if v_route.status in ('ON_ROUTE','RETURNING','COMPLETED') then
    return private.route_progress(v_route.id) || jsonb_build_object('started', false);
  end if;
  if v_route.status <> 'PREPARING' then
    raise exception 'RPM_ROUTE_STATE' using errcode='55000';
  end if;

  select * into v_shift from public.courier_shifts where id = v_route.courier_shift_id;
  if v_shift.status <> 'AVAILABLE' then
    raise exception 'RPM_SHIFT_NOT_AVAILABLE' using errcode='55000';
  end if;
  perform 1 from public.restaurant_couriers rc
    join public.restaurants r on r.id = rc.restaurant_id
    where rc.id = v_shift.restaurant_courier_id and rc.status = 'ACTIVE' and r.is_active
    for share of rc;
  if not found then
    raise exception 'RPM_COURIER_LINK_REQUIRED' using errcode='55000';
  end if;

  v_ids := private.route_delivery_ids(v_route.id);
  if cardinality(v_ids) = 0 or exists (select 1 from public.deliveries
    where id = any(v_ids) and status <> 'ASSIGNED') then
    raise exception 'RPM_DELIVERY_UNAVAILABLE' using errcode='55000';
  end if;

  -- The orders are in the courier's hands: the pickup counts as released by whoever said "Saiu".
  if v_route.pickup_released_at is null then
    update public.routes set pickup_released_at=v_now, pickup_released_by=auth.uid() where id = v_route.id;
  end if;
  update public.deliveries set status='ON_ROUTE', started_at=v_now where id = any(v_ids);
  update public.orders set status='DELIVERING'
    where id in (select order_id from public.deliveries where id = any(v_ids));
  update public.routes set status='ON_ROUTE', started_at=v_now, started_by_store=true where id = v_route.id;
  update public.courier_shifts set status='ON_ROUTE' where id = v_shift.id;
  perform private.advance_route(v_route.id, v_now);
  return private.route_progress(v_route.id) || jsonb_build_object('started', true);
end; $$;

-- =========================================================
-- "Entregue": the store marks a stop delivered for the courier
-- =========================================================
-- Like complete_delivery (20261112120000), for any stop still to attempt (NEXT or ON_ROUTE): the
-- courier tells the store which ones went well, in any order. No distance check: there is no phone.
-- p_request_id makes a retry safe (same answer, nothing recorded twice).
create function public.store_complete_delivery(
  p_restaurant_id uuid, p_request_id uuid, p_route_id uuid, p_delivery_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_route public.routes;
  v_attempt public.delivery_attempts;
  v_status public.delivery_status;
begin
  perform private.require_restaurant_member(p_restaurant_id);
  if p_request_id is null then
    raise exception 'RPM_REQUEST_ID_REQUIRED' using errcode='22023';
  end if;
  perform private.store_route_id(p_restaurant_id, p_route_id);
  v_route := private.lock_route_execution(p_route_id);

  -- Replay check after the locks: a concurrent replay sees the committed attempt.
  select * into v_attempt from public.delivery_attempts
    where route_id = v_route.id and client_request_id = p_request_id;
  if found then
    return private.route_progress(v_route.id) || private.delivery_state(v_attempt.delivery_id)
      || jsonb_build_object('outcome', v_attempt.outcome, 'replayed', true);
  end if;
  if v_route.status <> 'ON_ROUTE' then
    raise exception 'RPM_ROUTE_STATE' using errcode='55000';
  end if;
  perform private.settle_route_issues(v_route.id, v_now);

  v_status := private.route_delivery_status(v_route.id, p_delivery_id);
  if v_status is null then
    raise exception 'RPM_DELIVERY_NOT_FOUND' using errcode='P0002';
  end if;
  if v_status not in ('NEXT','ON_ROUTE') then
    raise exception 'RPM_DELIVERY_STATE' using errcode='55000', detail=v_status::text;
  end if;
  -- iFood asked for the customer's code (20261212120000) and has not accepted one: marking it here
  -- would leave the order "entrega pendente" in iFood. The courier types the code in the app.
  if exists (select 1 from private.ifood_delivery_codes
    where delivery_id = p_delivery_id and verified_at is null) then
    raise exception 'RPM_IFOOD_CODE_REQUIRED' using errcode='55000';
  end if;

  insert into public.delivery_attempts (restaurant_id, route_id, delivery_id, attempt,
    outcome, reported_at, reported_by, client_request_id, by_store)
  values (v_route.restaurant_id, v_route.id, p_delivery_id,
    (select count(*) + 1 from public.delivery_attempts
      where route_id = v_route.id and delivery_id = p_delivery_id),
    'DELIVERED', v_now, auth.uid(), p_request_id, true);
  update public.deliveries set status='DELIVERED', delivered_at=v_now where id = p_delivery_id;
  update public.orders set status='DELIVERED'
    where id = (select order_id from public.deliveries where id = p_delivery_id);
  -- The current stop delivered: the next one becomes NEXT; the last one sends the route back.
  perform private.advance_route(v_route.id, v_now);
  return private.route_progress(v_route.id) || private.delivery_state(p_delivery_id)
    || jsonb_build_object('outcome', 'DELIVERED', 'replayed', false);
end; $$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on function private.store_route_id(uuid, uuid) from public, anon, authenticated;
revoke all on function public.store_start_route(uuid, uuid) from public, anon;
grant execute on function public.store_start_route(uuid, uuid) to authenticated;
revoke all on function public.store_complete_delivery(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.store_complete_delivery(uuid, uuid, uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
