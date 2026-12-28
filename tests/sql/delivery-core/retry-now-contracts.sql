-- Contracts for "Ir agora" on a retried delivery (migration 20270107120000). A fresh store (1900), owner 1901,
-- courier 1902 (couriers.id 1903). Five stops with pins; the store lets the courier retry the first one.
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(1901,1902) n;
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(1900),'Synthetic Volta','Rua Loja 90, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(1900),core_test.id(1901),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(1903),core_test.id(1902),'Moto Volta','VLT1A90','Preta');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(1904),core_test.id(1900),core_test.id(1903),'ACTIVE');
select set_config('core.rn'||n,core_test.as_actor(1901,format($s$select public.create_order(p_restaurant_id=>core_test.id(1900),
 p_request_id=>core_test.id(%s),p_customer_name=>'Volta %s',p_customer_phone=>%L,p_delivery_address=>'Rua Volta %s',
 p_latitude=>%s,p_longitude=>-46.8389)$s$,19000+n,n,'1195555190'||n,n,-23.0100-n*0.01))->>'deliveryId',false)
 from generate_series(1,5) n;
select set_config('core.rn_shift',core_test.as_actor(1902,$s$select public.request_shift(core_test.id(1900))$s$)->>'shiftId',false);
select core_test.as_actor(1901,format($s$select to_jsonb(public.review_shift(core_test.id(1900),%L,true))$s$,core_test.s('rn_shift')));
select set_config('core.rn_route',core_test.as_actor(1901,format(
 $s$select public.create_route(core_test.id(1900),core_test.id(19010),%L,array[%L,%L,%L,%L,%L]::uuid[])$s$,core_test.s('rn_shift'),
 core_test.s('rn1'),core_test.s('rn2'),core_test.s('rn3'),core_test.s('rn4'),core_test.s('rn5')))->>'routeId',false);
select core_test.as_actor(1901,format($s$select public.release_route_pickup(core_test.id(1900),%L,1)$s$,core_test.s('rn_route')));

create function core_test.rn_go(n integer) returns jsonb language sql as $$
 select core_test.as_actor(1902,format($s$select public.go_to_retry_now(%L,%L)$s$,core_test.s('rn_route'),core_test.s('rn'||n)))
$$;
create function core_test.rn_go_error(n integer, actor integer default 1902) returns text language sql as $$
 select core_test.raised(actor,format($s$select public.go_to_retry_now(%L,%L)$s$,core_test.s('rn_route'),core_test.s('rn'||n)))
$$;
create function core_test.rn_deliver(n integer) returns jsonb language sql as $$
 select core_test.as_actor(1902,format($s$select public.complete_delivery(core_test.id(%s),%L,%L)$s$,19020+n,
  core_test.s('rn_route'),core_test.s('rn'||n)))
$$;
create function core_test.rn_fail(n integer, request integer) returns jsonb language sql as $$
 select core_test.as_actor(1902,format($s$select public.report_delivery_failure(core_test.id(%s),%L,%L,'CUSTOMER_NOT_FOUND')$s$,request,
  core_test.s('rn_route'),core_test.s('rn'||n)))
$$;
create function core_test.rn_decide(n integer, decision text) returns jsonb language sql as $$
 select core_test.as_actor(1901,format($s$select public.decide_delivery_failure(core_test.id(1900),%L,%L)$s$,core_test.s('rn'||n),decision))
$$;
create function core_test.rn_next() returns text language sql stable as $$
 select string_agg(rd.sequence::text,',') from public.route_deliveries rd join public.deliveries d on d.id=rd.delivery_id
  where rd.route_id=core_test.s('rn_route') and d.status='NEXT'
$$;

select core_test.check('before the route starts there is nothing to pick',core_test.rn_go_error(1)='RPM_ROUTE_STATE');
select core_test.as_actor(1902,format($s$select public.start_route(%L,1)$s$,core_test.s('rn_route')));
select public.complete_notification((c->>'notificationId')::uuid,'SENT')
 from jsonb_array_elements(public.claim_route_notifications(core_test.id(1902),core_test.s('rn_route'))) c;
select core_test.check('a stop that did not fail cannot jump the store''s order',
 core_test.rn_go_error(3)='RPM_DELIVERY_NOT_RETRY' and core_test.rn_next()='1');

-- Stop 1 fails: not until the store decides. Then it is a retry, still last in the line.
select core_test.rn_fail(1,19031);
select core_test.check('waiting for the store it cannot be picked',core_test.rn_go_error(1)='RPM_DELIVERY_STATE');
select core_test.rn_decide(1,'RETRY');
select core_test.check('the store''s retry alone changes nothing on the street',
 core_test.rn_next()='2' and (core_test.public_view('rn1')->>'stopsBefore')::int=4);

-- The courier is at the door of 2 (arrival recorded, its customer subscribed) and goes back to 1.
insert into public.push_subscriptions(delivery_id,endpoint,p256dh,auth)
 values (core_test.s('rn2'),'https://fcm.googleapis.com/fcm/send/rn2',repeat('A',87),repeat('B',22));
select core_test.as_actor(1902,format($s$select public.mark_arrived_at_customer(%L,%L)$s$,core_test.s('rn_route'),core_test.s('rn2')));
select core_test.check('2 heard "chegou": one push and one WhatsApp wait to leave',
 (select count(*)=2 from public.delivery_notifications where delivery_id=core_test.s('rn2') and status='PENDING'));
select core_test.check('only the courier of the route picks',
 core_test.rn_go_error(1,1901)='RPM_COURIER_REQUIRED' and core_test.rn_go_error(1,9)='RPM_ROUTE_NOT_FOUND' and core_test.rn_next()='2');
do $$declare v jsonb := core_test.rn_go(1);begin
 perform core_test.check('the picked retry is the stop of now',
  (v->>'changed')::boolean and v->>'nextDeliveryId'=core_test.s('rn1')::text and v->>'status'='ON_ROUTE');
end;$$;
select core_test.check('exactly one current stop, and the planned order did not move',
 core_test.rn_next()='1' and (select array_agg(delivery_id order by sequence)=array[core_test.s('rn1'),core_test.s('rn2'),
  core_test.s('rn3'),core_test.s('rn4'),core_test.s('rn5')] from public.route_deliveries where route_id=core_test.s('rn_route')));
select core_test.check('repeating it is a success that changes nothing',
 not (core_test.rn_go(1)->>'changed')::boolean and core_test.rn_next()='1');
select core_test.check('the app reads the same current stop',
 core_test.as_actor(1902,'select public.get_courier_home()')->'route'->>'nextDeliveryId'=core_test.s('rn1')::text);
select core_test.check('2 is no longer at the door, and its unsent messages are gone',
 (select status='ON_ROUTE' and arrived_at is null and arrival_source is null from public.deliveries where id=core_test.s('rn2'))
 and not exists (select 1 from public.delivery_notifications where delivery_id=core_test.s('rn2') and status='PENDING'));
select core_test.check('the customers read the new order: 1 is next, 2 waits for one, 3 for two',
 core_test.public_view('rn1')->>'status'='NEXT' and (core_test.public_view('rn1')->>'stopsBefore')::int=0
 and core_test.public_view('rn2')->>'status'='ON_ROUTE' and (core_test.public_view('rn2')->>'stopsBefore')::int=1
 and core_test.public_view('rn2')->'arrivedAt'='null'::jsonb
 and (core_test.public_view('rn3')->>'stopsBefore')::int=2);

-- A tap by mistake: back to 2, the stop of the normal order.
select core_test.check('3 still cannot jump',core_test.rn_go_error(3)='RPM_DELIVERY_NOT_RETRY');
select core_test.rn_go(2);
select core_test.check('the pick can be undone, to the stop of the normal order',core_test.rn_next()='2');
select core_test.check('2 hears "você é o próximo" again, now that it is true',
 exists (select 1 from public.delivery_notifications where delivery_id=core_test.s('rn2') and type='NEXT_DELIVERY' and status='PENDING'));

-- Delivered early: the route goes on where it was.
select core_test.rn_go(1);
select core_test.check('after the retry the interrupted stop is next',core_test.rn_deliver(1)->>'nextDeliveryId'=core_test.s('rn2')::text);
select core_test.check('a delivered stop cannot be picked',core_test.rn_go_error(1)='RPM_DELIVERY_STATE');
select core_test.as_actor(1902,format($s$select public.mark_arrived_at_customer(%L,%L)$s$,core_test.s('rn_route'),core_test.s('rn2')));
select core_test.check('back at 2 the arrival counts again',
 (select arrived_at is not null from public.deliveries where id=core_test.s('rn2')));

-- Two retries (2 and 3) with 4 and 5 ahead: the later one first, then 4 and 5, then the other.
select core_test.rn_fail(2,19032); select core_test.rn_decide(2,'RETRY');
select core_test.rn_fail(3,19033); select core_test.rn_decide(3,'RETRY');
select core_test.rn_go(3);
select core_test.check('picking one retry while the other waits',core_test.rn_next()='3'
 and (core_test.public_view('rn4')->>'stopsBefore')::int=1 and (core_test.public_view('rn2')->>'stopsBefore')::int=3);
select core_test.rn_go(2);
select core_test.check('and changing to the other',core_test.rn_next()='2');
-- It fails again: the store decides again, the route goes on with the first attempts.
select core_test.check('a picked retry that fails waits for the store and the route goes on',
 core_test.rn_fail(2,19034)->>'nextDeliveryId'=core_test.s('rn4')::text);
select core_test.rn_decide(2,'RETURN');
select core_test.rn_deliver(4);
select core_test.rn_go(3);
select core_test.check('with one first attempt left',core_test.rn_deliver(3)->>'nextDeliveryId'=core_test.s('rn5')::text);
select core_test.check('and the route ends as always',core_test.rn_deliver(5)->>'status'='RETURNING');
select core_test.check('on the way back there is nothing to pick',core_test.rn_go_error(3)='RPM_ROUTE_STATE');

select core_test.check('signed-in users only',
 not has_function_privilege('anon','public.go_to_retry_now(uuid,uuid)','EXECUTE')
 and has_function_privilege('authenticated','public.go_to_retry_now(uuid,uuid)','EXECUTE')
 and not has_function_privilege('authenticated','private.tracking_area(uuid)','EXECUTE'));
