-- Contracts for the iFood delivery code (migration 20261212120000).
-- A fresh store J (112) with a pin, owner 72, courier 73 (couriers.id 272), second courier 74
-- (couriers.id 273, same store, no route). Outsider: owner B (4).
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(72,74) n;
update public.profiles set phone='+5511912340073' where id=core_test.id(73);
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(112),'Synthetic J','Rua Loja 12, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(112),core_test.id(72),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(272),core_test.id(73),'Moto J','JJJ1J11','Azul'),
 (core_test.id(273),core_test.id(74),'Moto K','KKK1K11','Preta');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(372),core_test.id(112),core_test.id(272),'ACTIVE'),
 (core_test.id(373),core_test.id(112),core_test.id(273),'ACTIVE');

-- Two iFood orders (C needs the code, D does not) and one typed in the panel (Q), on one route.
select set_config('core.jc',core_test.as_actor(72,$s$select public.import_order(p_restaurant_id=>core_test.id(112),
 p_source=>'IFOOD',p_external_id=>'ifood-c',p_customer_name=>'Cliente iFood C',p_customer_phone=>null,
 p_delivery_address=>'Rua iFood 3',p_source_app=>'iFood',p_latitude=>-23.0148,p_longitude=>-46.8389,
 p_customer_contact=>'0800 123 4567')$s$)->>'deliveryId',false);
select set_config('core.jd',core_test.as_actor(72,$s$select public.import_order(p_restaurant_id=>core_test.id(112),
 p_source=>'IFOOD',p_external_id=>'ifood-d',p_customer_name=>'Cliente iFood D',p_customer_phone=>null,
 p_delivery_address=>'Rua iFood 4',p_source_app=>'iFood',p_latitude=>-23.0150,p_longitude=>-46.8391,
 p_customer_contact=>'0800 123 4567')$s$)->>'deliveryId',false);
select set_config('core.jq',core_test.as_actor(72,$s$select public.create_order(p_restaurant_id=>core_test.id(112),
 p_request_id=>core_test.id(9940),p_customer_name=>'Cliente Painel J',p_customer_phone=>'11955551940',
 p_delivery_address=>'Rua Painel 5',p_latitude=>-23.0152,p_longitude=>-46.8393,p_address_provider=>'mapbox',
 p_address_provider_id=>'addr_ifood_q')$s$)->>'deliveryId',false);

select set_config('core.shift_j',core_test.as_actor(73,$s$select public.request_shift(core_test.id(112))$s$)->>'shiftId',false);
select core_test.as_actor(72,format($s$select to_jsonb(public.review_shift(core_test.id(112),%L,true))$s$,core_test.s('shift_j')));
select set_config('core.route_j',core_test.as_actor(72,format(
 $s$select public.create_route(core_test.id(112),core_test.id(9941),%L,array[%L,%L,%L]::uuid[])$s$,
 core_test.s('shift_j'),core_test.s('jc'),core_test.s('jd'),core_test.s('jq')))->>'routeId',false);
select core_test.as_actor(72,format($s$select public.release_route_pickup(core_test.id(112),%L,1)$s$,core_test.s('route_j')));

-- ---------------------------------------------------------
-- iFood asks for the code (ifood-sync, as a member of the store)
-- ---------------------------------------------------------
set role service_role;
select core_test.check('DDCR for C is recorded once; an unknown or panel order is ignored',
 public.mark_ifood_code_requested(core_test.id(72),core_test.id(112),array['ifood-c','nao-existe'])=1
 and public.mark_ifood_code_requested(core_test.id(72),core_test.id(112),array['ifood-c'])=0);
select core_test.raises('another store''s owner cannot mark store J''s orders',
 $s$select public.mark_ifood_code_requested(core_test.id(4),core_test.id(112),array['ifood-d'])$s$,'RPM_STORE_NOT_FOUND');
select core_test.raises('nor the courier',
 $s$select public.mark_ifood_code_requested(core_test.id(73),core_test.id(112),array['ifood-d'])$s$,'RPM_STORE_NOT_FOUND');
reset role;
select core_test.check('only C asks for the code',
 (select count(*)=1 from private.ifood_delivery_codes where restaurant_id=core_test.id(112))
 and exists (select 1 from private.ifood_delivery_codes where delivery_id=core_test.s('jc')::uuid));

-- ---------------------------------------------------------
-- The courier's app sees it, and still never the customer's phone or contact
-- ---------------------------------------------------------
select core_test.check('the stop says codeRequired only for C',
 (select bool_and((s->>'codeRequired')::boolean = ((s->>'deliveryId')::uuid = core_test.s('jc')))
   from jsonb_array_elements(core_test.as_actor(73,'select public.get_courier_route()')->'stops') s));
select core_test.check('the route still carries no customer phone nor the app''s contact',
 core_test.as_actor(73,'select public.get_courier_route()')::text not like '%0800%'
 and core_test.as_actor(73,'select public.get_courier_route()')::text not like '%11955551940%');

-- ---------------------------------------------------------
-- The courier types the code (ifood-delivery-code, as the courier)
-- ---------------------------------------------------------
set role service_role;
select core_test.raises('before the route leaves there is nothing to verify',
 format($s$select public.begin_ifood_delivery_code(core_test.id(73),%L)$s$,core_test.s('jc')),'RPM_ROUTE_NOT_FOUND');
reset role;
select core_test.as_actor(73,format($s$select public.start_route(%L,1)$s$,core_test.s('route_j')));

set role service_role;
select set_config('core.jb1',public.begin_ifood_delivery_code(core_test.id(73),core_test.s('jc')::uuid)::text,false);
select core_test.check('at C: iFood''s order id, the route, and the steps 1-4 still waiting for ifood-sync',
 current_setting('core.jb1')::jsonb->>'orderId'='ifood-c'
 and (current_setting('core.jb1')::jsonb->>'routeId')::uuid=core_test.s('route_j')
 and (current_setting('core.jb1')::jsonb->>'verified')::boolean=false
 and (current_setting('core.jb1')::jsonb->>'arrivedSent')::boolean=false
 and (current_setting('core.jb1')::jsonb->>'stepsPending')::boolean=true);
select core_test.raises('another courier cannot type C''s code',
 format($s$select public.begin_ifood_delivery_code(core_test.id(74),%L)$s$,core_test.s('jc')),'RPM_ROUTE_NOT_FOUND');
select core_test.raises('the store owner is not a courier',
 format($s$select public.begin_ifood_delivery_code(core_test.id(72),%L)$s$,core_test.s('jc')),'RPM_COURIER_REQUIRED');
select core_test.raises('D did not ask for a code',
 format($s$select public.begin_ifood_delivery_code(core_test.id(73),%L)$s$,core_test.s('jd')),'RPM_IFOOD_CODE_NOT_REQUESTED');
reset role;

-- ifood-sync sends steps 1-4.
update private.ifood_order_actions set status='SENT', sent_at=clock_timestamp()
 where restaurant_id=core_test.id(112) and step<5;
set role service_role;
select core_test.check('with steps 1-4 sent, C is ready',
 (public.begin_ifood_delivery_code(core_test.id(73),core_test.s('jc')::uuid)->>'stepsPending')::boolean=false);
select core_test.check('arrivedAtDestination sent at the door is recorded as step 5',
 public.finish_ifood_delivery_code(core_test.s('jc')::uuid,core_test.s('route_j')::uuid,'ARRIVED')=0
 and (public.begin_ifood_delivery_code(core_test.id(73),core_test.s('jc')::uuid)->>'arrivedSent')::boolean);
select core_test.check('a wrong code is counted',
 public.finish_ifood_delivery_code(core_test.s('jc')::uuid,core_test.s('route_j')::uuid,'WRONG')=1);
select core_test.raises('an unknown outcome is refused',
 format($s$select public.finish_ifood_delivery_code(%L,%L,'MAYBE')$s$,core_test.s('jc'),core_test.s('route_j')),'RPM_IFOOD_FIELDS');
reset role;
select core_test.check('ifood-sync will not send step 5 again',
 (select status='SENT' and attempts=1 from private.ifood_order_actions
   where delivery_id=core_test.s('jc')::uuid and action='arrivedAtDestination'));

-- Ten wrong codes lock the stop (a 4-digit code must not be guessed).
update private.ifood_delivery_codes set wrong_attempts=10 where delivery_id=core_test.s('jc')::uuid;
set role service_role;
select core_test.raises('after 10 wrong codes no more tries',
 format($s$select public.begin_ifood_delivery_code(core_test.id(73),%L)$s$,core_test.s('jc')),'RPM_IFOOD_CODE_LOCKED');
reset role;
update private.ifood_delivery_codes set wrong_attempts=1 where delivery_id=core_test.s('jc')::uuid;

-- iFood accepted the code; the delivery is completed as the courier.
set role service_role;
select public.finish_ifood_delivery_code(core_test.s('jc')::uuid,core_test.s('route_j')::uuid,'VERIFIED');
reset role;
select core_test.as_actor(73,format($s$select public.complete_delivery(core_test.id(9942),%L,%L,-23.0148,-46.8389,8,true)$s$,
 core_test.s('route_j'),core_test.s('jc')));
select core_test.check('C is delivered, the code accepted, and step 5 was not queued twice',
 (select status='DELIVERED' from public.deliveries where id=core_test.s('jc')::uuid)
 and (select verified_at is not null from private.ifood_delivery_codes where delivery_id=core_test.s('jc')::uuid)
 and (select count(*)=1 from private.ifood_order_actions
   where delivery_id=core_test.s('jc')::uuid and action='arrivedAtDestination'));
set role service_role;
select core_test.check('a retry after a lost answer only completes: verified, no new iFood call needed',
 (public.begin_ifood_delivery_code(core_test.id(73),core_test.s('jc')::uuid)->>'verified')::boolean);
reset role;

-- ---------------------------------------------------------
-- Who may call
-- ---------------------------------------------------------
select core_test.check('only the Edge Functions call the code commands',
 not has_function_privilege('authenticated','public.mark_ifood_code_requested(uuid,uuid,text[])','EXECUTE')
 and not has_function_privilege('anon','public.mark_ifood_code_requested(uuid,uuid,text[])','EXECUTE')
 and not has_function_privilege('authenticated','public.begin_ifood_delivery_code(uuid,uuid)','EXECUTE')
 and not has_function_privilege('authenticated','public.finish_ifood_delivery_code(uuid,uuid,text)','EXECUTE')
 and has_function_privilege('service_role','public.begin_ifood_delivery_code(uuid,uuid)','EXECUTE')
 and has_function_privilege('authenticated','public.get_courier_route()','EXECUTE')
 and not has_function_privilege('anon','public.get_courier_route()','EXECUTE'));
select core_test.check('nobody reads the code table through the API',
 not has_table_privilege('authenticated','private.ifood_delivery_codes','SELECT')
 and not has_table_privilege('anon','private.ifood_delivery_codes','SELECT'));
