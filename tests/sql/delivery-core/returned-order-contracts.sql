-- Contracts for editing and cancelling an order the courier brought back (migration 20270108120000).
-- A fresh store (2000), owner 2001, courier 2002 (couriers.id 2003), another store's owner 1901
-- (retry-now-contracts.sql). Three stops: two come back, one is delivered.
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(2001,2002) n;
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(2000),'Synthetic Retorno','Rua Loja 91, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(2000),core_test.id(2001),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(2003),core_test.id(2002),'Moto Retorno','RTN1A91','Preta');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(2004),core_test.id(2000),core_test.id(2003),'ACTIVE');
select set_config('core.ro'||n,v->>'deliveryId',false),set_config('core.ro_order'||n,v->>'orderId',false)
 from generate_series(1,3) n, lateral (select core_test.as_actor(2001,format($s$select public.create_order(
 p_restaurant_id=>core_test.id(2000),p_request_id=>core_test.id(%s),p_customer_name=>'Retorno %s',
 p_customer_phone=>%L,p_delivery_address=>'Rua Retorno %s',p_latitude=>%s,p_longitude=>-46.8389)$s$,
 20000+n,n,'1195555200'||n,n,-23.0100-n*0.01)) v offset 0) x;
select set_config('core.ro_shift',core_test.as_actor(2002,$s$select public.request_shift(core_test.id(2000))$s$)->>'shiftId',false);
select core_test.as_actor(2001,format($s$select to_jsonb(public.review_shift(core_test.id(2000),%L,true))$s$,core_test.s('ro_shift')));
select set_config('core.ro_route',core_test.as_actor(2001,format(
 $s$select public.create_route(core_test.id(2000),core_test.id(20010),%L,array[%L,%L,%L]::uuid[])$s$,core_test.s('ro_shift'),
 core_test.s('ro1'),core_test.s('ro2'),core_test.s('ro3')))->>'routeId',false);

create function core_test.ro_edit(n integer) returns text language sql as $$
 select format($s$select public.update_order(core_test.id(2000),%L,'Retorno Novo','11955552009','Rua Certa 99',p_neighborhood=>'Centro')$s$,
  core_test.s('ro_order'||n))
$$;
create function core_test.ro_cancel(n integer) returns text language sql as $$
 select format($s$select to_jsonb(public.cancel_order(core_test.id(2000),%L))$s$,core_test.s('ro_order'||n))
$$;

select core_test.check('in a route being prepared neither works',
 core_test.raised(2001,core_test.ro_edit(1))='RPM_ORDER_NOT_EDITABLE'
 and core_test.raised(2001,core_test.ro_cancel(1))='RPM_ORDER_NOT_CANCELLABLE');
select core_test.as_actor(2001,format($s$select public.release_route_pickup(core_test.id(2000),%L,1)$s$,core_test.s('ro_route')));
select core_test.as_actor(2002,format($s$select public.start_route(%L,1)$s$,core_test.s('ro_route')));
select core_test.as_actor(2002,format($s$select public.report_delivery_failure(core_test.id(%s),%L,%L,'CUSTOMER_NOT_FOUND')$s$,
 20020+n,core_test.s('ro_route'),core_test.s('ro'||n))) from generate_series(1,2) n;
select core_test.as_actor(2001,format($s$select public.decide_delivery_failure(core_test.id(2000),%L,'RETURN')$s$,
 core_test.s('ro'||n))) from generate_series(1,2) n;
select core_test.check('coming back while the courier still delivers: neither works',
 (select status='RETURN_TO_STORE' from public.deliveries where id=core_test.s('ro1'))
 and core_test.raised(2001,core_test.ro_edit(1))='RPM_ORDER_NOT_EDITABLE'
 and core_test.raised(2001,core_test.ro_cancel(1))='RPM_ORDER_NOT_CANCELLABLE');
select core_test.as_actor(2002,format($s$select public.complete_delivery(core_test.id(20030),%L,%L)$s$,
 core_test.s('ro_route'),core_test.s('ro3')));
select core_test.check('on the way back to the store: neither works',
 (select status='RETURNING' from public.routes where id=core_test.s('ro_route'))
 and core_test.raised(2001,core_test.ro_edit(1))='RPM_ORDER_NOT_EDITABLE'
 and core_test.raised(2001,core_test.ro_cancel(1))='RPM_ORDER_NOT_CANCELLABLE');
select core_test.as_actor(2001,format($s$select public.mark_route_arrived(core_test.id(2000),%L)$s$,core_test.s('ro_route')));

select core_test.check('back at the store, only its own members reach the order',
 core_test.raised(2002,core_test.ro_edit(1))='RPM_MEMBER_REQUIRED'
 and core_test.raised(1901,core_test.ro_cancel(1))='RPM_MEMBER_REQUIRED');
select core_test.as_actor(2001,core_test.ro_edit(1));
select core_test.check('the store edits a returned order and it stays returned',
 (select o.customer_name='Retorno Novo' and o.delivery_address='Rua Certa 99' and o.latitude is null
   and d.status='RETURN_TO_STORE' from public.orders o join public.deliveries d on d.order_id=o.id
   where d.id=core_test.s('ro1')));
select core_test.as_actor(2001,format($s$select to_jsonb(public.requeue_delivery(core_test.id(2000),%L))$s$,core_test.s('ro1')));
select core_test.check('edited, it goes back to the queue as before',
 (select o.status='OPEN' and d.status='WAITING' from public.orders o join public.deliveries d on d.order_id=o.id
   where d.id=core_test.s('ro1')));
select core_test.check('the store cancels a returned order without the queue; again is success',
 core_test.as_actor(2001,core_test.ro_cancel(2))='"CANCELLED"' and core_test.as_actor(2001,core_test.ro_cancel(2))='"CANCELLED"');
select core_test.check('order and delivery are cancelled',
 (select o.status='CANCELLED' and d.status='CANCELLED' and d.cancelled_at is not null
   from public.orders o join public.deliveries d on d.order_id=o.id where d.id=core_test.s('ro2')));
select core_test.check('the failed attempt stays in the record',
 (select decision='RETURN' from public.delivery_attempts where delivery_id=core_test.s('ro2')));
select core_test.check('a cancelled one is no longer edited nor sent to the queue',
 core_test.raised(2001,core_test.ro_edit(2))='RPM_ORDER_NOT_EDITABLE'
 and core_test.raised(2001,format($s$select public.requeue_delivery(core_test.id(2000),%L)$s$,core_test.s('ro2')))='RPM_DELIVERY_STATE');
select core_test.check('a delivered one is neither edited nor cancelled',
 core_test.raised(2001,core_test.ro_edit(3))='RPM_ORDER_NOT_EDITABLE'
 and core_test.raised(2001,core_test.ro_cancel(3))='RPM_ORDER_NOT_CANCELLABLE');
select core_test.check('the helper is not reachable from the app',
 not has_function_privilege('authenticated','private.delivery_at_store(uuid,public.delivery_status)','execute')
 and has_function_privilege('authenticated','public.cancel_order(uuid,uuid)','execute')
 and not has_function_privilege('anon','public.cancel_order(uuid,uuid)','execute'));
