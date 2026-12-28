-- Contracts for a cancelled route, and an order taken out of a route, out of the automatic dispatch (migration 20270110120000). A fresh store
-- (2100), owner 2101, courier 2102 (couriers.id 2103); a second store (2110) with owner 2111.
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from unnest(array[2101,2102,2111]) n;
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(2100),'Synthetic Espera','Rua Loja 91, Itatiba',-23.0058,-46.8389),
 (core_test.id(2110),'Synthetic Outra','Rua Loja 92, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(2100),core_test.id(2101),'OWNER',true),(core_test.id(2110),core_test.id(2111),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(2103),core_test.id(2102),'Moto Espera','ESP1A92','Preta');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(2104),core_test.id(2100),core_test.id(2103),'ACTIVE');
select set_config('core.cw'||n,core_test.as_actor(2101,format($s$select public.create_order(p_restaurant_id=>core_test.id(2100),
 p_request_id=>core_test.id(%s),p_customer_name=>'Espera %s',p_customer_phone=>%L,p_delivery_address=>'Rua Espera %s',
 p_latitude=>%s,p_longitude=>-46.8389)$s$,21000+n,n,'1195555210'||n,n,-23.0100-n*0.01))->>'deliveryId',false)
 from generate_series(1,3) n;
select set_config('core.cw_shift',core_test.as_actor(2102,$s$select public.request_shift(core_test.id(2100))$s$)->>'shiftId',false);
select core_test.as_actor(2101,format($s$select to_jsonb(public.review_shift(core_test.id(2100),%L,true))$s$,core_test.s('cw_shift')));

create function core_test.cw_route(request integer, variadic n integer[]) returns uuid language sql as $$
 select (core_test.as_actor(2101,format($s$select public.create_route(core_test.id(2100),core_test.id(%s),%L,%L::uuid[])$s$,
  request,core_test.s('cw_shift'),(select array_agg(core_test.s('cw'||x)) from unnest(n) x)))->>'routeId')::uuid
$$;
create function core_test.cw_cancel(route uuid) returns text language sql as $$
 select core_test.as_actor(2101,format($s$select to_jsonb(public.cancel_route(core_test.id(2100),%L))$s$,route))#>>'{}'
$$;
create function core_test.cw_return(actor integer, store integer, variadic n integer[]) returns integer language sql as $$
 select core_test.as_actor(actor,format($s$select to_jsonb(public.return_to_auto_dispatch(core_test.id(%s),%L::uuid[]))$s$,
  store,(select array_agg(core_test.s('cw'||x)) from unnest(n) x)))::int
$$;
/** The board's list, as "1,2". */
create function core_test.cw_held() returns text language sql as $$
 select coalesce(string_agg(n::text,',' order by n),'') from generate_series(1,3) n
  where core_test.as_actor(2101,'select public.get_operations_board(core_test.id(2100))')->'autoDispatchHeld' ? core_test.s('cw'||n)::text
$$;

-- Off (the default): cancelling holds nothing.
select core_test.check('with the dispatch off a cancelled route is only a cancelled route',
 core_test.cw_cancel(core_test.cw_route(21011,1,2))='CANCELLED' and core_test.cw_held()=''
 and (select bool_and(status='WAITING' and auto_dispatch_held_at is null) from public.deliveries where restaurant_id=core_test.id(2100)));

-- On: its orders wait for the store; the other order goes on.
select core_test.as_actor(2101,'select public.set_auto_dispatch(core_test.id(2100),true,0)');
select set_config('core.cw_route',core_test.cw_route(21012,1,2)::text,false);
select core_test.check('the orders of a cancelled route are held, and only them',
 core_test.cw_cancel(core_test.s('cw_route'))='CANCELLED' and core_test.cw_held()='1,2');
select core_test.check('they are still waiting orders, and the courier is back in line',
 (select count(*)=3 from public.deliveries where restaurant_id=core_test.id(2100) and status='WAITING')
 and (select status='AVAILABLE' from public.courier_shifts where id=core_test.s('cw_shift')));

-- Given back: one, then again (a lost answer), then nothing of another store's.
select core_test.check('the store gives one back',core_test.cw_return(2101,2100,1)=1 and core_test.cw_held()='2');
select core_test.check('repeating it changes nothing',core_test.cw_return(2101,2100,1)=0 and core_test.cw_held()='2');
select core_test.check('another store gives back nothing of this one',
 core_test.cw_return(2111,2110,2)=0 and core_test.cw_held()='2');
select core_test.check('only a member of the store',
 core_test.try_as(2111,format('select public.return_to_auto_dispatch(core_test.id(2100),array[%L]::uuid[])',core_test.s('cw2')))='42501'
 and core_test.try_as(2102,format('select public.return_to_auto_dispatch(core_test.id(2100),array[%L]::uuid[])',core_test.s('cw2')))='42501'
 and core_test.cw_held()='2');

-- A retried cancel (a lost answer) does not hold again what was given back.
select core_test.check('cancelling twice is a success that holds nothing new',
 core_test.cw_cancel(core_test.s('cw_route'))='CANCELLED' and core_test.cw_held()='2');

-- On a route again, by the store's hand: no longer held, nor when that route changes.
select set_config('core.cw_route',core_test.cw_route(21013,2,3)::text,false);
select core_test.check('placed by the store, it is no longer held',core_test.cw_held()=''
 and (select auto_dispatch_held_at is null and status='ASSIGNED' from public.deliveries where id=core_test.s('cw2')));

-- Taken out of a route by hand: held; put in again: not held. A new sequence alone holds nothing.
create function core_test.cw_change(version integer, variadic n integer[]) returns jsonb language sql as $$
 select core_test.as_actor(2101,format($s$select public.update_route_composition(core_test.id(2100),%L,%s,%L::uuid[])$s$,
  core_test.s('cw_route'),version,(select array_agg(core_test.s('cw'||x) order by ord) from unnest(n) with ordinality t(x,ord))))
$$;
select core_test.check('a new sequence of the same orders holds nothing',
 (core_test.cw_change(1,3,2)->>'changed')::boolean and core_test.cw_held()='');
select core_test.check('an order taken out of the route is held, and the one that stays is not',
 (core_test.cw_change(2,3)->>'changed')::boolean and core_test.cw_held()='2');
select core_test.check('it waits like any other order',
 (select status='WAITING' and assigned_at is null from public.deliveries where id=core_test.s('cw2')));
select core_test.check('put in the route again, it is not held',
 (core_test.cw_change(3,3,2)->>'changed')::boolean and core_test.cw_held()='');
select core_test.as_actor(2101,'select public.set_auto_dispatch(core_test.id(2100),false,0)');
select core_test.check('with the dispatch off taking an order out holds nothing',
 (core_test.cw_change(4,3)->>'changed')::boolean and core_test.cw_held()='');

select core_test.check('only signed-in users give orders back',
 not has_function_privilege('anon','public.return_to_auto_dispatch(uuid,uuid[])','EXECUTE')
 and has_function_privilege('authenticated','public.return_to_auto_dispatch(uuid,uuid[])','EXECUTE')
 and not has_function_privilege('authenticated','private.assign_route_deliveries(uuid,uuid,uuid[])','EXECUTE'));
