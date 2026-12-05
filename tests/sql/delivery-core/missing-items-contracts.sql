-- Contracts for "Faltou item" as an occurrence the store resolves (migration 20261224120100).
-- Continues order-items-contracts.sql: store O (123), owner 93, courier 94 (couriers.id 494), route
-- route_o with oi1 (printed, with items) then oi2. Owner B (4) is an outsider.

-- psql runs each file in its own session: find the orders and the route again.
select set_config('core.oi1',(select d.id::text from public.deliveries d join public.orders o on o.id=d.order_id
 where o.restaurant_id=core_test.id(123) and o.external_id='0148'),false);
select set_config('core.oi2',(select d.id::text from public.deliveries d join public.orders o on o.id=d.order_id
 where o.restaurant_id=core_test.id(123) and o.external_id='0149'),false);
select set_config('core.route_o',(select rd.route_id::text from public.route_deliveries rd
 where rd.delivery_id=current_setting('core.oi1')::uuid),false);

-- The store marks the start: oi1 is NEXT (the courier is at that door).
select core_test.as_actor(93,format('select public.store_start_route(core_test.id(123),%L)',core_test.s('route_o')));

select core_test.check('only the courier of the route reports, about a stop of it, with something readable',
 core_test.raised(93,format($s$select public.report_missing_items(core_test.id(9882),%L,%L,'[{"name":"Guaraná 2L"}]')$s$,
   core_test.s('route_o'),core_test.s('oi1'))) = 'RPM_COURIER_REQUIRED'
 and core_test.raised(94,format($s$select public.report_missing_items(core_test.id(9882),%L,%L,'[{"name":"Guaraná 2L"}]')$s$,
   core_test.id(1),core_test.s('oi1'))) = 'RPM_ROUTE_NOT_FOUND'
 and core_test.raised(94,format($s$select public.report_missing_items(core_test.id(9882),%L,%L,'[{"quantity":1}]')$s$,
   core_test.s('route_o'),core_test.s('oi1'))) = 'RPM_MISSING_ITEMS_FIELDS'
 and core_test.raised(94,format($s$select public.report_missing_items(null,%L,%L,'[{"name":"Guaraná 2L"}]')$s$,
   core_test.s('route_o'),core_test.s('oi1'))) = 'RPM_REQUEST_ID_REQUIRED');
select core_test.check('a stop still ahead (not at its door) cannot report yet',
 core_test.raised(94,format($s$select public.report_missing_items(core_test.id(9882),%L,%L,'[{"name":"Guaraná 2L"}]')$s$,
   core_test.s('route_o'),core_test.s('oi2'))) = 'RPM_DELIVERY_STATE');

select set_config('core.mi1',core_test.as_actor(94,format(
 $s$select public.report_missing_items(core_test.id(9882),%L,%L,'[{"quantity":1,"name":"Guaraná 2L"}]')$s$,
 core_test.s('route_o'),core_test.s('oi1')))->>'reportId',false);
select core_test.check('the report is saved, and the same request again answers the same report',
 (select resolution is null and items='[{"quantity":1,"name":"Guaraná 2L","details":[]}]'
   and courier_id=core_test.id(494) and restaurant_id=core_test.id(123)
   from public.missing_item_reports where id=core_test.s('mi1'))
 and (core_test.as_actor(94,format(
   $s$select public.report_missing_items(core_test.id(9882),%L,%L,'[{"name":"Outra coisa"}]')$s$,
   core_test.s('route_o'),core_test.s('oi1')))->>'reportId')::uuid = core_test.s('mi1')
 and (select count(*)=1 from public.missing_item_reports where delivery_id=core_test.s('oi1')));
-- He looked again and the fries were missing too: a new tap replaces the list of the open report.
select core_test.as_actor(94,format(
 $s$select public.report_missing_items(core_test.id(9883),%L,%L,'[{"quantity":1,"name":"Guaraná 2L"},{"quantity":2,"name":"Batata"}]')$s$,
 core_test.s('route_o'),core_test.s('oi1')));
select core_test.check('reporting again while open replaces the list, still one report',
 (select jsonb_array_length(items)=2 from public.missing_item_reports where id=core_test.s('mi1'))
 and (select count(*)=1 from public.missing_item_reports where delivery_id=core_test.s('oi1')));

select core_test.check('the store sees it on the board, with the order, the courier and how it was paid',
 (select m->'reference'='null'::jsonb and m->>'customer'='Lucas Itens' and m->>'courierName'='Synthetic'
   and jsonb_array_length(m->'items')=2 and m->'resolution'='null'::jsonb and m->>'source'='PRINTER'
   from jsonb_array_elements(core_test.as_actor(93,format('select public.get_operations_board(%L)',core_test.id(123)))->'missingItems') m
   where (m->>'id')::uuid=core_test.s('mi1')));
select core_test.check('the reports are read only through the functions',
 not has_table_privilege('authenticated','public.missing_item_reports','SELECT')
 and not has_table_privilege('anon','public.missing_item_reports','SELECT'));

-- He delivers what he has and goes on: the report stays open for the store.
select core_test.as_actor(94,format('select public.complete_delivery(core_test.id(9884),%L,%L)',
 core_test.s('route_o'),core_test.s('oi1')));
select core_test.check('after the delivery the report is still open',
 (select resolution is null from public.missing_item_reports where id=core_test.s('mi1')));

-- ---------------------------------------------------------
-- The store resolves
-- ---------------------------------------------------------
select core_test.check('only a member of the store resolves, with a known resolution and a refund value',
 core_test.raised(4,format($s$select public.resolve_missing_items(core_test.id(123),%L,'DONE')$s$,core_test.s('mi1')))
   = 'RPM_MEMBER_REQUIRED'
 and core_test.raised(94,format($s$select public.resolve_missing_items(core_test.id(123),%L,'DONE')$s$,core_test.s('mi1')))
   = 'RPM_MEMBER_REQUIRED'
 and core_test.raised(93,format($s$select public.resolve_missing_items(core_test.id(123),%L,'GIVE_UP')$s$,core_test.s('mi1')))
   = 'RPM_MISSING_ITEMS_FIELDS'
 and core_test.raised(93,format($s$select public.resolve_missing_items(core_test.id(123),%L,'REFUND')$s$,core_test.s('mi1')))
   = 'RPM_MISSING_ITEMS_FIELDS'
 and core_test.raised(93,format($s$select public.resolve_missing_items(core_test.id(123),%L,'REFUND',0)$s$,core_test.s('mi1')))
   = 'RPM_MISSING_ITEMS_FIELDS'
 and core_test.raised(93,format($s$select public.resolve_missing_items(core_test.id(123),%L,'DONE')$s$,core_test.id(1)))
   = 'RPM_ISSUE_NOT_FOUND');

select set_config('core.mi1_send',core_test.as_actor(93,format(
 $s$select public.resolve_missing_items(core_test.id(123),%L,'SEND')$s$,core_test.s('mi1')))->>'replacementDeliveryId',false);
select core_test.check('"Enviar o que faltou": a new order, same customer and pin, only the missing items, nothing to collect',
 (select o.customer_name='Lucas Itens' and o.delivery_address='Rua Itens 1' and o.latitude=-23.0148
   and o.reference='faltou' and o.payment_method='PAID' and o.amount_due_cents is null
   and o.items='[{"quantity":1,"name":"Guaraná 2L","details":[]},{"quantity":2,"name":"Batata","details":[]}]'
   and o.notes='Faltou do pedido: 1x Guaraná 2L, 2x Batata. Não cobrar.'
   and o.source='PANEL' and d.status='WAITING'
   from public.deliveries d join public.orders o on o.id=d.order_id where d.id=core_test.s('mi1_send')));
select core_test.check('it waits for dispatch on the board, and the report says which order went',
 exists (select 1 from jsonb_array_elements(core_test.as_actor(93,format('select public.get_operations_board(%L)',
   core_test.id(123)))->'orders') o where (o->>'deliveryId')::uuid=core_test.s('mi1_send') and o->>'deliveryStatus'='WAITING')
 and (select m->>'resolution'='SEND' and m->>'replacementReference'='faltou'
   from jsonb_array_elements(core_test.as_actor(93,format('select public.get_operations_board(%L)',core_test.id(123)))->'missingItems') m
   where (m->>'id')::uuid=core_test.s('mi1')));
select core_test.check('sending again answers the same order; another resolution is refused',
 (core_test.as_actor(93,format($s$select public.resolve_missing_items(core_test.id(123),%L,'SEND')$s$,core_test.s('mi1')))
   ->>'replacementDeliveryId')::uuid = core_test.s('mi1_send')
 and (select count(*)=1 from public.orders where reference='faltou' and restaurant_id=core_test.id(123))
 and core_test.raised(93,format($s$select public.resolve_missing_items(core_test.id(123),%L,'DONE')$s$,core_test.s('mi1')))
   = 'RPM_ISSUE_CLOSED');
select core_test.check('after the store resolved, the courier cannot reopen it',
 core_test.raised(94,format($s$select public.report_missing_items(core_test.id(9885),%L,%L,'[{"name":"Mais um"}]')$s$,
   core_test.s('route_o'),core_test.s('oi1'))) = 'RPM_ISSUE_CLOSED');

-- oi2: the customer did not want to wait. The store records the refund it gives outside the app.
select core_test.as_actor(94,format(
 $s$select public.report_missing_items(core_test.id(9886),%L,%L,'[{"quantity":1,"name":"Suco"}]')$s$,
 core_test.s('route_o'),core_test.s('oi2')));
select set_config('core.mi2',(select id::text from public.missing_item_reports where delivery_id=core_test.s('oi2')),false);
select core_test.as_actor(93,format($s$select public.resolve_missing_items(core_test.id(123),%L,'REFUND',1200)$s$,core_test.s('mi2')));
select core_test.check('"Reembolsar o cliente": the value is recorded and no order is created',
 (select resolution='REFUND' and refund_cents=1200 and replacement_delivery_id is null and resolved_by=core_test.id(93)
   and resolved_at is not null from public.missing_item_reports where id=core_test.s('mi2')));

select core_test.check('signed-in users only',
 not has_function_privilege('anon','public.report_missing_items(uuid,uuid,uuid,jsonb)','EXECUTE')
 and has_function_privilege('authenticated','public.report_missing_items(uuid,uuid,uuid,jsonb)','EXECUTE')
 and not has_function_privilege('anon','public.resolve_missing_items(uuid,uuid,text,integer)','EXECUTE')
 and has_function_privilege('authenticated','public.resolve_missing_items(uuid,uuid,text,integer)','EXECUTE')
 and not has_function_privilege('authenticated','private.operations_board_customer_chats(uuid)','EXECUTE'));
