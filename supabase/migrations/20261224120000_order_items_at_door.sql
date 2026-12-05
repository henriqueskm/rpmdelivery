-- Itens do pedido na porta do cliente: o motoboy confere antes de entregar.
-- Forward-only; hosted application requires separate approval.
--
-- Couriers forget an item. When the courier arrives at the customer (swipe or GPS), the app shows
-- the order's items to check with the customer ("Conferi com o cliente"), and "Faltou item" tells
-- the store in the chat. Only orders that bring their items: iFood (from its order details) and the
-- printer (read from the receipt). Orders typed in the panel have none, and the app shows nothing.
--
-- orders.items: [{ "quantity": 2, "name": "X-Bacon", "details": ["Ponto: ao ponto", "Obs.: sem picles"] }].
-- The items come from other systems' text: import_order keeps what is readable and drops the rest,
-- so an odd item never refuses the order.
begin;

alter table public.orders add column items jsonb;
alter table public.orders add constraint orders_items_check
  check (items is null or (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 60));

-- The readable part of a list of items, or null. Names up to 120 characters, quantity 1 to 99
-- (missing: 1), up to 12 details of up to 160 characters each, up to 60 items.
create function private.clean_order_items(p_items jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  v_item jsonb;
  v_name text;
  v_quantity integer;
  v_details jsonb;
  v_detail jsonb;
  v_text text;
  v_items jsonb := '[]'::jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then return null; end if;
  for v_item in select value from jsonb_array_elements(p_items) limit 60 loop
    continue when jsonb_typeof(v_item) <> 'object';
    v_name := left(regexp_replace(private.clean_text(case when jsonb_typeof(v_item->'name') = 'string'
      then v_item->>'name' end), '[[:cntrl:]]', ' ', 'g'), 120);
    continue when v_name is null;
    v_quantity := case when jsonb_typeof(v_item->'quantity') = 'number'
      and (v_item->>'quantity')::numeric between 1 and 99 then floor((v_item->>'quantity')::numeric)::integer else 1 end;
    v_details := '[]'::jsonb;
    if jsonb_typeof(v_item->'details') = 'array' then
      for v_detail in select value from jsonb_array_elements(v_item->'details') loop
        exit when jsonb_array_length(v_details) >= 12;
        continue when jsonb_typeof(v_detail) <> 'string';
        v_text := left(regexp_replace(private.clean_text(v_detail #>> '{}'), '[[:cntrl:]]', ' ', 'g'), 160);
        if v_text is not null then v_details := v_details || to_jsonb(v_text); end if;
      end loop;
    end if;
    v_items := v_items || jsonb_build_object('quantity', v_quantity, 'name', v_name, 'details', v_details);
  end loop;
  return nullif(v_items, '[]'::jsonb);
end; $$;

-- import_order (20261210120000) with the order's items. A new parameter changes the signature, so
-- the old one goes; panels and functions that do not send items keep working (default null).
drop function public.import_order(uuid, text, text, text, text, text, text, text, text, text, text,
  double precision, double precision, text, text, timestamptz, integer, text, integer, integer, text);

create function public.import_order(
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
    update public.orders set source = p_source, source_app = v_app, external_id = v_external,
      items = private.clean_order_items(p_items)
      where id = (v_result->>'orderId')::uuid;
  end if;
  return v_result;
end; $$;

-- The iFood webhook's import (20261215120000), passing the items too.
create or replace function public.ifood_import_order(p_user_id uuid, p_restaurant_id uuid, p_order jsonb)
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
    p_customer_contact => p_order->>'p_customer_contact',
    p_items => p_order->'p_items');
end; $$;

-- The courier's route (20261222120100) with each stop's items (null: the order brought none).
create or replace function public.get_courier_route()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_courier uuid := private.require_courier();
  v_route public.routes;
begin
  select * into v_route from public.routes
    where courier_id = v_courier and status in ('PREPARING','ON_ROUTE','RETURNING');
  if not found then
    return null;
  end if;

  return private.route_progress(v_route.id) || jsonb_build_object(
    'pickupReleasedAt', v_route.pickup_released_at,
    'startedAt', v_route.started_at,
    'restaurant', (select jsonb_build_object('name', r.name, 'phone', r.phone,
        'address', r.address, 'latitude', r.latitude, 'longitude', r.longitude)
      from public.restaurants r where r.id = v_route.restaurant_id),
    'stops', (select coalesce(jsonb_agg(jsonb_build_object(
        'deliveryId', d.id,
        'sequence', rd.sequence,
        'status', d.status,
        'retryQueuedAt', rd.retry_queued_at,
        'customerName', o.customer_name,
        'address', o.delivery_address,
        'complement', o.complement,
        'neighborhood', o.neighborhood,
        'reference', o.reference,
        'notes', o.notes,
        'latitude', o.latitude,
        'longitude', o.longitude,
        'deadlineAt', o.ordered_at + make_interval(mins => o.promised_minutes),
        'attempts', (select count(*) from public.delivery_attempts a
          where a.route_id = v_route.id and a.delivery_id = d.id),
        -- Null when the store did not say how the customer pays.
        'payment', case when o.payment_method is null then null else jsonb_build_object(
          'method', o.payment_method, 'amountDueCents', o.amount_due_cents,
          'changeForCents', o.change_for_cents) end,
        -- iFood asked for the delivery code: the app shows "Digitar código de entrega" instead of "Entregue".
        'codeRequired', exists (select 1 from private.ifood_delivery_codes c where c.delivery_id = d.id),
        'arrivedAt', d.arrived_at,
        'items', o.items)
        order by rd.sequence), '[]'::jsonb)
      from public.route_deliveries rd
      join public.deliveries d on d.id = rd.delivery_id
      join public.orders o on o.id = d.order_id
      where rd.route_id = v_route.id));
end; $$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on function private.clean_order_items(jsonb) from public, anon, authenticated;
revoke all on function public.import_order(uuid, text, text, text, text, text, text, text, text, text, text,
  double precision, double precision, text, text, timestamptz, integer, text, integer, integer, text, jsonb) from public, anon;
grant execute on function public.import_order(uuid, text, text, text, text, text, text, text, text, text, text,
  double precision, double precision, text, text, timestamptz, integer, text, integer, integer, text, jsonb) to authenticated;
revoke all on function public.get_courier_route() from public, anon;
grant execute on function public.get_courier_route() to authenticated;

notify pgrst, 'reload schema';
commit;
