-- Pedidos do iFood (módulo Logistics), fase 1: receber.
-- Forward-only; hosted application requires separate approval.
--
-- The Edge Function ifood-sync, called by the panel every 30 s, reads the store's iFood events and
-- brings each new delivery order through import_order with source IFOOD (the order's iFood id as
-- the external code, so an event delivered twice never makes a copy). Which iFood store belongs to
-- which RpmDelivery store is set by the platform operator in the function's settings, never by a
-- store: one store must not be able to read another store's iFood orders.
--
-- 1. orders.source accepts IFOOD, and import_order brings it.
-- 2. claim_ifood_poll: at most one read of the iFood events every 29 s per store (iFood asks for
--    30 s), however many panels are open. Only for the function (service_role), on behalf of a
--    member of the store.
begin;

-- =========================================================
-- 1. Origin IFOOD
-- =========================================================
alter table public.orders drop constraint orders_source_check;
alter table public.orders
  add constraint orders_source_check check (source in ('PANEL', 'PRINTER', 'OPEN_DELIVERY', 'IFOOD'));

-- import_order (20261204120000), now also for IFOOD. Nothing else changes.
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
  p_customer_contact text default null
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
  if p_source is null or p_source not in ('PRINTER', 'OPEN_DELIVERY', 'IFOOD') then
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
    update public.orders set source = p_source, source_app = v_app, external_id = v_external
      where id = (v_result->>'orderId')::uuid;
  end if;
  return v_result;
end; $$;

-- =========================================================
-- 2. One read of the iFood events every 29 s per store
-- =========================================================
create table private.ifood_polls (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  polled_at timestamptz not null
);
alter table private.ifood_polls enable row level security;

-- True when this call may read the events now (and marks the time); false when another read
-- happened less than 29 s ago. A user who is not an active member of an active store gets
-- RPM_STORE_NOT_FOUND, the same answer as a store that does not exist.
create function public.claim_ifood_poll(p_user_id uuid, p_restaurant_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_claimed boolean;
begin
  if p_user_id is null or p_restaurant_id is null or not exists (
    select 1 from public.restaurant_members rm join public.restaurants r on r.id = rm.restaurant_id
      where rm.restaurant_id = p_restaurant_id and rm.user_id = p_user_id and rm.active and r.is_active) then
    raise exception 'RPM_STORE_NOT_FOUND' using errcode='P0002';
  end if;
  insert into private.ifood_polls as p (restaurant_id, polled_at) values (p_restaurant_id, v_now)
    on conflict (restaurant_id) do update set polled_at = excluded.polled_at
      where p.polled_at <= v_now - interval '29 seconds'
    returning true into v_claimed;
  return coalesce(v_claimed, false);
end; $$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on table private.ifood_polls from public, anon, authenticated;
revoke all on function public.claim_ifood_poll(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_ifood_poll(uuid, uuid) to service_role;

revoke all on function public.import_order(uuid, text, text, text, text, text, text, text, text, text, text,
  double precision, double precision, text, text, timestamptz, integer, text, integer, integer, text) from public, anon;
grant execute on function public.import_order(uuid, text, text, text, text, text, text, text, text, text, text,
  double precision, double precision, text, text, timestamptz, integer, text, integer, integer, text) to authenticated;

notify pgrst, 'reload schema';
commit;
