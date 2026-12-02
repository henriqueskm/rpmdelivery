-- Pedidos e avisos na hora: o webhook do iFood e os sinais do Realtime.
-- Forward-only; hosted application requires separate approval.
--
-- 1. The iFood webhook. iFood posts each event to the Edge Function ifood-webhook as soon as it
--    happens, with no RpmDelivery user behind it. The function brings the order in on behalf of the
--    store's owner (ifood_webhook_actor), through import_order and cancel_order themselves, so every
--    rule of a member's import still applies. Only the function (service_role) may do that.
-- 2. Live signals. When an order, delivery, route or shift changes, the database broadcasts a bare
--    "changed" on private Realtime topics: store:<restaurant id> for the store's members (the panel)
--    and courier:<user id> for each courier it concerns (the app). The message carries nothing else:
--    the panel and the app read what they already read, only sooner. At most one per topic per
--    transaction, delivered after the commit, and a failing broadcast never blocks the write: the
--    30 s reads stay as the backstop. Where Realtime does not exist (local and CI Postgres) the
--    signals and the topic policy are skipped.
begin;

-- =========================================================
-- 1. The iFood webhook acts as the store's owner
-- =========================================================
-- The store's first active owner (a manager when there is no owner); null when the store is
-- inactive or has neither. The webhook passes it to the same service functions the panel's read uses.
create function public.ifood_webhook_actor(p_restaurant_id uuid)
returns uuid language sql stable security definer set search_path='' as $$
  select rm.user_id
    from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
    where rm.restaurant_id = p_restaurant_id and rm.active and r.is_active and rm.role in ('OWNER', 'MANAGER')
    order by rm.role = 'OWNER' desc, rm.created_at, rm.id
    limit 1;
$$;

-- For the rest of this transaction auth.uid() is p_user_id, an active member of the active store.
create function private.act_as_member(p_user_id uuid, p_restaurant_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_user_id is null or p_restaurant_id is null or not exists (
    select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
      where rm.restaurant_id = p_restaurant_id and rm.user_id = p_user_id and rm.active and r.is_active) then
    raise exception 'RPM_STORE_NOT_FOUND' using errcode='P0002';
  end if;
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
end; $$;

-- import_order on behalf of p_user_id. p_order holds import_order's own arguments by name
-- (p_source, p_external_id, ...), as the panel's read sends them.
create function public.ifood_import_order(p_user_id uuid, p_restaurant_id uuid, p_order jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_order is null or jsonb_typeof(p_order) <> 'object' then
    raise exception 'RPM_ORDER_FIELDS' using errcode='22023'; end if;
  perform private.act_as_member(p_user_id, p_restaurant_id);
  return public.import_order(
    p_restaurant_id,
    p_order->>'p_source',
    p_order->>'p_external_id',
    p_order->>'p_customer_name',
    p_order->>'p_customer_phone',
    p_order->>'p_delivery_address',
    p_source_app => p_order->>'p_source_app',
    p_complement => p_order->>'p_complement',
    p_neighborhood => p_order->>'p_neighborhood',
    p_reference => p_order->>'p_reference',
    p_notes => p_order->>'p_notes',
    p_latitude => (p_order->>'p_latitude')::double precision,
    p_longitude => (p_order->>'p_longitude')::double precision,
    p_ordered_at => (p_order->>'p_ordered_at')::timestamptz,
    p_promised_minutes => (p_order->>'p_promised_minutes')::integer,
    p_payment_method => p_order->>'p_payment_method',
    p_amount_due_cents => (p_order->>'p_amount_due_cents')::integer,
    p_change_for_cents => (p_order->>'p_change_for_cents')::integer,
    p_customer_contact => p_order->>'p_customer_contact');
end; $$;

-- cancel_order on behalf of p_user_id: iFood cancelled an order still waiting.
create function public.ifood_cancel_order(p_user_id uuid, p_restaurant_id uuid, p_order_id uuid)
returns text language plpgsql security definer set search_path='' as $$
begin
  perform private.act_as_member(p_user_id, p_restaurant_id);
  return public.cancel_order(p_restaurant_id, p_order_id);
end; $$;

-- =========================================================
-- 2. Live signals
-- =========================================================
-- Broadcasts "changed" on one private topic, once per transaction. Never raises.
create function private.live_signal(p_topic text)
returns void language plpgsql security definer set search_path='' as $$
declare
  v_sent text := coalesce(current_setting('rpm.live_sent', true), '');
begin
  if p_topic is null or position('|' || p_topic || '|' in v_sent) > 0 then return; end if;
  perform set_config('rpm.live_sent', v_sent || '|' || p_topic || '|', true);
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then return; end if;
  begin
    perform realtime.send('{}'::jsonb, 'changed', p_topic, true);
  exception when others then
    null; -- A missed signal only means the next 30 s read shows it.
  end;
end; $$;

-- The courier of a route.
create function private.live_signal_route(p_route_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_user uuid;
begin
  select c.user_id into v_user
    from public.routes r join public.couriers c on c.id = r.courier_id where r.id = p_route_id;
  if v_user is not null then perform private.live_signal('courier:' || v_user); end if;
end; $$;

-- The courier whose route holds a delivery, if any.
create function private.live_signal_delivery(p_delivery_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_route uuid;
begin
  for v_route in select rd.route_id from public.route_deliveries rd where rd.delivery_id = p_delivery_id loop
    perform private.live_signal_route(v_route);
  end loop;
end; $$;

create function private.live_on_order()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_row public.orders;
  v_delivery uuid;
begin
  if tg_op = 'DELETE' then v_row := old; else v_row := new; end if;
  perform private.live_signal('store:' || v_row.restaurant_id);
  for v_delivery in select d.id from public.deliveries d where d.order_id = v_row.id loop
    perform private.live_signal_delivery(v_delivery);
  end loop;
  return null;
end; $$;

create function private.live_on_delivery()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_row public.deliveries;
begin
  if tg_op = 'DELETE' then v_row := old; else v_row := new; end if;
  perform private.live_signal('store:' || v_row.restaurant_id);
  perform private.live_signal_delivery(v_row.id);
  return null;
end; $$;

create function private.live_on_route_delivery()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_row public.route_deliveries;
begin
  if tg_op = 'DELETE' then v_row := old; else v_row := new; end if;
  perform private.live_signal('store:' || v_row.restaurant_id);
  perform private.live_signal_route(v_row.route_id);
  return null;
end; $$;

create function private.live_on_route()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_row public.routes;
begin
  if tg_op = 'DELETE' then v_row := old; else v_row := new; end if;
  perform private.live_signal('store:' || v_row.restaurant_id);
  perform private.live_signal_route(v_row.id);
  return null;
end; $$;

-- A shift that changes moves the line: its courier and every courier with an open shift in the store.
create function private.live_on_shift()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_row public.courier_shifts;
  v_user uuid;
begin
  if tg_op = 'DELETE' then v_row := old; else v_row := new; end if;
  perform private.live_signal('store:' || v_row.restaurant_id);
  for v_user in
    select c.user_id from public.couriers c where c.id = v_row.courier_id
    union
    select c.user_id from public.courier_shifts s join public.couriers c on c.id = s.courier_id
      where s.restaurant_id = v_row.restaurant_id and s.status in ('PENDING', 'AVAILABLE', 'ON_ROUTE', 'RETURNING')
  loop
    perform private.live_signal('courier:' || v_user);
  end loop;
  return null;
end; $$;

create trigger live_signal after insert or update or delete on public.orders
  for each row execute function private.live_on_order();
create trigger live_signal after insert or update or delete on public.deliveries
  for each row execute function private.live_on_delivery();
create trigger live_signal after insert or update or delete on public.route_deliveries
  for each row execute function private.live_on_route_delivery();
create trigger live_signal after insert or update or delete on public.routes
  for each row execute function private.live_on_route();
create trigger live_signal after insert or update or delete on public.courier_shifts
  for each row execute function private.live_on_shift();

-- Who may listen to a topic: a member of the store to store:<id>, a user to their own courier:<id>.
create function private.can_hear_topic(p_topic text)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (
    p_topic = 'courier:' || auth.uid()::text
    or (p_topic like 'store:%' and exists (
      select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
        where rm.restaurant_id::text = substr(p_topic, 7) and rm.user_id = auth.uid() and rm.active and r.is_active)));
$$;

-- Joining a private channel reads realtime.messages under RLS. Nobody may send on these topics:
-- only the database does (realtime.send bypasses RLS).
do $do$
begin
  if to_regclass('realtime.messages') is not null then
    execute $p$
      create policy rpm_live_signals_listen on realtime.messages for select to authenticated
        using (realtime.messages.extension = 'broadcast' and private.can_hear_topic((select realtime.topic())))
    $p$;
  end if;
end $do$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on function public.ifood_webhook_actor(uuid),
  public.ifood_import_order(uuid, uuid, jsonb),
  public.ifood_cancel_order(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.ifood_webhook_actor(uuid),
  public.ifood_import_order(uuid, uuid, jsonb),
  public.ifood_cancel_order(uuid, uuid, uuid)
  to service_role;

revoke all on function private.act_as_member(uuid, uuid),
  private.live_signal(text), private.live_signal_route(uuid), private.live_signal_delivery(uuid),
  private.live_on_order(), private.live_on_delivery(), private.live_on_route_delivery(),
  private.live_on_route(), private.live_on_shift(), private.can_hear_topic(text)
  from public, anon, authenticated;
grant execute on function private.can_hear_topic(text) to authenticated;

notify pgrst, 'reload schema';
commit;
