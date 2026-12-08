-- Contracts for Open Delivery Logístico (migration 20261226120000), on the integrations base's
-- fixture (integrations-contracts.sql): store K (140), its Saipos link core.sp, the Saipos order
-- od-order-2 that left on route_k with courier 242 (user 142).
set role service_role;
select set_config('core.od6',public.integration_import_order(core_test.s('sp'),jsonb_build_object(
 'p_external_id','od-order-6','p_customer_name','Cliente OD','p_customer_contact','Pelo Saipos',
 'p_delivery_address','Rua OD 6','p_reference','4321','p_latitude',-23.0151,'p_longitude',-46.8392))::text,false);
select set_config('core.od6_info',public.open_delivery_order(core_test.s('sp'),'od-order-6')::text,false);
select core_test.check('a waiting Saipos order: its number, store, merchant, not dispatched, no courier',
 (select o->>'deliveryId'=current_setting('core.od6')::jsonb->>'deliveryId'
   and o->>'orderId'=current_setting('core.od6')::jsonb->>'orderId'
   and o->>'externalOrderId'='od-order-6' and o->>'displayId'='4321' and o->>'customerName'='Cliente OD'
   and o->>'storeName'='Synthetic K' and o->>'merchantId'='saipos-merchant-140' and o->>'status'='WAITING'
   and (o->>'dispatched')::boolean=false and o->'courier'='null'::jsonb
   from (select current_setting('core.od6_info')::jsonb o) x));
select core_test.check('found by its delivery too',
 public.open_delivery_order(core_test.s('sp'),null,(current_setting('core.od6')::jsonb->>'deliveryId')::uuid)
   =current_setting('core.od6_info')::jsonb);
select core_test.check('an order that left: dispatched, with the courier of the route',
 (select (o->>'dispatched')::boolean and o->'courier'->>'id'=core_test.id(242)::text
   and o->'courier'->>'name'='Synthetic 142'
   from (select public.open_delivery_order(core_test.s('sp'),'od-order-2') o) x));
select core_test.check('only orders of that link, of Saipos or Suitable, asked by id',
 public.open_delivery_order(core_test.s('sp'),'cw-order-1') is null
 and public.open_delivery_order(core_test.s('cw'),'cw-order-1') is null
 and public.open_delivery_order(core_test.s('sp')) is null);
reset role;
select core_test.check('nobody but the functions reads it',
 core_test.try_as(140,format($s$select public.open_delivery_order(%L,'od-order-6')$s$,core_test.s('sp')))='42501');
