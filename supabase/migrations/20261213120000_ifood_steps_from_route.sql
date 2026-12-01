-- Pedidos do iFood: o andamento sai pelo app do motoboy, sem depender do painel aberto.
-- Forward-only; hosted application requires separate approval.
--
-- Until now the steps of an iFood order (courier, pickup, on the way, at the door) were sent only by
-- the panel's ifood-sync, every 30 s while the panel was visible. With the panel closed (test order
-- 7160) the courier's swipe "Iniciar rota" reached iFood 4 minutes late, and the delivery code waited
-- for it. The courier app already calls dispatch-notifications when the route starts, after each stop
-- and every 30 s on the route; that call now also sends the route's iFood steps, and so does
-- ifood-delivery-code before it checks a code.
--
-- Same queue, same order, same reservation: the panel and the courier never send a step twice.
--   claim_ifood_actions(user, store)      the panel (a member of the store), every order of the store;
--   claim_ifood_route_actions(user, route) the courier of the route (or a member), that route's orders.
begin;

-- claim_ifood_actions (20261211120000) without the membership check, optionally for one route.
create function private.claim_ifood_actions_for(p_restaurant_id uuid, p_route_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_claimed jsonb;
begin
  update private.ifood_order_actions a
    set status = 'FAILED', claimed_until = null,
      error_message = case when a.attempts >= 5 then 'MAX_ATTEMPTS' else 'EXPIRED' end
    where a.restaurant_id = p_restaurant_id
      and (a.status = 'PENDING' or (a.status = 'SENDING' and a.claimed_until < v_now))
      and (a.attempts >= 5 or a.created_at < v_now - interval '6 hours');
  update private.ifood_order_actions a
    set status = 'FAILED', claimed_until = null, error_message = 'PREVIOUS_FAILED'
    where a.restaurant_id = p_restaurant_id and a.status = 'PENDING'
      and exists (select 1 from private.ifood_order_actions f
        where f.delivery_id = a.delivery_id and f.status = 'FAILED' and f.step < a.step);

  with next as (
    select distinct on (a.delivery_id) a.id
      from private.ifood_order_actions a
      where a.restaurant_id = p_restaurant_id and a.status <> 'SENT'
        and (p_route_id is null or a.delivery_id in (
          select x.delivery_id from private.ifood_order_actions x where x.route_id = p_route_id))
      order by a.delivery_id, a.step
  ), due as (
    select a.id from private.ifood_order_actions a join next n on n.id = a.id
      where a.status = 'PENDING' or (a.status = 'SENDING' and a.claimed_until < v_now)
      for update of a skip locked
  ), claimed as (
    update private.ifood_order_actions a
      set status = 'SENDING', claimed_until = v_now + interval '2 minutes', attempts = a.attempts + 1
      from due where a.id = due.id
      returning a.id, a.delivery_id, a.route_id, a.action, a.step
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'actionId', c.id,
      'action', c.action,
      'orderId', o.external_id,
      'worker', case when c.action = 'assignDriver' then jsonb_build_object(
        'name', p.name, 'phone', p.phone, 'vehicle', 'MOTORCYCLE') end)
      order by c.delivery_id, c.step), '[]'::jsonb)
    into v_claimed
    from claimed c
    join public.deliveries d on d.id = c.delivery_id
    join public.orders o on o.id = d.order_id
    join public.routes r on r.id = c.route_id
    join public.couriers co on co.id = r.courier_id
    left join public.profiles p on p.id = co.user_id;
  return v_claimed;
end; $$;

-- The panel: unchanged answer, now through the shared core.
create or replace function public.claim_ifood_actions(p_user_id uuid, p_restaurant_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_user_id is null or p_restaurant_id is null or not exists (
    select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
      where rm.restaurant_id = p_restaurant_id and rm.user_id = p_user_id and rm.active and r.is_active) then
    raise exception 'RPM_STORE_NOT_FOUND' using errcode='P0002';
  end if;
  return private.claim_ifood_actions_for(p_restaurant_id, null);
end; $$;

-- The courier's app: the next steps of the iFood orders on this route. The courier of the route or a
-- member of its store; anyone else gets RPM_ROUTE_NOT_FOUND, as with claim_route_notifications.
create function public.claim_ifood_route_actions(p_user_id uuid, p_route_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_route public.routes;
begin
  select * into v_route from public.routes where id = p_route_id;
  if not found or p_user_id is null or not (
    exists (select 1 from public.couriers where id = v_route.courier_id and user_id = p_user_id)
    or exists (select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
      where rm.restaurant_id = v_route.restaurant_id and rm.user_id = p_user_id and rm.active and r.is_active)) then
    raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002';
  end if;
  return private.claim_ifood_actions_for(v_route.restaurant_id, p_route_id);
end; $$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on function private.claim_ifood_actions_for(uuid, uuid) from public, anon, authenticated;
revoke all on function public.claim_ifood_actions(uuid, uuid), public.claim_ifood_route_actions(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_ifood_actions(uuid, uuid), public.claim_ifood_route_actions(uuid, uuid)
  to service_role;

notify pgrst, 'reload schema';
commit;
