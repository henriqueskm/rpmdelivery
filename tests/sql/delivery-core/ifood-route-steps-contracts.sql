-- Contracts for the iFood steps sent from the courier's route (migration 20261213120000).
-- A fresh store J (113) with a pin, owner 75, courier 76 (couriers.id 275). Courier 71 is store I's
-- (ifood-status-contracts.sql); owner B (4) is an outsider.
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(75,76) n;
update public.profiles set phone='+5511912340076' where id=core_test.id(76);
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(113),'Synthetic J','Rua Loja 12, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(113),core_test.id(75),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(275),core_test.id(76),'Moto J','KKK1K11','Preta');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(375),core_test.id(113),core_test.id(275),'ACTIVE');

select set_config('core.ja',core_test.as_actor(75,format($s$select public.import_order(p_restaurant_id=>core_test.id(113),
 p_source=>'IFOOD',p_external_id=>'ifood-j',p_customer_name=>'Cliente iFood J',p_customer_phone=>null,
 p_delivery_address=>'Rua iFood J',p_source_app=>'iFood',p_latitude=>-23.0148,p_longitude=>-46.8389,
 p_customer_contact=>'0800 123 4567')$s$))->>'deliveryId',false);
select set_config('core.shift_j',core_test.as_actor(76,$s$select public.request_shift(core_test.id(113))$s$)->>'shiftId',false);
select core_test.as_actor(75,format($s$select to_jsonb(public.review_shift(core_test.id(113),%L,true))$s$,core_test.s('shift_j')));
select set_config('core.route_j',core_test.as_actor(75,format(
 $s$select public.create_route(core_test.id(113),core_test.id(9950),%L,array[%L]::uuid[])$s$,
 core_test.s('shift_j'),core_test.s('ja')))->>'routeId',false);
select core_test.as_actor(75,format($s$select public.release_route_pickup(core_test.id(113),%L,1)$s$,core_test.s('route_j')));
select core_test.as_actor(76,format($s$select public.start_route(%L,1)$s$,core_test.s('route_j')));

-- ---------------------------------------------------------
-- The courier's app sends them (service_role: dispatch-notifications / ifood-delivery-code)
-- ---------------------------------------------------------
set role service_role;
select set_config('core.jc1',public.claim_ifood_route_actions(core_test.id(76),core_test.s('route_j')::uuid)::text,false);
reset role;
select core_test.check('the courier of the route gets the first step at once, with their name and mobile',
 jsonb_array_length(current_setting('core.jc1')::jsonb)=1
 and current_setting('core.jc1')::jsonb->0->>'action'='assignDriver'
 and current_setting('core.jc1')::jsonb->0->>'orderId'='ifood-j'
 and current_setting('core.jc1')::jsonb->0->'worker'->>'phone'='+5511912340076');

set role service_role;
select core_test.check('the panel, meanwhile, does not get the step the courier reserved',
 public.claim_ifood_actions(core_test.id(75),core_test.id(113))='[]'::jsonb);
select public.complete_ifood_action((current_setting('core.jc1')::jsonb->0->>'actionId')::uuid,'SENT');
select core_test.check('one queue: after the courier''s step, the panel gets the next one',
 public.claim_ifood_actions(core_test.id(75),core_test.id(113))->0->>'action'='goingToOrigin');
select core_test.check('and the courier gets nothing while the panel holds it',
 public.claim_ifood_route_actions(core_test.id(76),core_test.s('route_j')::uuid)='[]'::jsonb);
select core_test.check('a member of the store may send the route''s steps too',
 public.claim_ifood_route_actions(core_test.id(75),core_test.s('route_j')::uuid)='[]'::jsonb);
select core_test.raises('another store''s courier cannot send them',
 $s$select public.claim_ifood_route_actions(core_test.id(71),core_test.s('route_j')::uuid)$s$,'RPM_ROUTE_NOT_FOUND');
select core_test.raises('nor an outsider',
 $s$select public.claim_ifood_route_actions(core_test.id(4),core_test.s('route_j')::uuid)$s$,'RPM_ROUTE_NOT_FOUND');
select core_test.raises('nor a route that does not exist',
 $s$select public.claim_ifood_route_actions(core_test.id(76),gen_random_uuid())$s$,'RPM_ROUTE_NOT_FOUND');
reset role;

-- Store I's courier route (ifood-status-contracts.sql) gives only its own orders, never store J's.
-- Read here, as the test's owner role: each file runs in its own session on PostgreSQL 17.
select set_config('core.route_of_i',(select r.id from public.routes r
 where r.restaurant_id=core_test.id(111) and r.courier_id=core_test.id(271) order by r.created_at limit 1)::text,false);
set role service_role;
select core_test.check('a route only gives its own orders',
 not exists (select 1 from jsonb_array_elements(
   public.claim_ifood_route_actions(core_test.id(71),core_test.s('route_of_i')::uuid)) c where c->>'orderId'='ifood-j'));
reset role;

select core_test.check('only the Edge Functions claim a route''s steps',
 not has_function_privilege('authenticated','public.claim_ifood_route_actions(uuid,uuid)','EXECUTE')
 and not has_function_privilege('anon','public.claim_ifood_route_actions(uuid,uuid)','EXECUTE')
 and has_function_privilege('service_role','public.claim_ifood_route_actions(uuid,uuid)','EXECUTE')
 and not has_function_privilege('authenticated','private.claim_ifood_actions_for(uuid,uuid)','EXECUTE'));
