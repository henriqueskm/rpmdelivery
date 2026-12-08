-- Open Delivery Logístico (Saipos, Suitable): what the Edge Functions open-delivery and
-- open-delivery-outbox read about an order they brought. Forward-only and additive; hosted
-- application requires separate approval.
--
-- Everything else comes from the integrations' common base (20261225120000): the link and its
-- credentials (integration_connect with the client id we issue as inbound_client_id and the client
-- secret as the link's secret), the import (integration_import_order), the store's cancellation
-- (integration_cancel_order), the event log and the outbox. This only adds one read for the service
-- role: an order of a link, with what an Open Delivery event carries (the order number shown to the
-- store, the customer's name, the store's name) and where its delivery stands.
begin;

-- One order brought by this link, by its Open Delivery orderId (orders.external_id) or by its
-- delivery. Null when the link did not bring it. dispatched: it already left with a courier at least
-- once (a cancellation then is CANCELLED for the other side; before that it is a REJECTED request).
create function public.open_delivery_order(p_integration_id uuid, p_external_id text default null,
  p_delivery_id uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
      'orderId', o.id,
      'deliveryId', d.id,
      'externalOrderId', o.external_id,
      'displayId', coalesce(o.reference, left(o.external_id, 8)),
      'customerName', o.customer_name,
      'storeName', r.name,
      'merchantId', si.external_account_id,
      'status', d.status::text,
      'dispatched', exists (select 1 from public.route_deliveries rd join public.routes rt on rt.id = rd.route_id
        where rd.delivery_id = d.id and rt.started_at is not null),
      'courier', (select jsonb_build_object('id', c.id, 'name', p.name)
        from public.route_deliveries rd
        join public.routes rt on rt.id = rd.route_id
        join public.couriers c on c.id = rt.courier_id
        left join public.profiles p on p.id = c.user_id
        where rd.delivery_id = d.id and rt.started_at is not null
        order by rt.started_at desc limit 1),
      'createdAt', o.created_at)
    from public.store_integrations si
    join public.orders o on o.integration_id = si.id and o.restaurant_id = si.restaurant_id
    join public.deliveries d on d.order_id = o.id
    join public.restaurants r on r.id = si.restaurant_id
    where si.id = p_integration_id and si.provider in ('SAIPOS', 'SUITABLE')
      and (p_external_id is null or o.external_id = p_external_id)
      and (p_delivery_id is null or d.id = p_delivery_id)
      and (p_external_id is not null or p_delivery_id is not null)
    limit 1;
$$;

revoke all on function public.open_delivery_order(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.open_delivery_order(uuid, text, uuid) to service_role;

notify pgrst, 'reload schema';
commit;
