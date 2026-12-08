-- Integrações: a base comum dos pedidos que chegam de outros sistemas (Cardápio Web, Saipos, Suitable,
-- Anota AI). Forward-only and additive; hosted application requires separate approval.
--
-- Each integration lives in its own Edge Functions and its own folder; this migration is what they
-- share, so none of them changes the order, route or iFood code:
--   1. Where an order came from: orders.source accepts CARDAPIO_WEB and ANOTA_AI (Saipos and Suitable
--      use the OPEN_DELIVERY source that already exists, with the app's name in source_app), and
--      orders.integration_id says which store↔account link brought it.
--   2. The link (public.store_integrations): one per store and system, an external account belongs
--      to one store at a time. Its secrets (tokens, credentials) sit apart in a private table that
--      only the Edge Functions (service_role) read.
--   3. The event log (private.integration_events): what came in and went out, never personal data,
--      kept 30 days. The provider's own event id makes a redelivered webhook a duplicate.
--   4. The outbox (private.integration_order_actions): the delivery's progress for orders an
--      integration brought, queued by the route itself (courier on the way, at the door, delivered,
--      not delivered, cancelled). Each integration's function claims its own and tells its system.
-- iFood keeps its own link (the IFOOD_MERCHANTS secret), queue and functions, untouched; its card on
-- the Integrações page reads what it already records.
begin;

-- =========================================================
-- 1. Origin
-- =========================================================
alter table public.orders drop constraint orders_source_check;
alter table public.orders
  add constraint orders_source_check
    check (source in ('PANEL', 'PRINTER', 'OPEN_DELIVERY', 'IFOOD', 'CARDAPIO_WEB', 'ANOTA_AI'));

-- import_order (20261224120000) accepting the new sources. Same signature and body otherwise.
create or replace function public.import_order(
  p_restaurant_id uuid,
  p_source text,
  p_external_id text,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_source_app text default null,
  p_complement text default null,
  p_neighborhood text default null,
  p_reference text default null,
  p_notes text default null,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_address_provider text default null,
  p_address_provider_id text default null,
  p_ordered_at timestamptz default null,
  p_promised_minutes integer default null,
  p_payment_method text default null,
  p_amount_due_cents integer default null,
  p_change_for_cents integer default null,
  p_customer_contact text default null,
  p_items jsonb default null
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_external text := private.clean_text(p_external_id);
  v_app text := private.clean_text(p_source_app);
  v_order_id uuid;
  v_delivery_id uuid;
  v_result jsonb;
begin
  perform private.require_restaurant_member(p_restaurant_id);
  if p_source is null or p_source not in ('PRINTER', 'OPEN_DELIVERY', 'IFOOD', 'CARDAPIO_WEB', 'ANOTA_AI') then
    raise exception 'RPM_ORDER_FIELDS' using errcode='22023', detail='source'; end if;
  if v_external is null or char_length(v_external) > 80 or v_external ~ '[[:cntrl:]]' then
    raise exception 'RPM_ORDER_FIELDS' using errcode='22023', detail='external_id'; end if;
  if char_length(v_app) > 40 then
    raise exception 'RPM_ORDER_FIELDS' using errcode='22023', detail='source_app'; end if;

  select o.id, d.id into v_order_id, v_delivery_id
    from public.orders o join public.deliveries d on d.order_id = o.id
    where o.restaurant_id = p_restaurant_id and o.source = p_source
      and coalesce(o.source_app, '') = coalesce(v_app, '') and o.external_id = v_external;
  if found then
    return jsonb_build_object('orderId', v_order_id, 'deliveryId', v_delivery_id, 'created', false);
  end if;

  -- The request id comes from the external code, so two imports of the same order at the same time
  -- meet on create_order's idempotency key and only one order is created.
  v_result := private.create_order_core(
    p_restaurant_id,
    md5(concat_ws('|', p_restaurant_id::text, p_source, coalesce(v_app, ''), v_external))::uuid,
    p_customer_name, p_customer_phone, p_delivery_address, p_complement, p_neighborhood,
    p_reference, p_notes, p_latitude, p_longitude, p_address_provider, p_address_provider_id,
    p_ordered_at, p_promised_minutes, p_payment_method, p_amount_due_cents, p_change_for_cents,
    p_customer_contact);
  if (v_result->>'created')::boolean then
    update public.orders set source = p_source, source_app = v_app, external_id = v_external,
      items = private.clean_order_items(p_items)
      where id = (v_result->>'orderId')::uuid;
  end if;
  return v_result;
end; $$;

-- =========================================================
-- 2. The store↔account link
-- =========================================================
-- provider: the system. IFOOD is listed for a later move of its link; today iFood is not stored here.
-- status: PENDING (being connected), ACTIVE, PAUSED (the store turned it off; the link stays),
--   DISCONNECTED (secrets wiped; kept for the history of its orders).
-- external_account_id: the store's id in that system (merchant id). An account is linked to one
--   store at a time, so one store can never receive another store's orders.
-- inbound_client_id: when the system calls us with credentials we issued to this link (Open
--   Delivery's client id), the public half of them, to find the link from the call.
-- settings: options that are not secret ({"statusSync": false} stops the progress going back).
create table public.store_integrations (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  provider text not null,
  status text not null default 'PENDING',
  external_account_id text,
  external_account_name text,
  inbound_client_id text,
  settings jsonb not null default '{}'::jsonb,
  connected_by uuid references auth.users(id) on delete set null,
  connected_at timestamptz,
  disconnected_at timestamptz,
  last_event_at timestamptz,
  last_error_at timestamptz,
  last_error text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint store_integrations_provider_check
    check (provider in ('IFOOD', 'CARDAPIO_WEB', 'SAIPOS', 'SUITABLE', 'ANOTA_AI')),
  constraint store_integrations_status_check check (status in ('PENDING', 'ACTIVE', 'PAUSED', 'DISCONNECTED')),
  constraint store_integrations_account_check check (external_account_id is null
    or (char_length(external_account_id) between 1 and 120 and external_account_id !~ '[[:cntrl:]]')),
  constraint store_integrations_account_name_check check (external_account_name is null
    or (char_length(external_account_name) between 1 and 160 and external_account_name !~ '[[:cntrl:]]')),
  constraint store_integrations_client_check check (inbound_client_id is null
    or (char_length(inbound_client_id) between 8 and 120 and inbound_client_id !~ '[[:cntrl:]]')),
  constraint store_integrations_settings_check check (jsonb_typeof(settings) = 'object'),
  constraint store_integrations_error_check check (last_error is null or char_length(last_error) <= 300),
  -- Active or paused means connected to an account.
  constraint store_integrations_connected_check
    check (status not in ('ACTIVE', 'PAUSED') or (external_account_id is not null and connected_at is not null)),
  constraint store_integrations_store_unique unique (restaurant_id, provider)
);
create unique index store_integrations_account_unique on public.store_integrations (provider, external_account_id)
  where external_account_id is not null and status <> 'DISCONNECTED';
create unique index store_integrations_client_unique on public.store_integrations (provider, inbound_client_id)
  where inbound_client_id is not null and status <> 'DISCONNECTED';
alter table public.store_integrations enable row level security;

-- Tokens and credentials of a link. Only the Edge Functions read them, through the functions below.
create table private.store_integration_secrets (
  integration_id uuid primary key references public.store_integrations(id) on delete cascade,
  secret jsonb not null,
  updated_at timestamptz not null default clock_timestamp(),
  constraint store_integration_secrets_check check (jsonb_typeof(secret) = 'object' and pg_column_size(secret) <= 8192)
);
alter table private.store_integration_secrets enable row level security;

-- The link that brought an order (null: typed, printed or iFood).
alter table public.orders
  add column integration_id uuid references public.store_integrations(id) on delete set null;
create index orders_integration_idx on public.orders (integration_id) where integration_id is not null;

-- =========================================================
-- 3. Event log
-- =========================================================
-- direction IN (the system called us, or we read it) or OUT (we told it something).
-- status: RECEIVED (being handled), PROCESSED, IGNORED (nothing to do: another kind of order),
--   FAILED (try again: a redelivery is handled again), ATTENTION (the store must look: for example
--   an order cancelled in the system while already on a route).
-- No payloads, names, phones or addresses: the type, the ids and a short error.
create table private.integration_events (
  id bigint generated always as identity primary key,
  integration_id uuid references public.store_integrations(id) on delete cascade,
  restaurant_id uuid references public.restaurants(id) on delete cascade,
  provider text not null,
  direction text not null,
  event_type text not null,
  external_event_id text,
  external_order_id text,
  order_id uuid references public.orders(id) on delete set null,
  status text not null,
  http_status smallint,
  error text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint integration_events_provider_check
    check (provider in ('IFOOD', 'CARDAPIO_WEB', 'SAIPOS', 'SUITABLE', 'ANOTA_AI')),
  constraint integration_events_direction_check check (direction in ('IN', 'OUT')),
  constraint integration_events_type_check check (char_length(event_type) between 1 and 60 and event_type !~ '[[:cntrl:]]'),
  constraint integration_events_ids_check check (
    (external_event_id is null or (char_length(external_event_id) between 1 and 120 and external_event_id !~ '[[:cntrl:]]'))
    and (external_order_id is null or (char_length(external_order_id) between 1 and 120 and external_order_id !~ '[[:cntrl:]]'))),
  constraint integration_events_status_check
    check (status in ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED', 'ATTENTION')),
  constraint integration_events_http_check check (http_status is null or http_status between 100 and 599),
  constraint integration_events_error_check check (error is null or char_length(error) <= 300)
);
-- A provider's event once (a redelivered webhook finds the first one).
create unique index integration_events_external_unique on private.integration_events (provider, external_event_id)
  where external_event_id is not null;
create index integration_events_store_idx on private.integration_events (restaurant_id, created_at desc);
alter table private.integration_events enable row level security;

-- =========================================================
-- 4. Outbox: the delivery's progress back to the system
-- =========================================================
-- action (step, the order they are sent in for a delivery):
--   COURIER_ASSIGNED 1 and DISPATCHED 2  the courier swiped "Iniciar rota" (the route is closed and
--                                        the courier is at the store, as iFood's steps 1-4)
--   ARRIVED 3                            at the customer's door (GPS or "Cheguei")
--   DELIVERED 4 / NOT_DELIVERED 4        the courier reported the stop
--   CANCELLED 9                          the order was cancelled in RpmDelivery
-- One row per delivery, route and action: a second route for the same order (after a failed
-- attempt) queues its own courier and departure. A step goes out only after the earlier steps of
-- the same delivery were sent or given up; a step given up does not hold the next ones.
create table private.integration_order_actions (
  id uuid primary key default gen_random_uuid(),
  integration_id uuid not null references public.store_integrations(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  provider text not null,
  delivery_id uuid not null references public.deliveries(id) on delete cascade,
  route_id uuid references public.routes(id) on delete cascade,
  action text not null,
  step smallint not null,
  status text not null default 'PENDING',
  attempts integer not null default 0,
  claimed_until timestamptz,
  error_message text,
  created_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz,
  constraint integration_order_actions_action_check check ((action, step) in (('COURIER_ASSIGNED', 1),
    ('DISPATCHED', 2), ('ARRIVED', 3), ('DELIVERED', 4), ('NOT_DELIVERED', 4), ('CANCELLED', 9))),
  constraint integration_order_actions_status_check
    check (status in ('PENDING', 'SENDING', 'SENT', 'SKIPPED', 'FAILED')),
  constraint integration_order_actions_error_check check (error_message is null or char_length(error_message) <= 300)
);
create unique index integration_order_actions_unique
  on private.integration_order_actions (delivery_id, coalesce(route_id, '00000000-0000-0000-0000-000000000000'::uuid), action);
create index integration_order_actions_pending_idx on private.integration_order_actions (provider, restaurant_id, created_at)
  where status in ('PENDING', 'SENDING');
create index integration_order_actions_route_idx on private.integration_order_actions (route_id)
  where status in ('PENDING', 'SENDING');
alter table private.integration_order_actions enable row level security;

-- Queues one action for each delivery given, when its order came through an active link that sends
-- progress back. Never raises: a queue failure must not stop the route.
create function private.queue_integration_action(p_delivery_ids uuid[], p_route_id uuid, p_action text, p_step smallint)
returns void language plpgsql security definer set search_path='' as $$
begin
  insert into private.integration_order_actions (integration_id, restaurant_id, provider, delivery_id, route_id, action, step)
  select si.id, d.restaurant_id, si.provider, d.id, p_route_id, p_action, p_step
    from public.deliveries d
    join public.orders o on o.id = d.order_id
    join public.store_integrations si on si.id = o.integration_id
    where d.id = any(p_delivery_ids) and si.status = 'ACTIVE'
      and coalesce(si.settings->>'statusSync', 'true') <> 'false'
  on conflict do nothing;
exception when others then
  null;
end; $$;

-- The route left: courier and departure for each order on it (not for one cancelled meanwhile).
create function private.integration_on_route_start()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_deliveries uuid[];
begin
  select array_agg(d.id) into v_deliveries
    from public.route_deliveries rd join public.deliveries d on d.id = rd.delivery_id
    where rd.route_id = new.id and d.status <> 'CANCELLED';
  if v_deliveries is not null then
    perform private.queue_integration_action(v_deliveries, new.id, 'COURIER_ASSIGNED', 1::smallint);
    perform private.queue_integration_action(v_deliveries, new.id, 'DISPATCHED', 2::smallint);
  end if;
  return null;
end; $$;

create trigger routes_integration_start
after update of status on public.routes
for each row
when (old.status = 'PREPARING' and new.status = 'ON_ROUTE')
execute function private.integration_on_route_start();

-- At the door (arrived_at set by GPS or "Cheguei"), and cancelled.
create function private.integration_on_delivery_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_route uuid;
begin
  if new.arrived_at is not null and old.arrived_at is null then
    select rd.route_id into v_route
      from public.route_deliveries rd join public.routes r on r.id = rd.route_id
      where rd.delivery_id = new.id and r.status in ('ON_ROUTE', 'RETURNING')
      order by r.created_at desc limit 1;
    perform private.queue_integration_action(array[new.id], v_route, 'ARRIVED', 3::smallint);
  end if;
  -- Not when the system itself cancelled it (integration_cancel_order): it already knows.
  if new.status = 'CANCELLED' and old.status <> 'CANCELLED'
     and coalesce(current_setting('rpm.integration_cancel', true), '') = '' then
    perform private.queue_integration_action(array[new.id], null, 'CANCELLED', 9::smallint);
  end if;
  return null;
end; $$;

create trigger deliveries_integration_change
after update of arrived_at, status on public.deliveries
for each row
execute function private.integration_on_delivery_change();

-- The courier reported the stop.
create function private.integration_on_attempt()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform private.queue_integration_action(array[new.delivery_id], new.route_id,
    case when new.outcome = 'DELIVERED' then 'DELIVERED' else 'NOT_DELIVERED' end, 4::smallint);
  return null;
end; $$;

create trigger delivery_attempts_integration
after insert on public.delivery_attempts
for each row
execute function private.integration_on_attempt();

-- =========================================================
-- Helpers
-- =========================================================
-- The orders.source an integration's orders get, and the default source_app.
create function private.integration_order_source(p_provider text)
returns text language sql immutable set search_path='' as $$
  select case p_provider
    when 'CARDAPIO_WEB' then 'CARDAPIO_WEB'
    when 'ANOTA_AI' then 'ANOTA_AI'
    when 'SAIPOS' then 'OPEN_DELIVERY'
    when 'SUITABLE' then 'OPEN_DELIVERY'
    when 'IFOOD' then 'IFOOD' end;
$$;

create function private.integration_default_app(p_provider text)
returns text language sql immutable set search_path='' as $$
  select case p_provider when 'SAIPOS' then 'Saipos' when 'SUITABLE' then 'Suitable' end;
$$;

-- An active owner or manager of the active store.
create function private.is_store_manager(p_user_id uuid, p_restaurant_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select p_user_id is not null and exists (
    select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
      where rm.restaurant_id = p_restaurant_id and rm.user_id = p_user_id and rm.active and r.is_active
        and rm.role in ('OWNER', 'MANAGER'));
$$;

-- =========================================================
-- The store (authenticated): the Integrações page
-- =========================================================
-- Every link of the store, what happened lately, and iFood as the panel already knows it.
create function public.get_store_integrations(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_since timestamptz := clock_timestamp() - interval '24 hours';
begin
  perform private.require_member_to_read(p_restaurant_id);
  return jsonb_build_object(
    'canManage', private.is_store_manager(auth.uid(), p_restaurant_id),
    'integrations', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'provider', si.provider,
          'status', si.status,
          'externalAccountId', si.external_account_id,
          'externalAccountName', si.external_account_name,
          'settings', si.settings,
          'connectedAt', si.connected_at,
          'lastEventAt', si.last_event_at,
          'lastErrorAt', si.last_error_at,
          'lastError', si.last_error,
          'received24h', (select count(*) from private.integration_events e
            where e.integration_id = si.id and e.direction = 'IN' and e.created_at >= v_since),
          'failed24h', (select count(*) from private.integration_events e
            where e.integration_id = si.id and e.status = 'FAILED' and e.created_at >= v_since),
          'pendingActions', (select count(*) from private.integration_order_actions a
            where a.integration_id = si.id and a.status in ('PENDING', 'SENDING')))
        order by si.provider), '[]'::jsonb)
      from public.store_integrations si where si.restaurant_id = p_restaurant_id),
    -- What the store must look at (last 12 hours): an order cancelled in the system while on a route.
    'attention', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'id', e.id, 'provider', e.provider, 'eventType', e.event_type,
          'externalOrderId', e.external_order_id, 'orderId', e.order_id, 'at', e.created_at)
        order by e.created_at desc), '[]'::jsonb)
      from private.integration_events e
      where e.restaurant_id = p_restaurant_id and e.status = 'ATTENTION'
        and e.created_at >= clock_timestamp() - interval '12 hours'),
    -- iFood (linked by the platform): its last read of the events, as ifood-sync records it.
    'ifood', (
      select jsonb_build_object('linked', true, 'lastReadAt', p.polled_at)
        from private.ifood_polls p where p.restaurant_id = p_restaurant_id));
end; $$;

-- The store turns a link off for a while (orders stop coming in, progress stops going back) or on.
create function public.set_store_integration_paused(p_restaurant_id uuid, p_provider text, p_paused boolean)
returns text language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
  if auth.uid() is null then raise exception 'RPM_AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.is_store_manager(auth.uid(), p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode='42501'; end if;
  if p_paused is null then raise exception 'RPM_INTEGRATION_FIELDS' using errcode='22023'; end if;
  update public.store_integrations si
    set status = case when p_paused then 'PAUSED' else 'ACTIVE' end, updated_at = clock_timestamp()
    where si.restaurant_id = p_restaurant_id and si.provider = p_provider and si.status in ('ACTIVE', 'PAUSED')
    returning si.status into v_status;
  if v_status is null then raise exception 'RPM_INTEGRATION_NOT_FOUND' using errcode='P0002'; end if;
  return v_status;
end; $$;

-- The store disconnects: the secrets go, and the account is free to link again (here or elsewhere).
-- Progress not yet sent is given up. Orders already brought stay.
create function public.disconnect_store_integration(p_restaurant_id uuid, p_provider text)
returns text language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'RPM_AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.is_store_manager(auth.uid(), p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode='42501'; end if;
  update public.store_integrations si
    set status = 'DISCONNECTED', disconnected_at = clock_timestamp(), updated_at = clock_timestamp()
    where si.restaurant_id = p_restaurant_id and si.provider = p_provider and si.status <> 'DISCONNECTED'
    returning si.id into v_id;
  if v_id is null then raise exception 'RPM_INTEGRATION_NOT_FOUND' using errcode='P0002'; end if;
  delete from private.store_integration_secrets where integration_id = v_id;
  update private.integration_order_actions set status = 'SKIPPED', claimed_until = null, error_message = 'DISCONNECTED'
    where integration_id = v_id and status in ('PENDING', 'SENDING');
  return 'DISCONNECTED';
end; $$;

-- =========================================================
-- The Edge Functions (service_role)
-- =========================================================
-- Connects (or reconnects) the store to an account, on behalf of an owner or manager the function
-- has identified (the user's JWT, an OAuth state it issued). RPM_INTEGRATION_TAKEN when the account
-- is linked to another store. p_secret replaces the stored secret when given.
create function public.integration_connect(
  p_user_id uuid,
  p_restaurant_id uuid,
  p_provider text,
  p_external_account_id text,
  p_external_account_name text default null,
  p_settings jsonb default null,
  p_secret jsonb default null,
  p_inbound_client_id text default null,
  p_status text default 'ACTIVE'
)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_account text := private.clean_text(p_external_account_id);
  v_name text := left(private.clean_text(p_external_account_name), 160);
  v_id uuid;
begin
  if not private.is_store_manager(p_user_id, p_restaurant_id) then
    raise exception 'RPM_MANAGER_REQUIRED' using errcode='42501'; end if;
  if p_provider is null or p_provider not in ('CARDAPIO_WEB', 'SAIPOS', 'SUITABLE', 'ANOTA_AI')
     or p_status is null or p_status not in ('PENDING', 'ACTIVE')
     or (p_status = 'ACTIVE' and v_account is null)
     or (p_settings is not null and jsonb_typeof(p_settings) <> 'object')
     or (p_secret is not null and jsonb_typeof(p_secret) <> 'object') then
    raise exception 'RPM_INTEGRATION_FIELDS' using errcode='22023'; end if;
  if v_account is not null and exists (select 1 from public.store_integrations si
      where si.provider = p_provider and si.external_account_id = v_account and si.status <> 'DISCONNECTED'
        and si.restaurant_id <> p_restaurant_id) then
    raise exception 'RPM_INTEGRATION_TAKEN' using errcode='23505'; end if;

  insert into public.store_integrations as si (restaurant_id, provider, status, external_account_id,
      external_account_name, inbound_client_id, settings, connected_by, connected_at)
    values (p_restaurant_id, p_provider, p_status, v_account, v_name, p_inbound_client_id,
      coalesce(p_settings, '{}'::jsonb), p_user_id, case when p_status = 'ACTIVE' then clock_timestamp() end)
    on conflict (restaurant_id, provider) do update set
      status = excluded.status,
      external_account_id = excluded.external_account_id,
      external_account_name = coalesce(excluded.external_account_name, si.external_account_name),
      inbound_client_id = coalesce(excluded.inbound_client_id, si.inbound_client_id),
      settings = case when p_settings is null then si.settings else excluded.settings end,
      connected_by = excluded.connected_by,
      connected_at = excluded.connected_at,
      disconnected_at = null, last_error = null, last_error_at = null,
      updated_at = clock_timestamp()
    returning si.id into v_id;
  if p_secret is not null then
    insert into private.store_integration_secrets (integration_id, secret) values (v_id, p_secret)
      on conflict (integration_id) do update set secret = excluded.secret, updated_at = clock_timestamp();
  end if;
  return v_id;
end; $$;

-- The link a call belongs to: by the account id the system sends, or by the client id it used.
-- Null when there is none (or it was disconnected). actorId: the owner or manager imports run as.
create function public.integration_find(p_provider text, p_external_account_id text default null,
  p_inbound_client_id text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('integrationId', si.id, 'restaurantId', si.restaurant_id, 'provider', si.provider,
      'status', si.status, 'externalAccountId', si.external_account_id, 'settings', si.settings,
      'actorId', public.ifood_webhook_actor(si.restaurant_id))
    from public.store_integrations si
    where si.provider = p_provider and si.status <> 'DISCONNECTED'
      and ((p_external_account_id is not null and si.external_account_id = p_external_account_id)
        or (p_inbound_client_id is not null and si.inbound_client_id = p_inbound_client_id))
    limit 1;
$$;

create function public.integration_get_secret(p_integration_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select s.secret from private.store_integration_secrets s
    join public.store_integrations si on si.id = s.integration_id
    where s.integration_id = p_integration_id and si.status <> 'DISCONNECTED';
$$;

-- A refreshed token. Not for a disconnected link.
create function public.integration_set_secret(p_integration_id uuid, p_secret jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_secret is null or jsonb_typeof(p_secret) <> 'object' then
    raise exception 'RPM_INTEGRATION_FIELDS' using errcode='22023'; end if;
  if not exists (select 1 from public.store_integrations where id = p_integration_id and status <> 'DISCONNECTED') then
    return false; end if;
  insert into private.store_integration_secrets (integration_id, secret) values (p_integration_id, p_secret)
    on conflict (integration_id) do update set secret = excluded.secret, updated_at = clock_timestamp();
  return true;
end; $$;

-- Records an event (and the link's last event or error). With the provider's event id, the same
-- event again updates the first row; the answer is that row's status BEFORE this call (null: new).
-- So a webhook calls it with RECEIVED first: PROCESSED or IGNORED back means a duplicate to answer
-- 200 at once; null or FAILED means handle it, then call again with the outcome.
create function public.integration_log_event(
  p_provider text,
  p_direction text,
  p_event_type text,
  p_status text,
  p_integration_id uuid default null,
  p_external_event_id text default null,
  p_external_order_id text default null,
  p_order_id uuid default null,
  p_http_status integer default null,
  p_error text default null
)
returns text language plpgsql security definer set search_path='' as $$
declare
  v_store uuid;
  v_previous text;
  v_error text := left(regexp_replace(p_error, '[[:cntrl:]]', ' ', 'g'), 300);
begin
  if p_integration_id is not null then
    select si.restaurant_id into v_store from public.store_integrations si
      where si.id = p_integration_id and si.provider = p_provider;
    if v_store is null then raise exception 'RPM_INTEGRATION_NOT_FOUND' using errcode='P0002'; end if;
  end if;
  if p_external_event_id is not null then
    select e.status into v_previous from private.integration_events e
      where e.provider = p_provider and e.external_event_id = p_external_event_id for update;
  end if;
  if v_previous is not null then
    update private.integration_events e set
        status = case when p_status = 'RECEIVED' and e.status in ('PROCESSED', 'IGNORED', 'ATTENTION') then e.status
          else p_status end,
        order_id = coalesce(p_order_id, e.order_id),
        external_order_id = coalesce(p_external_order_id, e.external_order_id),
        http_status = coalesce(p_http_status, e.http_status),
        error = v_error, updated_at = clock_timestamp()
      where e.provider = p_provider and e.external_event_id = p_external_event_id;
  else
    insert into private.integration_events (integration_id, restaurant_id, provider, direction, event_type,
        external_event_id, external_order_id, order_id, status, http_status, error)
      values (p_integration_id, v_store, p_provider, p_direction, p_event_type,
        p_external_event_id, p_external_order_id, p_order_id, p_status, p_http_status, v_error);
  end if;
  if p_integration_id is not null then
    update public.store_integrations si set
        last_event_at = case when p_direction = 'IN' then clock_timestamp() else si.last_event_at end,
        last_error_at = case when p_status = 'FAILED' then clock_timestamp() else si.last_error_at end,
        last_error = case when p_status = 'FAILED' then coalesce(v_error, p_event_type) else si.last_error end
      where si.id = p_integration_id;
  end if;
  -- 30 days of history, trimmed a little at a time.
  delete from private.integration_events where id in (
    select id from private.integration_events where created_at < clock_timestamp() - interval '30 days' limit 200);
  return v_previous;
end; $$;

-- import_order for a link, as the store's owner (or manager): the order's source comes from the
-- system, its integration_id from the link. p_order holds import_order's own arguments by name, as
-- ifood_import_order takes them (p_external_id, p_customer_name, ..., p_items); p_source is ignored.
-- RPM_INTEGRATION_OFF when the link is not active (paused, disconnected) or the store has nobody
-- to bring it for.
create function public.integration_import_order(p_integration_id uuid, p_order jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_link public.store_integrations;
  v_actor uuid;
  v_result jsonb;
begin
  if p_order is null or jsonb_typeof(p_order) <> 'object' then
    raise exception 'RPM_ORDER_FIELDS' using errcode='22023'; end if;
  select * into v_link from public.store_integrations where id = p_integration_id;
  if not found or v_link.status <> 'ACTIVE' or v_link.provider = 'IFOOD' then
    raise exception 'RPM_INTEGRATION_OFF' using errcode='P0002'; end if;
  v_actor := public.ifood_webhook_actor(v_link.restaurant_id);
  if v_actor is null then raise exception 'RPM_INTEGRATION_OFF' using errcode='P0002'; end if;
  perform private.act_as_member(v_actor, v_link.restaurant_id);
  v_result := public.import_order(
    v_link.restaurant_id,
    private.integration_order_source(v_link.provider),
    p_order->>'p_external_id',
    p_order->>'p_customer_name',
    p_order->>'p_customer_phone',
    p_order->>'p_delivery_address',
    p_source_app => coalesce(p_order->>'p_source_app', private.integration_default_app(v_link.provider)),
    p_complement => p_order->>'p_complement',
    p_neighborhood => p_order->>'p_neighborhood',
    p_reference => p_order->>'p_reference',
    p_notes => p_order->>'p_notes',
    p_latitude => (p_order->>'p_latitude')::double precision,
    p_longitude => (p_order->>'p_longitude')::double precision,
    p_address_provider => p_order->>'p_address_provider',
    p_address_provider_id => p_order->>'p_address_provider_id',
    p_ordered_at => (p_order->>'p_ordered_at')::timestamptz,
    p_promised_minutes => (p_order->>'p_promised_minutes')::integer,
    p_payment_method => p_order->>'p_payment_method',
    p_amount_due_cents => (p_order->>'p_amount_due_cents')::integer,
    p_change_for_cents => (p_order->>'p_change_for_cents')::integer,
    p_customer_contact => p_order->>'p_customer_contact',
    p_items => p_order->'p_items');
  update public.orders set integration_id = v_link.id
    where id = (v_result->>'orderId')::uuid and integration_id is null;
  return v_result;
end; $$;

-- The system cancelled an order. CANCELLED: it was waiting and is now cancelled (or already was).
-- ON_ROUTE: it already left with a courier; nothing changes, and the store is told (ATTENTION).
-- NOT_FOUND: no such order here (never brought, or another kind).
create function public.integration_cancel_order(p_integration_id uuid, p_external_id text,
  p_source_app text default null)
returns text language plpgsql security definer set search_path='' as $$
declare
  v_link public.store_integrations;
  v_actor uuid;
  v_order uuid;
  v_status text;
begin
  select * into v_link from public.store_integrations where id = p_integration_id;
  if not found or v_link.status = 'DISCONNECTED' then
    raise exception 'RPM_INTEGRATION_OFF' using errcode='P0002'; end if;
  select o.id, d.status::text into v_order, v_status
    from public.orders o join public.deliveries d on d.order_id = o.id
    where o.restaurant_id = v_link.restaurant_id and o.integration_id = v_link.id
      and o.external_id = private.clean_text(p_external_id)
      and (p_source_app is null or o.source_app = p_source_app)
    limit 1;
  if v_order is null then return 'NOT_FOUND'; end if;
  if v_status = 'CANCELLED' then return 'CANCELLED'; end if;
  if v_status <> 'WAITING' then
    insert into private.integration_events (integration_id, restaurant_id, provider, direction, event_type,
        external_order_id, order_id, status)
      values (v_link.id, v_link.restaurant_id, v_link.provider, 'IN', 'ORDER_CANCELLED_ON_ROUTE',
        left(p_external_id, 120), v_order, 'ATTENTION');
    return 'ON_ROUTE';
  end if;
  v_actor := public.ifood_webhook_actor(v_link.restaurant_id);
  if v_actor is null then raise exception 'RPM_INTEGRATION_OFF' using errcode='P0002'; end if;
  perform private.act_as_member(v_actor, v_link.restaurant_id);
  perform set_config('rpm.integration_cancel', 'on', true);
  v_status := public.cancel_order(v_link.restaurant_id, v_order);
  perform set_config('rpm.integration_cancel', '', true);
  return v_status;
end; $$;

-- Which systems have progress waiting for this route (the courier's app pings their functions).
-- The courier of the route or a member of its store.
create function public.integration_route_providers(p_user_id uuid, p_route_id uuid)
returns text[] language plpgsql stable security definer set search_path='' as $$
declare v_store uuid;
begin
  select r.restaurant_id into v_store from public.routes r
    left join public.couriers c on c.id = r.courier_id
    where r.id = p_route_id and (c.user_id = p_user_id or exists (select 1 from public.restaurant_members rm
      where rm.restaurant_id = r.restaurant_id and rm.user_id = p_user_id and rm.active));
  if v_store is null then raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002'; end if;
  return coalesce((select array_agg(distinct a.provider order by a.provider) from private.integration_order_actions a
    where a.route_id = p_route_id and a.status in ('PENDING', 'SENDING')), '{}');
end; $$;

-- The next actions of one system, reserved for 2 minutes (two calls at the same time never send
-- one twice). Scope: a route (the courier's app; the courier of that route or a member) or a store
-- (the panel; a member). Actions waiting more than 6 hours, or tried 5 times, are given up (FAILED).
-- Only a delivery's next step: the earlier ones were sent or given up. The courier's name, mobile and
-- RpmDelivery id go with COURIER_ASSIGNED.
create function public.claim_integration_actions(p_provider text, p_user_id uuid,
  p_restaurant_id uuid default null, p_route_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_store uuid := p_restaurant_id;
  v_claimed jsonb;
begin
  if p_route_id is not null then
    select r.restaurant_id into v_store from public.routes r
      left join public.couriers c on c.id = r.courier_id
      where r.id = p_route_id and (p_restaurant_id is null or r.restaurant_id = p_restaurant_id)
        and (c.user_id = p_user_id or exists (select 1 from public.restaurant_members rm
          where rm.restaurant_id = r.restaurant_id and rm.user_id = p_user_id and rm.active));
    if v_store is null then raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002'; end if;
  elsif p_user_id is null or v_store is null or not exists (
      select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
        where rm.restaurant_id = v_store and rm.user_id = p_user_id and rm.active and r.is_active) then
    raise exception 'RPM_STORE_NOT_FOUND' using errcode='P0002';
  end if;

  update private.integration_order_actions a
    set status = 'FAILED', claimed_until = null,
      error_message = case when a.attempts >= 5 then 'MAX_ATTEMPTS' else 'EXPIRED' end
    where a.provider = p_provider and a.restaurant_id = v_store
      and (a.status = 'PENDING' or (a.status = 'SENDING' and a.claimed_until < v_now))
      and (a.attempts >= 5 or a.created_at < v_now - interval '6 hours');

  with due as (
    select a.id from private.integration_order_actions a
      join public.store_integrations si on si.id = a.integration_id and si.status = 'ACTIVE'
      where a.provider = p_provider and a.restaurant_id = v_store
        and (p_route_id is null or a.route_id = p_route_id
          or (a.route_id is null and a.delivery_id in (select rd.delivery_id from public.route_deliveries rd
            where rd.route_id = p_route_id)))
        and (a.status = 'PENDING' or (a.status = 'SENDING' and a.claimed_until < v_now))
        and not exists (select 1 from private.integration_order_actions e
          where e.delivery_id = a.delivery_id and e.status in ('PENDING', 'SENDING')
            and (e.step < a.step or (e.step = a.step and e.created_at < a.created_at)))
      order by a.created_at
      limit 50
      for update of a skip locked
  ), claimed as (
    update private.integration_order_actions a
      set status = 'SENDING', claimed_until = v_now + interval '2 minutes', attempts = a.attempts + 1
      from due where a.id = due.id
      returning a.id, a.integration_id, a.delivery_id, a.route_id, a.action, a.step, a.created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'actionId', c.id,
      'integrationId', c.integration_id,
      'action', c.action,
      'orderId', o.id,
      'deliveryId', c.delivery_id,
      'routeId', c.route_id,
      'externalOrderId', o.external_id,
      'sourceApp', o.source_app,
      'at', c.created_at,
      'courier', case when c.action = 'COURIER_ASSIGNED' then jsonb_build_object(
        'id', co.id, 'name', p.name, 'phone', p.phone) end)
      order by c.delivery_id, c.step), '[]'::jsonb)
    into v_claimed
    from claimed c
    join public.deliveries d on d.id = c.delivery_id
    join public.orders o on o.id = d.order_id
    left join public.routes r on r.id = c.route_id
    left join public.couriers co on co.id = r.courier_id
    left join public.profiles p on p.id = co.user_id;
  return v_claimed;
end; $$;

-- SENT (the system took it, or already had it), SKIPPED (nothing to tell it: for example the order
-- was cancelled there), RETRY (next call; FAILED after 5 tries) or FAILED. Only an action reserved.
create function public.complete_integration_action(p_action_id uuid, p_outcome text, p_error text default null)
returns text language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
  if p_outcome is null or p_outcome not in ('SENT', 'SKIPPED', 'RETRY', 'FAILED') then
    raise exception 'RPM_INTEGRATION_FIELDS' using errcode='22023';
  end if;
  update private.integration_order_actions a set
      status = case
        when p_outcome in ('SENT', 'SKIPPED') then p_outcome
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
revoke all on table public.store_integrations from public, anon, authenticated;
revoke all on table private.store_integration_secrets, private.integration_events,
  private.integration_order_actions from public, anon, authenticated;

revoke all on function private.queue_integration_action(uuid[], uuid, text, smallint),
  private.integration_on_route_start(), private.integration_on_delivery_change(), private.integration_on_attempt(),
  private.integration_order_source(text), private.integration_default_app(text),
  private.is_store_manager(uuid, uuid)
  from public, anon, authenticated;

revoke all on function public.get_store_integrations(uuid),
  public.set_store_integration_paused(uuid, text, boolean),
  public.disconnect_store_integration(uuid, text)
  from public, anon;
grant execute on function public.get_store_integrations(uuid),
  public.set_store_integration_paused(uuid, text, boolean),
  public.disconnect_store_integration(uuid, text)
  to authenticated;

revoke all on function public.integration_connect(uuid, uuid, text, text, text, jsonb, jsonb, text, text),
  public.integration_find(text, text, text),
  public.integration_get_secret(uuid),
  public.integration_set_secret(uuid, jsonb),
  public.integration_log_event(text, text, text, text, uuid, text, text, uuid, integer, text),
  public.integration_import_order(uuid, jsonb),
  public.integration_cancel_order(uuid, text, text),
  public.integration_route_providers(uuid, uuid),
  public.claim_integration_actions(text, uuid, uuid, uuid),
  public.complete_integration_action(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.integration_connect(uuid, uuid, text, text, text, jsonb, jsonb, text, text),
  public.integration_find(text, text, text),
  public.integration_get_secret(uuid),
  public.integration_set_secret(uuid, jsonb),
  public.integration_log_event(text, text, text, text, uuid, text, text, uuid, integer, text),
  public.integration_import_order(uuid, jsonb),
  public.integration_cancel_order(uuid, text, text),
  public.integration_route_providers(uuid, uuid),
  public.claim_integration_actions(text, uuid, uuid, uuid),
  public.complete_integration_action(uuid, text, text)
  to service_role;

notify pgrst, 'reload schema';
commit;
