-- Pedidos do iFood (módulo Logistics), fase 2: avisar o iFood do andamento da entrega.
-- Forward-only; hosted application requires separate approval.
--
-- iFood follows an own-delivery order through calls in a fixed order:
--   1 assignDriver (courier's name, mobile and vehicle) → 2 goingToOrigin → 3 arrivedAtOrigin
--   → 4 dispatch → 5 arrivedAtDestination.
-- iFood has no call to undo or change the courier (assignDriver answers 409 once one is set). So the
-- courier is only told to iFood when the route really leaves: when the courier swipes "Iniciar rota"
-- (PREPARING → ON_ROUTE) the route is closed and the courier is at the store, and steps 1–4 are
-- queued together. Step 5 is queued when the courier reports the stop (delivered or not), which
-- happens at the customer's door.
--
-- An outbox, like delivery_notifications: the database decides what to say (in the same transaction
-- as the route change); the Edge Function ifood-sync says it and records the result. One row per
-- order and step, so a retry never repeats a step. A step is sent only after the previous one of the
-- same order was accepted.
begin;

create table private.ifood_order_actions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  delivery_id uuid not null references public.deliveries(id) on delete cascade,
  route_id uuid not null references public.routes(id) on delete cascade,
  action text not null,
  step smallint not null,
  status text not null default 'PENDING',
  attempts integer not null default 0,
  claimed_until timestamptz,
  error_message text,
  created_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz,
  constraint ifood_order_actions_action_check check ((action, step) in (('assignDriver', 1), ('goingToOrigin', 2),
    ('arrivedAtOrigin', 3), ('dispatch', 4), ('arrivedAtDestination', 5))),
  constraint ifood_order_actions_status_check check (status in ('PENDING', 'SENDING', 'SENT', 'FAILED')),
  constraint ifood_order_actions_error_check check (error_message is null or char_length(error_message) <= 300),
  -- A step once per order: a retry, a second route for the same order or a replayed command never repeats it.
  constraint ifood_order_actions_unique unique (delivery_id, action)
);
create index ifood_order_actions_pending_idx on private.ifood_order_actions (restaurant_id, delivery_id, step)
  where status in ('PENDING', 'SENDING');
alter table private.ifood_order_actions enable row level security;

-- =========================================================
-- Queue
-- =========================================================
-- The route left: steps 1–4 for each iFood order on it (not for one cancelled meanwhile).
create function private.enqueue_ifood_route_start()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.ifood_order_actions (restaurant_id, delivery_id, route_id, action, step)
  select d.restaurant_id, d.id, new.id, a.action, a.step
    from public.route_deliveries rd
    join public.deliveries d on d.id = rd.delivery_id
    join public.orders o on o.id = d.order_id
    cross join (values ('assignDriver', 1), ('goingToOrigin', 2), ('arrivedAtOrigin', 3), ('dispatch', 4)) a(action, step)
    where rd.route_id = new.id and o.source = 'IFOOD' and d.status <> 'CANCELLED'
  on conflict (delivery_id, action) do nothing;
  return null;
end; $$;

create trigger routes_enqueue_ifood_start
after update of status on public.routes
for each row
when (old.status = 'PREPARING' and new.status = 'ON_ROUTE')
execute function private.enqueue_ifood_route_start();

-- The courier reported the stop at the door (delivered or not): step 5.
create function private.enqueue_ifood_arrival()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into private.ifood_order_actions (restaurant_id, delivery_id, route_id, action, step)
  select new.restaurant_id, new.delivery_id, new.route_id, 'arrivedAtDestination', 5
    from public.deliveries d join public.orders o on o.id = d.order_id
    where d.id = new.delivery_id and o.source = 'IFOOD'
  on conflict (delivery_id, action) do nothing;
  return null;
end; $$;

create trigger delivery_attempts_enqueue_ifood_arrival
after insert on public.delivery_attempts
for each row
execute function private.enqueue_ifood_arrival();

-- =========================================================
-- Send (service_role: the Edge Function, on behalf of a member of the store)
-- =========================================================
-- The next step of each iFood order of the store, reserved for 2 minutes (two calls at the same time
-- never send it twice). Steps waiting more than 6 hours, or tried 5 times, are given up (FAILED), and so
-- is every later step of that order: iFood would refuse them out of order. The courier's name and
-- mobile go only with assignDriver.
create function public.claim_ifood_actions(p_user_id uuid, p_restaurant_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_claimed jsonb;
begin
  if p_user_id is null or p_restaurant_id is null or not exists (
    select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
      where rm.restaurant_id = p_restaurant_id and rm.user_id = p_user_id and rm.active and r.is_active) then
    raise exception 'RPM_STORE_NOT_FOUND' using errcode='P0002';
  end if;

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

-- SENT (iFood accepted, or already had it), RETRY (try again on the next read; FAILED after 5 tries)
-- or FAILED. Only a step this function reserved.
create function public.complete_ifood_action(p_action_id uuid, p_outcome text, p_error text default null)
returns text language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
  if p_outcome is null or p_outcome not in ('SENT', 'RETRY', 'FAILED') then
    raise exception 'RPM_IFOOD_FIELDS' using errcode='22023';
  end if;
  update private.ifood_order_actions a set
      status = case
        when p_outcome = 'SENT' then 'SENT'
        when p_outcome = 'RETRY' and a.attempts < 5 then 'PENDING'
        else 'FAILED' end,
      sent_at = case when p_outcome = 'SENT' then clock_timestamp() end,
      claimed_until = null,
      error_message = case
        when p_outcome = 'SENT' then null
        when p_outcome = 'RETRY' and a.attempts >= 5 then 'MAX_ATTEMPTS'
        else left(coalesce(p_error, p_outcome), 300) end
    where a.id = p_action_id and a.status = 'SENDING'
    returning a.status into v_status;
  return v_status;
end; $$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on table private.ifood_order_actions from public, anon, authenticated;
revoke all on function private.enqueue_ifood_route_start(), private.enqueue_ifood_arrival()
  from public, anon, authenticated;
revoke all on function public.claim_ifood_actions(uuid, uuid), public.complete_ifood_action(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.claim_ifood_actions(uuid, uuid), public.complete_ifood_action(uuid, text, text)
  to service_role;

notify pgrst, 'reload schema';
commit;
