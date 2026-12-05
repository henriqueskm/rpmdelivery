-- Contracts for the store skipping the courier's steps when the phone died (migration 20261223120000).
-- A fresh store N (122) with a pin: owner 91, courier 92 (couriers.id 492). Owner B (4) is an outsider.
-- Helpers: core_test.as_actor (earnings), core_test.raised (distance), core_test.s (route).
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(91,92) n;
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(122),'Synthetic N','Rua Loja 16, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(122),core_test.id(91),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(492),core_test.id(92),'Moto N','NNN9N92','Vermelha');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(592),core_test.id(122),core_test.id(492),'ACTIVE');
select set_config('core.shift_n',core_test.as_actor(92,$s$select public.request_shift(core_test.id(122))$s$)->>'shiftId',false);
select core_test.as_actor(91,format($s$select to_jsonb(public.review_shift(core_test.id(122),%L,true))$s$,core_test.s('shift_n')));
select core_test.as_actor(92,'select public.arrive_for_shift(-23.0060,-46.8389,12,false)');

-- Three orders on one route; sn3 is an iFood order whose customer code iFood asked for.
select set_config('core.sn'||n,core_test.as_actor(91,format($s$select public.create_order(p_restaurant_id=>core_test.id(122),
 p_request_id=>core_test.id(%s),p_customer_name=>'Sem celular %s',p_customer_phone=>'1195555199%s',
 p_delivery_address=>'Rua Sem Celular %s',p_latitude=>-23.0148,p_longitude=>-46.8389)$s$,9860+n,n,n,n))->>'deliveryId',false)
 from generate_series(1,3) n;
update public.orders set source='IFOOD', external_id='ifood-sem-celular'
 where id=(select order_id from public.deliveries where id=core_test.s('sn3'));
insert into private.ifood_delivery_codes(delivery_id,restaurant_id) values (core_test.s('sn3'),core_test.id(122));
select set_config('core.route_n',core_test.as_actor(91,format(
 $s$select public.create_route(core_test.id(122),core_test.id(9864),%L,array[%L,%L,%L]::uuid[])$s$,
 core_test.s('shift_n'),core_test.s('sn1'),core_test.s('sn2'),core_test.s('sn3')))->>'routeId',false);

-- ---------------------------------------------------------
-- "Saiu": only the store, only its own route
-- ---------------------------------------------------------
select core_test.check('another store''s owner cannot start it',
 core_test.raised(4,format('select public.store_start_route(core_test.id(122),%L)',core_test.s('route_n'))) = 'RPM_MEMBER_REQUIRED');
select core_test.check('nor the courier (his button is start_route)',
 core_test.raised(92,format('select public.store_start_route(core_test.id(122),%L)',core_test.s('route_n'))) = 'RPM_MEMBER_REQUIRED');
select core_test.check('a route of another store is not found',
 core_test.raised(4,format('select public.store_start_route(core_test.id(102),%L)',core_test.s('route_n'))) = 'RPM_ROUTE_NOT_FOUND');

-- The pickup was never released: "Saiu" releases it too.
select set_config('core.n_started',core_test.as_actor(91,format('select public.store_start_route(core_test.id(122),%L)',core_test.s('route_n')))::text,false);
select core_test.check('the store starts it: on the street, by the store, pickup released by the owner',
 (current_setting('core.n_started')::jsonb->>'started')::boolean
 and (select status='ON_ROUTE' and started_by_store and started_at is not null
   and pickup_released_at is not null and pickup_released_by=core_test.id(91)
   from public.routes where id=core_test.s('route_n'))
 and (select status='ON_ROUTE' from public.courier_shifts where id=core_test.s('shift_n'))
 and (select count(*)=3 from public.orders o join public.deliveries d on d.order_id=o.id
   where d.id in (core_test.s('sn1'),core_test.s('sn2'),core_test.s('sn3')) and o.status='DELIVERING')
 and (select status='NEXT' from public.deliveries where id=core_test.s('sn1'))
 and (select count(*)=2 from public.deliveries where id in (core_test.s('sn2'),core_test.s('sn3')) and status='ON_ROUTE'));
select core_test.check('iFood hears the route left, as when the courier swipes',
 (select count(*)=4 from private.ifood_order_actions where delivery_id=core_test.s('sn3') and step between 1 and 4));
select core_test.check('again: nothing changes',
 (core_test.as_actor(91,format('select public.store_start_route(core_test.id(122),%L)',core_test.s('route_n')))->>'started')='false');
select core_test.check('the courier''s late swipe is a success that changes nothing',
 (core_test.as_actor(92,format('select public.start_route(%L,1)',core_test.s('route_n')))->>'started')='false'
 and (select status='ON_ROUTE' and started_by_store from public.routes where id=core_test.s('route_n')));

-- ---------------------------------------------------------
-- "Entregue": any stop still on the route, in any order
-- ---------------------------------------------------------
select core_test.check('a request id is required',
 core_test.raised(91,format('select public.store_complete_delivery(core_test.id(122),null,%L,%L)',
  core_test.s('route_n'),core_test.s('sn2'))) = 'RPM_REQUEST_ID_REQUIRED');
select core_test.check('the courier cannot use the store''s button',
 core_test.raised(92,format('select public.store_complete_delivery(core_test.id(122),core_test.id(9865),%L,%L)',
  core_test.s('route_n'),core_test.s('sn2'))) = 'RPM_MEMBER_REQUIRED');
select core_test.check('another store''s owner cannot either',
 core_test.raised(4,format('select public.store_complete_delivery(core_test.id(102),core_test.id(9865),%L,%L)',
  core_test.s('route_n'),core_test.s('sn2'))) = 'RPM_ROUTE_NOT_FOUND');

-- sn2 is not the current stop: the courier delivered it first.
select set_config('core.n_done2',core_test.as_actor(91,format(
 'select public.store_complete_delivery(core_test.id(122),core_test.id(9865),%L,%L)',
 core_test.s('route_n'),core_test.s('sn2')))::text,false);
select core_test.check('the second stop delivered first: recorded by the store, the current stop stays',
 current_setting('core.n_done2')::jsonb->>'outcome'='DELIVERED'
 and (select status='DELIVERED' and delivered_at is not null from public.deliveries where id=core_test.s('sn2'))
 and (select o.status='DELIVERED' from public.orders o join public.deliveries d on d.order_id=o.id where d.id=core_test.s('sn2'))
 and (select by_store and reported_by=core_test.id(91) and outcome='DELIVERED'
   from public.delivery_attempts where client_request_id=core_test.id(9865))
 and (select status='NEXT' from public.deliveries where id=core_test.s('sn1')));
select core_test.check('a retry answers the same and records nothing twice',
 (core_test.as_actor(91,format('select public.store_complete_delivery(core_test.id(122),core_test.id(9865),%L,%L)',
   core_test.s('route_n'),core_test.s('sn2')))->>'replayed')::boolean
 and (select count(*)=1 from public.delivery_attempts where delivery_id=core_test.s('sn2')));
select core_test.check('a delivered stop cannot be delivered again',
 core_test.raised(91,format('select public.store_complete_delivery(core_test.id(122),core_test.id(9866),%L,%L)',
  core_test.s('route_n'),core_test.s('sn2'))) = 'RPM_DELIVERY_STATE');
select core_test.check('a stop of another route is not found',
 core_test.raised(91,format('select public.store_complete_delivery(core_test.id(122),core_test.id(9866),%L,%L)',
  core_test.s('route_n'),core_test.id(1))) = 'RPM_DELIVERY_NOT_FOUND');

-- The iFood stop waits for the customer's code: only the app can send it to iFood.
select core_test.check('iFood code still pending: refused, the stop stays on the route',
 core_test.raised(91,format('select public.store_complete_delivery(core_test.id(122),core_test.id(9867),%L,%L)',
  core_test.s('route_n'),core_test.s('sn3'))) = 'RPM_IFOOD_CODE_REQUIRED'
 and (select status='ON_ROUTE' from public.deliveries where id=core_test.s('sn3')));

select core_test.as_actor(91,format('select public.store_complete_delivery(core_test.id(122),core_test.id(9868),%L,%L)',
 core_test.s('route_n'),core_test.s('sn1')));
select core_test.check('the current stop delivered: the iFood stop becomes the current one',
 (select status='DELIVERED' from public.deliveries where id=core_test.s('sn1'))
 and (select status='NEXT' from public.deliveries where id=core_test.s('sn3'))
 and (select status='ON_ROUTE' from public.routes where id=core_test.s('route_n')));

-- iFood accepted the code (typed in the app before the phone died): the store may finish it.
update private.ifood_delivery_codes set verified_at=clock_timestamp() where delivery_id=core_test.s('sn3');
select core_test.as_actor(91,format('select public.store_complete_delivery(core_test.id(122),core_test.id(9869),%L,%L)',
 core_test.s('route_n'),core_test.s('sn3')));
select core_test.check('the last stop delivered: the courier is on the way back, iFood hears the arrival',
 (select status='RETURNING' from public.routes where id=core_test.s('route_n'))
 and (select status='RETURNING' from public.courier_shifts where id=core_test.s('shift_n'))
 and exists (select 1 from private.ifood_order_actions where delivery_id=core_test.s('sn3') and step=5));
select core_test.check('on the way back nothing is left to deliver',
 core_test.raised(91,format('select public.store_complete_delivery(core_test.id(122),core_test.id(9870),%L,%L)',
  core_test.s('route_n'),core_test.s('sn3'))) = 'RPM_ROUTE_STATE');

-- ---------------------------------------------------------
-- "Chegou": the existing button closes it; the phone comes back to a free courier
-- ---------------------------------------------------------
select core_test.as_actor(91,format('select public.mark_route_arrived(core_test.id(122),%L)',core_test.s('route_n')));
select core_test.check('back at the store: route completed, courier back in line',
 (select status='COMPLETED' and arrival_source='STORE' from public.routes where id=core_test.s('route_n'))
 and (select status='AVAILABLE' from public.courier_shifts where id=core_test.s('shift_n')));
select core_test.check('the report can tell: all three deliveries are marked as the store''s',
 (select count(*)=3 and bool_and(by_store) from public.delivery_attempts where route_id=core_test.s('route_n')));

select core_test.check('signed-in users only',
 not has_function_privilege('anon','public.store_start_route(uuid,uuid)','EXECUTE')
 and has_function_privilege('authenticated','public.store_start_route(uuid,uuid)','EXECUTE')
 and not has_function_privilege('anon','public.store_complete_delivery(uuid,uuid,uuid,uuid)','EXECUTE')
 and has_function_privilege('authenticated','public.store_complete_delivery(uuid,uuid,uuid,uuid)','EXECUTE')
 and not has_function_privilege('authenticated','private.store_route_id(uuid,uuid)','EXECUTE'));
