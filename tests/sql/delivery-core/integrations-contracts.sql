-- Contracts for the integrations base (migration 20261225120000).
-- Store K (140) with a pin: owner 140, operator 141, courier 142 (couriers.id 242). Store L (145): owner 145.
-- Outsider: 8.
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(140,145) n;
update public.profiles set phone='+5511912340142' where id=core_test.id(142);
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(140),'Synthetic K','Rua Loja 14, Itatiba',-23.0058,-46.8389),
 (core_test.id(145),'Synthetic L','Rua Loja 15, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(140),core_test.id(140),'OWNER',true),
 (core_test.id(140),core_test.id(141),'OPERATOR',true),
 (core_test.id(145),core_test.id(145),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(242),core_test.id(142),'Moto K','KKK1K11','Azul');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(342),core_test.id(140),core_test.id(242),'ACTIVE');

-- ---------------------------------------------------------
-- Connect (service_role: the Edge Function, for an owner or manager)
-- ---------------------------------------------------------
set role service_role;
select core_test.raises('an operator cannot connect the store',
 $s$select public.integration_connect(core_test.id(141),core_test.id(140),'CARDAPIO_WEB','cw-140')$s$,'RPM_MANAGER_REQUIRED');
select core_test.raises('nor the owner of another store',
 $s$select public.integration_connect(core_test.id(145),core_test.id(140),'CARDAPIO_WEB','cw-140')$s$,'RPM_MANAGER_REQUIRED');
select core_test.raises('iFood is not linked here (its link stays the platform''s)',
 $s$select public.integration_connect(core_test.id(140),core_test.id(140),'IFOOD','m-1')$s$,'RPM_INTEGRATION_FIELDS');
select core_test.raises('an active link needs the account',
 $s$select public.integration_connect(core_test.id(140),core_test.id(140),'CARDAPIO_WEB',null)$s$,'RPM_INTEGRATION_FIELDS');
select set_config('core.cw',public.integration_connect(core_test.id(140),core_test.id(140),'CARDAPIO_WEB','cw-140',
 'Pizzaria K',null,'{"accessToken":"synthetic-token"}'::jsonb)::text,false);
select set_config('core.sp',public.integration_connect(core_test.id(140),core_test.id(140),'SAIPOS','saipos-merchant-140',
 null,'{"statusSync":true}'::jsonb,'{"clientSecret":"synthetic"}'::jsonb,'client-140-abcdef')::text,false);
select core_test.raises('an account linked to store K cannot be linked to store L',
 $s$select public.integration_connect(core_test.id(145),core_test.id(145),'CARDAPIO_WEB','cw-140')$s$,'RPM_INTEGRATION_TAKEN');
select core_test.check('connecting again answers the same link',
 public.integration_connect(core_test.id(140),core_test.id(140),'CARDAPIO_WEB','cw-140')=core_test.s('cw'));
select core_test.check('the link is found by the account or by the client id, with the owner to act as',
 public.integration_find('CARDAPIO_WEB','cw-140')->>'integrationId'=core_test.s('cw')::text
 and public.integration_find('CARDAPIO_WEB','cw-140')->>'actorId'=core_test.id(140)::text
 and public.integration_find('SAIPOS',null,'client-140-abcdef')->>'restaurantId'=core_test.id(140)::text
 and public.integration_find('SAIPOS','cw-140') is null);
select core_test.check('the secret is kept when a reconnect sends none',
 public.integration_get_secret(core_test.s('cw'))->>'accessToken'='synthetic-token');
select core_test.check('a refreshed token is saved',
 public.integration_set_secret(core_test.s('cw'),'{"accessToken":"fresh"}'::jsonb));
select core_test.check('and read back',
 public.integration_get_secret(core_test.s('cw'))->>'accessToken'='fresh');
reset role;
select core_test.check('one link per store and system; a reconnect keeps the name it had',
 (select count(*)=1 from public.store_integrations where restaurant_id=core_test.id(140) and provider='CARDAPIO_WEB')
 and (select external_account_name='Pizzaria K' from public.store_integrations where id=core_test.s('cw')));

select core_test.check('nobody but the functions reads the links and their secrets directly',
 core_test.try_as(140,$s$select count(*) from public.store_integrations$s$)='42501'
 and core_test.try_as(140,$s$select count(*) from private.store_integration_secrets$s$)='42501'
 and core_test.try_as(140,$s$select public.integration_get_secret(core_test.s('cw'))$s$)='42501'
 and core_test.try_as(140,format($s$select public.integration_import_order(%L,'{}'::jsonb)$s$,core_test.s('cw')))='42501');

-- ---------------------------------------------------------
-- Orders in, events logged
-- ---------------------------------------------------------
set role service_role;
select core_test.check('a new webhook event: nothing before (null)',
 public.integration_log_event('CARDAPIO_WEB','IN','ORDER_CREATED','RECEIVED',core_test.s('cw'),'evt-1','cw-order-1') is null);
select set_config('core.k1',public.integration_import_order(core_test.s('cw'),jsonb_build_object(
 'p_external_id','cw-order-1','p_customer_name','Cliente CW','p_customer_phone','11955551401',
 'p_delivery_address','Rua CW 1','p_latitude',-23.0148,'p_longitude',-46.8389,'p_source_app','iFood',
 'p_items',jsonb_build_array(jsonb_build_object('quantity',2,'name','Pizza')),'p_source','PANEL'))::text,false);
select public.integration_log_event('CARDAPIO_WEB','IN','ORDER_CREATED','PROCESSED',core_test.s('cw'),'evt-1',
 'cw-order-1',(current_setting('core.k1')::jsonb->>'orderId')::uuid);
select core_test.check('the same event again is a duplicate (PROCESSED before)',
 public.integration_log_event('CARDAPIO_WEB','IN','ORDER_CREATED','RECEIVED',core_test.s('cw'),'evt-1')='PROCESSED');
select set_config('core.k2',public.integration_import_order(core_test.s('sp'),jsonb_build_object(
 'p_external_id','od-order-2','p_customer_name','Cliente Saipos','p_customer_phone','11955551402',
 'p_delivery_address','Rua Saipos 2','p_latitude',-23.0150,'p_longitude',-46.8391))::text,false);
reset role;
select core_test.check('and stays PROCESSED, once',
 (select count(*)=1 and bool_and(status='PROCESSED') from private.integration_events where external_event_id='evt-1'));

select core_test.check('the order came in as the owner, from the system and the link (p_source is ignored)',
 (current_setting('core.k1')::jsonb->>'created')::boolean
 and exists (select 1 from public.orders o where o.id=(current_setting('core.k1')::jsonb->>'orderId')::uuid
   and o.source='CARDAPIO_WEB' and o.source_app='iFood' and o.external_id='cw-order-1'
   and o.integration_id=core_test.s('cw') and o.created_by=core_test.id(140) and jsonb_array_length(o.items)=1)
 and exists (select 1 from public.orders o where o.id=(current_setting('core.k2')::jsonb->>'orderId')::uuid
   and o.source='OPEN_DELIVERY' and o.source_app='Saipos' and o.integration_id=core_test.s('sp')));

set role service_role;
select core_test.check('the same order again answers the one already there',
 (public.integration_import_order(core_test.s('cw'),jsonb_build_object('p_external_id','cw-order-1',
   'p_customer_name','Outro','p_customer_phone','11955551401','p_delivery_address','Rua X','p_source_app','iFood'))->>'created')::boolean = false);
reset role;

select core_test.check('the board knows both origins',
 (select count(*)=2 from jsonb_array_elements(core_test.as_actor(140,
   $s$select public.get_operations_board(core_test.id(140))$s$)->'orderSources') s
   where s->>'source' in ('CARDAPIO_WEB','OPEN_DELIVERY')));

-- ---------------------------------------------------------
-- Integrações page (authenticated)
-- ---------------------------------------------------------
select core_test.check('the store sees its links, events and who may change them; no secret',
 (select (p->>'canManage')::boolean and jsonb_array_length(p->'integrations')=2
   and exists (select 1 from jsonb_array_elements(p->'integrations') i where i->>'provider'='CARDAPIO_WEB'
     and i->>'status'='ACTIVE' and i->>'externalAccountName'='Pizzaria K' and (i->>'received24h')::int=1)
   and p::text not like '%fresh%' and p::text not like '%synthetic%' and p->'ifood'='null'::jsonb
   from (select core_test.as_actor(140,$s$select public.get_store_integrations(core_test.id(140))$s$) p) x));
select core_test.check('an operator sees it too, but may not change it',
 not (core_test.as_actor(141,$s$select public.get_store_integrations(core_test.id(140))$s$)->>'canManage')::boolean
 and core_test.try_as(141,$s$select public.set_store_integration_paused(core_test.id(140),'SAIPOS',true)$s$)='42501'
 and core_test.try_as(141,$s$select public.disconnect_store_integration(core_test.id(140),'SAIPOS')$s$)='42501');
select core_test.check('another store and outsiders see nothing',
 core_test.try_as(145,$s$select public.get_store_integrations(core_test.id(140))$s$)='42501'
 and core_test.try_as(8,$s$select public.get_store_integrations(core_test.id(140))$s$)='42501');

-- ---------------------------------------------------------
-- Progress back: queued by the route
-- ---------------------------------------------------------
select set_config('core.kp',core_test.as_actor(140,$s$select public.create_order(p_restaurant_id=>core_test.id(140),
 p_request_id=>core_test.id(9980),p_customer_name=>'Cliente Painel K',p_customer_phone=>'11955551403',
 p_delivery_address=>'Rua Painel K',p_latitude=>-23.0152,p_longitude=>-46.8393,p_address_provider=>'mapbox',
 p_address_provider_id=>'addr_k_p')$s$)->>'deliveryId',false);
select set_config('core.kd1',current_setting('core.k1')::jsonb->>'deliveryId',false);
select set_config('core.kd2',current_setting('core.k2')::jsonb->>'deliveryId',false);
select set_config('core.shift_k',core_test.as_actor(142,$s$select public.request_shift(core_test.id(140))$s$)->>'shiftId',false);
select core_test.as_actor(140,format($s$select to_jsonb(public.review_shift(core_test.id(140),%L,true))$s$,core_test.s('shift_k')));
select set_config('core.route_k',core_test.as_actor(140,format(
 $s$select public.create_route(core_test.id(140),core_test.id(9981),%L,array[%L,%L,%L]::uuid[])$s$,
 core_test.s('shift_k'),core_test.s('kd1'),core_test.s('kd2'),core_test.s('kp')))->>'routeId',false);
select core_test.as_actor(140,format($s$select public.release_route_pickup(core_test.id(140),%L,1)$s$,core_test.s('route_k')));
select core_test.check('nothing is queued before the route leaves',
 not exists (select 1 from private.integration_order_actions where restaurant_id=core_test.id(140)));

-- Saipos does not want progress back for now: nothing queued for it.
update public.store_integrations set settings='{"statusSync":false}' where id=core_test.s('sp');
select core_test.as_actor(142,format($s$select public.start_route(%L,1)$s$,core_test.s('route_k')));
select core_test.check('the route left: courier and departure for the Cardápio Web order only',
 (select array_agg(action order by step)=array['COURIER_ASSIGNED','DISPATCHED']
   from private.integration_order_actions where restaurant_id=core_test.id(140))
 and not exists (select 1 from private.integration_order_actions where delivery_id in (core_test.s('kd2'),core_test.s('kp'))));
select core_test.check('iFood''s queue is untouched',
 not exists (select 1 from private.ifood_order_actions where restaurant_id=core_test.id(140)));

set role service_role;
select core_test.check('the courier''s app asks which systems wait for this route',
 public.integration_route_providers(core_test.id(142),core_test.s('route_k'))=array['CARDAPIO_WEB']);
select core_test.raises('another user cannot ask',
 $s$select public.integration_route_providers(core_test.id(145),core_test.s('route_k'))$s$,'RPM_ROUTE_NOT_FOUND');
select set_config('core.kc1',public.claim_integration_actions('CARDAPIO_WEB',core_test.id(142),null,core_test.s('route_k'))::text,false);
select core_test.check('first the courier, with name, mobile and id; the departure waits its turn',
 jsonb_array_length(current_setting('core.kc1')::jsonb)=1
 and current_setting('core.kc1')::jsonb->0->>'action'='COURIER_ASSIGNED'
 and current_setting('core.kc1')::jsonb->0->>'externalOrderId'='cw-order-1'
 and current_setting('core.kc1')::jsonb->0->'courier'->>'name'='Synthetic 142'
 and current_setting('core.kc1')::jsonb->0->'courier'->>'phone'='+5511912340142'
 and current_setting('core.kc1')::jsonb->0->'courier'->>'id'=core_test.id(242)::text);
select core_test.check('a second call meanwhile gets nothing',
 public.claim_integration_actions('CARDAPIO_WEB',core_test.id(140),core_test.id(140))='[]'::jsonb);
select core_test.check('another system''s call gets nothing of Cardápio Web''s',
 public.claim_integration_actions('SAIPOS',core_test.id(140),core_test.id(140))='[]'::jsonb);
select core_test.raises('another store''s owner cannot claim store K''s',
 $s$select public.claim_integration_actions('CARDAPIO_WEB',core_test.id(145),core_test.id(140))$s$,'RPM_STORE_NOT_FOUND');
select core_test.check('a step given up does not hold the next one',
 public.complete_integration_action((current_setting('core.kc1')::jsonb->0->>'actionId')::uuid,'FAILED','DRIVER_NOT_MAPPED')='FAILED');
select set_config('core.kc2',public.claim_integration_actions('CARDAPIO_WEB',core_test.id(140),core_test.id(140))->0->>'actionId',false);
reset role;
select core_test.check('the next one is the departure',
 (select action='DISPATCHED' from private.integration_order_actions where id=core_test.s('kc2')));
set role service_role;
select core_test.check('a retry goes back to the queue; a finished one is not finished again',
 public.complete_integration_action(core_test.s('kc2'),'RETRY','HTTP 429')='PENDING'
 and (public.claim_integration_actions('CARDAPIO_WEB',core_test.id(140),core_test.id(140))->0->>'actionId')::uuid=core_test.s('kc2')
 and public.complete_integration_action(core_test.s('kc2'),'SENT')='SENT'
 and public.complete_integration_action(core_test.s('kc2'),'FAILED') is null);
reset role;

select core_test.as_actor(142,format($s$select public.mark_arrived_at_customer(%L,%L)$s$,
 core_test.s('route_k'),core_test.s('kd1')));
select core_test.as_actor(142,format($s$select public.complete_delivery(core_test.id(9982),%L,%L,-23.0148,-46.8389,8)$s$,
 core_test.s('route_k'),core_test.s('kd1')));
select core_test.check('at the door, then delivered, each once',
 (select array_agg(action order by step) from private.integration_order_actions
   where delivery_id=core_test.s('kd1') and status='PENDING')=array['ARRIVED','DELIVERED']);
set role service_role;
select core_test.check('the store''s panel claims them in order',
 public.claim_integration_actions('CARDAPIO_WEB',core_test.id(141),core_test.id(140))->0->>'action'='ARRIVED');
reset role;

-- ---------------------------------------------------------
-- Cancelled by the system
-- ---------------------------------------------------------
set role service_role;
select set_config('core.k3',public.integration_import_order(core_test.s('cw'),jsonb_build_object(
 'p_external_id','cw-order-3','p_customer_name','Cliente CW 3','p_customer_phone','11955551404',
 'p_delivery_address','Rua CW 3'))::text,false);
select core_test.check('a waiting order is cancelled',
 public.integration_cancel_order(core_test.s('cw'),'cw-order-3')='CANCELLED');
select core_test.check('cancelled again: the same answer',
 public.integration_cancel_order(core_test.s('cw'),'cw-order-3')='CANCELLED');
select core_test.check('an order already on a route stays, and the store is told',
 public.integration_cancel_order(core_test.s('sp'),'od-order-2')='ON_ROUTE');
select core_test.check('an order the link never brought is not found',
 public.integration_cancel_order(core_test.s('cw'),'od-order-2')='NOT_FOUND');
reset role;
select core_test.check('nothing goes back to the system that cancelled it',
 (select status='CANCELLED' from public.deliveries where id=(current_setting('core.k3')::jsonb->>'deliveryId')::uuid)
 and not exists (select 1 from private.integration_order_actions
   where delivery_id=(current_setting('core.k3')::jsonb->>'deliveryId')::uuid));
select core_test.check('the Integrações page shows what needs attention',
 exists (select 1 from jsonb_array_elements(core_test.as_actor(140,
   $s$select public.get_store_integrations(core_test.id(140))$s$)->'attention') a
   where a->>'provider'='SAIPOS' and a->>'externalOrderId'='od-order-2' and a->>'eventType'='ORDER_CANCELLED_ON_ROUTE'));

-- Cancelled in RpmDelivery by the store: told to the system.
set role service_role;
select set_config('core.k4',public.integration_import_order(core_test.s('cw'),jsonb_build_object(
 'p_external_id','cw-order-4','p_customer_name','Cliente CW 4','p_customer_phone','11955551405',
 'p_delivery_address','Rua CW 4'))::text,false);
reset role;
select core_test.as_actor(141,format($s$select to_jsonb(public.cancel_order(core_test.id(140),%L))$s$,
 current_setting('core.k4')::jsonb->>'orderId'));
select core_test.check('the store cancelled it: CANCELLED is queued for the system',
 exists (select 1 from private.integration_order_actions
   where delivery_id=(current_setting('core.k4')::jsonb->>'deliveryId')::uuid and action='CANCELLED' and route_id is null));

-- ---------------------------------------------------------
-- Pause and disconnect
-- ---------------------------------------------------------
select core_test.check('the owner pauses: orders stop coming in',
 core_test.as_actor(140,$s$select to_jsonb(public.set_store_integration_paused(core_test.id(140),'CARDAPIO_WEB',true))$s$)='"PAUSED"'::jsonb);
set role service_role;
select core_test.raises('a paused link brings nothing',
 $s$select public.integration_import_order(core_test.s('cw'),'{"p_external_id":"cw-order-5"}'::jsonb)$s$,'RPM_INTEGRATION_OFF');
select core_test.check('paused: its progress waits',
 public.claim_integration_actions('CARDAPIO_WEB',core_test.id(140),core_test.id(140))='[]'::jsonb);
reset role;
select core_test.check('the owner disconnects',
 core_test.as_actor(140,$s$select to_jsonb(public.disconnect_store_integration(core_test.id(140),'CARDAPIO_WEB'))$s$)='"DISCONNECTED"'::jsonb);
select core_test.check('its secret is gone and its progress given up',
 not exists (select 1 from private.store_integration_secrets where integration_id=core_test.s('cw'))
 and not exists (select 1 from private.integration_order_actions where integration_id=core_test.s('cw') and status in ('PENDING','SENDING')));
set role service_role;
select core_test.check('a disconnected link is not found, and the account can link to store L',
 public.integration_find('CARDAPIO_WEB','cw-140') is null and public.integration_get_secret(core_test.s('cw')) is null
 and public.integration_connect(core_test.id(145),core_test.id(145),'CARDAPIO_WEB','cw-140') is not null);
reset role;
select core_test.check('orders it brought stay',
 exists (select 1 from public.orders where id=(current_setting('core.k1')::jsonb->>'orderId')::uuid
   and integration_id=core_test.s('cw')));
