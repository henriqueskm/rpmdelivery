-- "Faltou item" vira ocorrência para a loja resolver.
-- Forward-only; hosted application requires separate approval.
--
-- At the door the courier checks the order's items with the customer (20261224120000). When something
-- is missing he marks it, delivers what he has and goes on: he never waits for the store. The store
-- gets an occurrence and resolves it one of three ways:
--   SEND    "Enviar o que faltou": a new order to the same customer and address, with only the missing
--           items and nothing to collect, waiting for dispatch like any other (any courier takes it).
--   REFUND  "Reembolsar o cliente": the customer did not want to wait. The store records how much it
--           gives back; the refund itself happens outside the app (Pix, the delivery app's own refund).
--   DONE    "Já resolvido": solved some other way.
begin;

create table public.missing_item_reports (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id),
  -- One report per delivery; reporting again while open replaces the list.
  delivery_id uuid not null unique references public.deliveries(id),
  route_id uuid not null references public.routes(id),
  courier_id uuid not null references public.couriers(id),
  client_request_id uuid not null,
  items jsonb not null,
  reported_at timestamptz not null default now(),
  resolution text,
  refund_cents integer,
  replacement_delivery_id uuid references public.deliveries(id),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id),
  constraint missing_item_reports_items_check
    check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 60),
  constraint missing_item_reports_resolution_check
    check (resolution is null or resolution in ('SEND', 'REFUND', 'DONE')),
  constraint missing_item_reports_resolved_check check ((resolution is null) = (resolved_at is null)),
  constraint missing_item_reports_refund_check
    check ((resolution = 'REFUND') = (refund_cents is not null) and (refund_cents is null or refund_cents between 1 and 10000000)),
  constraint missing_item_reports_send_check check ((resolution = 'SEND') = (replacement_delivery_id is not null))
);

create index missing_item_reports_restaurant_idx on public.missing_item_reports (restaurant_id, reported_at desc);

-- Read and written only through the functions below.
alter table public.missing_item_reports enable row level security;
revoke all on table public.missing_item_reports from public, anon, authenticated;

-- =========================================================
-- Courier: "Avisar a loja"
-- =========================================================
-- The stop he is at (NEXT) or one he already delivered on the same route (a report sent late, after
-- the swipe). The request id makes a repeat answer the same report.
create function public.report_missing_items(p_request_id uuid, p_route_id uuid, p_delivery_id uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_courier uuid := private.require_courier();
  v_restaurant uuid;
  v_status public.delivery_status;
  v_items jsonb := private.clean_order_items(p_items);
  v_report public.missing_item_reports;
begin
  if p_request_id is null then
    raise exception 'RPM_REQUEST_ID_REQUIRED' using errcode='22023'; end if;
  select r.restaurant_id, d.status into v_restaurant, v_status
    from public.routes r
    join public.route_deliveries rd on rd.route_id = r.id and rd.delivery_id = p_delivery_id
    join public.deliveries d on d.id = rd.delivery_id
    where r.id = p_route_id and r.courier_id = v_courier and r.status in ('ON_ROUTE', 'RETURNING');
  if not found then
    raise exception 'RPM_ROUTE_NOT_FOUND' using errcode='P0002'; end if;
  if v_status not in ('NEXT', 'DELIVERED') then
    raise exception 'RPM_DELIVERY_STATE' using errcode='55000'; end if;
  if v_items is null then
    raise exception 'RPM_MISSING_ITEMS_FIELDS' using errcode='22023', detail='items'; end if;

  select * into v_report from public.missing_item_reports where delivery_id = p_delivery_id for update;
  if found then
    if v_report.client_request_id = p_request_id then
      return jsonb_build_object('reportId', v_report.id, 'deliveryId', p_delivery_id, 'items', v_report.items);
    end if;
    if v_report.resolution is not null then
      raise exception 'RPM_ISSUE_CLOSED' using errcode='55000', detail=v_report.resolution; end if;
    update public.missing_item_reports set items = v_items, client_request_id = p_request_id,
        reported_at = clock_timestamp(), route_id = p_route_id, courier_id = v_courier
      where id = v_report.id returning * into v_report;
  else
    insert into public.missing_item_reports (restaurant_id, delivery_id, route_id, courier_id, client_request_id, items)
      values (v_restaurant, p_delivery_id, p_route_id, v_courier, p_request_id, v_items)
      returning * into v_report;
  end if;
  perform private.live_signal('store:' || v_restaurant);
  return jsonb_build_object('reportId', v_report.id, 'deliveryId', p_delivery_id, 'items', v_report.items);
end; $$;

-- =========================================================
-- Store: resolve
-- =========================================================
-- Repeating the same resolution answers what was done (SEND never creates a second order); another
-- resolution after the first is RPM_ISSUE_CLOSED.
create function public.resolve_missing_items(p_restaurant_id uuid, p_report_id uuid, p_resolution text,
  p_refund_cents integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_report public.missing_item_reports;
  v_order public.orders;
  v_created jsonb;
  v_replacement uuid;
  v_list text;
begin
  perform private.require_restaurant_member(p_restaurant_id);
  select * into v_report from public.missing_item_reports
    where id = p_report_id and restaurant_id = p_restaurant_id for update;
  if not found then
    raise exception 'RPM_ISSUE_NOT_FOUND' using errcode='P0002'; end if;
  if v_report.resolution is not null then
    if v_report.resolution = p_resolution then
      return jsonb_build_object('reportId', v_report.id, 'resolution', v_report.resolution,
        'replacementDeliveryId', v_report.replacement_delivery_id);
    end if;
    raise exception 'RPM_ISSUE_CLOSED' using errcode='55000', detail=v_report.resolution;
  end if;
  if p_resolution is null or p_resolution not in ('SEND', 'REFUND', 'DONE') then
    raise exception 'RPM_MISSING_ITEMS_FIELDS' using errcode='22023', detail='resolution'; end if;
  if p_resolution = 'REFUND' and (p_refund_cents is null or p_refund_cents not between 1 and 10000000) then
    raise exception 'RPM_MISSING_ITEMS_FIELDS' using errcode='22023', detail='refund'; end if;

  if p_resolution = 'SEND' then
    select o.* into v_order from public.deliveries d join public.orders o on o.id = d.order_id
      where d.id = v_report.delivery_id;
    select string_agg((item->>'quantity') || 'x ' || (item->>'name'), ', ') into v_list
      from jsonb_array_elements(v_report.items) item;
    -- Same customer and address (with its pin), only what was missing, already paid: nothing to collect.
    -- The request id comes from the report, so this order is created once.
    v_created := private.create_order_core(
      p_restaurant_id, md5('missing-items|' || v_report.id::text)::uuid,
      v_order.customer_name, v_order.customer_phone, v_order.delivery_address, v_order.complement,
      v_order.neighborhood,
      left(btrim(coalesce(v_order.reference, '') || ' faltou'), 200),
      left('Faltou do pedido' || coalesce(' #' || v_order.reference, '') || ': ' || v_list || '. Não cobrar.', 500),
      v_order.latitude, v_order.longitude, v_order.address_provider, v_order.address_provider_id,
      null, null, 'PAID', null, null, v_order.customer_contact);
    v_replacement := (v_created->>'deliveryId')::uuid;
    update public.orders set items = v_report.items where id = (v_created->>'orderId')::uuid;
  end if;

  update public.missing_item_reports set resolution = p_resolution,
      refund_cents = case when p_resolution = 'REFUND' then p_refund_cents end,
      replacement_delivery_id = v_replacement, resolved_at = clock_timestamp(), resolved_by = auth.uid()
    where id = v_report.id;
  perform private.live_signal('store:' || p_restaurant_id);
  return jsonb_build_object('reportId', v_report.id, 'resolution', p_resolution, 'replacementDeliveryId', v_replacement);
end; $$;

-- =========================================================
-- Board: the open reports and the ones of the last 24 hours
-- =========================================================
alter function public.get_operations_board(uuid) set schema private;
alter function private.get_operations_board(uuid) rename to operations_board_customer_chats;

create function public.get_operations_board(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_board jsonb := private.operations_board_customer_chats(p_restaurant_id);
begin
  -- Membership was checked by the core.
  return v_board || jsonb_build_object('missingItems', (
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'deliveryId', m.delivery_id, 'routeId', m.route_id,
        'reference', o.reference, 'customer', o.customer_name,
        'courierName', coalesce(nullif(split_part(btrim(p.name), ' ', 1), ''), 'Entregador'),
        'items', m.items, 'reportedAt', m.reported_at,
        'paymentMethod', o.payment_method, 'amountDueCents', o.amount_due_cents, 'source', o.source,
        'resolution', m.resolution, 'refundCents', m.refund_cents, 'resolvedAt', m.resolved_at,
        'replacementDeliveryId', m.replacement_delivery_id, 'replacementReference', ro.reference)
        order by m.reported_at desc, m.id), '[]'::jsonb)
    from public.missing_item_reports m
    join public.deliveries d on d.id = m.delivery_id
    join public.orders o on o.id = d.order_id
    left join public.couriers c on c.id = m.courier_id
    left join public.profiles p on p.id = c.user_id
    left join public.deliveries rd on rd.id = m.replacement_delivery_id
    left join public.orders ro on ro.id = rd.order_id
    where m.restaurant_id = p_restaurant_id
      and (m.resolution is null or m.reported_at > clock_timestamp() - interval '24 hours')));
end; $$;

-- =========================================================
-- PRIVILEGES
-- =========================================================
revoke all on function public.report_missing_items(uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.report_missing_items(uuid, uuid, uuid, jsonb) to authenticated;
revoke all on function public.resolve_missing_items(uuid, uuid, text, integer) from public, anon;
grant execute on function public.resolve_missing_items(uuid, uuid, text, integer) to authenticated;
revoke all on function private.operations_board_customer_chats(uuid) from public, anon, authenticated;
revoke all on function public.get_operations_board(uuid) from public, anon;
grant execute on function public.get_operations_board(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
