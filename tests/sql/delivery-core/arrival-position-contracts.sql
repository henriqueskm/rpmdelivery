-- Contracts for "Cheguei" with the phone's position, and "Chegou" by the store (migration 20261214120000).
-- A fresh store L (117) with a pin, owner 77, courier 78 (couriers.id 278). Owner B (4) is an outsider.
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(77,78) n;
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(117),'Synthetic L','Rua Loja 14, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(117),core_test.id(77),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(278),core_test.id(78),'Moto L','QQQ9Q99','Cinza');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(378),core_test.id(117),core_test.id(278),'ACTIVE');

-- ---------------------------------------------------------
-- The shift: the swipe needs the phone's position
-- ---------------------------------------------------------
select set_config('core.shift_l',core_test.as_actor(78,$s$select public.request_shift(core_test.id(117))$s$)->>'shiftId',false);
select core_test.as_actor(77,format($s$select to_jsonb(public.review_shift(core_test.id(117),%L,true))$s$,core_test.s('shift_l')));
select core_test.check('"Cheguei" without a position is refused and the courier is not in line',
 core_test.raised(78,'select public.arrive_for_shift()') = 'RPM_POSITION_REQUIRED'
 and (select arrived_at is null from public.courier_shifts where id=core_test.s('shift_l')));
select core_test.check('with the phone at the store, accepted',
 (core_test.as_actor(78,'select public.arrive_for_shift(-23.0060,-46.8389,12,false)')->>'changed')::boolean);

-- One order, delivered at the door: the route heads back.
select set_config('core.lo',core_test.as_actor(77,$s$select public.create_order(p_restaurant_id=>core_test.id(117),
 p_request_id=>core_test.id(9975),p_customer_name=>'Volta L',p_customer_phone=>'11955551970',
 p_delivery_address=>'Rua Volta L',p_latitude=>-23.0148,p_longitude=>-46.8389,p_address_provider=>'mapbox',
 p_address_provider_id=>'addr_back_l')$s$)->>'deliveryId',false);
select set_config('core.route_l',core_test.as_actor(77,format(
 $s$select public.create_route(core_test.id(117),core_test.id(9976),%L,array[%L]::uuid[])$s$,
 core_test.s('shift_l'),core_test.s('lo')))->>'routeId',false);
select core_test.as_actor(77,format($s$select public.release_route_pickup(core_test.id(117),%L,1)$s$,core_test.s('route_l')));
select core_test.as_actor(78,format($s$select public.start_route(%L,1)$s$,core_test.s('route_l')));
select core_test.as_actor(78,format($s$select public.complete_delivery(core_test.id(9977),%L,%L,-23.0148,-46.8389,8)$s$,
 core_test.s('route_l'),core_test.s('lo')));

-- ---------------------------------------------------------
-- Back at the store: the swipe needs a position too
-- ---------------------------------------------------------
select core_test.check('back without a position: refused, the route keeps heading back',
 core_test.raised(78,format('select public.arrive_at_store(%L)',core_test.s('route_l'))) = 'RPM_POSITION_REQUIRED'
 and (select status='RETURNING' from public.routes where id=core_test.s('route_l')));
select core_test.check('back 1 km away: refused with the distance',
 core_test.raised(78,format('select public.arrive_at_store(%L,-23.0148,-46.8389,10)',core_test.s('route_l'))) ~ '^RPM_FAR_FROM_STORE [0-9]{3,4}$');

-- ---------------------------------------------------------
-- The counter: "Chegou" in the panel closes the way back
-- ---------------------------------------------------------
select core_test.check('another store''s owner cannot mark the arrival',
 core_test.raised(4,format('select public.mark_route_arrived(core_test.id(117),%L)',core_test.s('route_l'))) = 'RPM_MEMBER_REQUIRED');
select core_test.check('nor the courier (it is the store''s button)',
 core_test.raised(78,format('select public.mark_route_arrived(core_test.id(117),%L)',core_test.s('route_l'))) = 'RPM_MEMBER_REQUIRED');
select core_test.check('a route of another store is not found',
 core_test.raised(4,format('select public.mark_route_arrived(core_test.id(102),%L)',core_test.s('route_l'))) = 'RPM_ROUTE_NOT_FOUND');
-- Its own statement: a write is only visible to the next statement.
select set_config('core.l_marked',core_test.as_actor(77,format('select public.mark_route_arrived(core_test.id(117),%L)',core_test.s('route_l')))::text,false);
select core_test.check('the store marks it: route completed by the store, courier back in line',
 (current_setting('core.l_marked')::jsonb->>'changed')::boolean
 and (select status='COMPLETED' and arrival_source='STORE' and arrived_at is not null from public.routes where id=core_test.s('route_l'))
 and (select status='AVAILABLE' from public.courier_shifts where id=core_test.s('shift_l')));
select core_test.check('again: nothing changes',
 (core_test.as_actor(77,format('select public.mark_route_arrived(core_test.id(117),%L)',core_test.s('route_l')))->>'changed')='false');
select core_test.check('the courier''s late swipe after that is a success that changes nothing',
 (core_test.as_actor(78,format('select public.arrive_at_store(%L)',core_test.s('route_l')))->>'changed')='false');

select core_test.check('signed-in users only',
 not has_function_privilege('anon','public.mark_route_arrived(uuid,uuid)','EXECUTE')
 and has_function_privilege('authenticated','public.mark_route_arrived(uuid,uuid)','EXECUTE'));
