-- Contracts for RPM-CORE-004 (public tracking). Runs after execution-contracts.sql.
-- Re-derive what execution-contracts.sql left: W returning from route_w2.
select set_config('core.shift_w2',(select id::text from public.courier_shifts
 where courier_id=core_test.id(209) and status='RETURNING'),false);
select set_config('core.route_w2',(select id::text from public.routes
 where courier_id=core_test.id(209) and status='RETURNING'),false);
select set_config('core.e1',(select d.id::text from public.deliveries d join public.orders o on o.id=d.order_id
 where o.client_request_id=core_test.id(9301)),false);

-- The public answer, read by anon (no login). The token lookup runs as owner.
create function core_test.public_view(k text) returns jsonb language plpgsql as $$
declare v_token uuid := (select tracking_token from public.deliveries where id=core_test.s(k)); v jsonb;
begin
 set local role anon;
 v := public.get_tracking(v_token);
 reset role;
 return v;
end; $$;

-- ---------------------------------------------------------
-- Setup: W back at the store; route W3 = t1, t2 (with coordinates), t3;
-- t4 waits at the store.
-- ---------------------------------------------------------
select core_test.act(9);
set role authenticated;
select core_test.arrive_at_store_here(core_test.s('route_w2'));
reset role;
select core_test.act(1);
set role authenticated;
do $$declare n integer;begin
 for n in 1..4 loop
  perform set_config('core.t'||n,
   public.create_order(core_test.id(101),core_test.id(9700+n),'Cliente Sigiloso '||n,'1195555000'||n,'Rua Secreta '||n,
     p_latitude=>case when n=2 then -23.55 end, p_longitude=>case when n=2 then -46.63 end)->>'deliveryId',false);
 end loop;
 perform set_config('core.route_w3',public.create_route(core_test.id(101),core_test.id(9710),core_test.s('shift_w2'),
   array[core_test.s('t1'),core_test.s('t2'),core_test.s('t3')])->>'routeId',false);
end;$$;
reset role;
select core_test.check('assigned order is still preparing for the customer',
 core_test.public_view('t1')->>'status'='PREPARING' and core_test.public_view('t1')->>'startedAt' is null);
select core_test.check('while preparing the map has the customer''s own pin and the store''s',
 (core_test.public_view('t2')->'destination'->>'latitude')::numeric=-23.55
 and core_test.public_view('t1')->'destination'='null'::jsonb
 and core_test.public_view('t2')->'storeLocation'=(select case when r.latitude is null then 'null'::jsonb
   else jsonb_build_object('latitude',r.latitude,'longitude',r.longitude) end
   from public.restaurants r where r.id=core_test.id(101)));
select core_test.act(1);
set role authenticated;
select public.release_route_pickup(core_test.id(101),core_test.s('route_w3'),1);
reset role;
select core_test.act(9);
set role authenticated;
select public.start_route(core_test.s('route_w3'),1);
reset role;

-- ---------------------------------------------------------
-- Status, position in line and the courier only when NEXT
-- ---------------------------------------------------------
select core_test.check('waiting order is preparing',core_test.public_view('t4')->>'status'='PREPARING');
select core_test.check('first stop is NEXT with nobody before it',
 core_test.public_view('t1')->>'status'='NEXT' and (core_test.public_view('t1')->>'stopsBefore')::int=0
 and core_test.public_view('t1')->>'startedAt' is not null);
select core_test.check('later stops know how many come first',
 (core_test.public_view('t2')->>'stopsBefore')::int=1 and (core_test.public_view('t3')->>'stopsBefore')::int=2
 and core_test.public_view('t3')->>'status'='ON_ROUTE');
select set_config('core.track_points',jsonb_build_array(jsonb_build_object(
 'latitude',-23.56,'longitude',-46.64,'recordedAt',clock_timestamp()::text))::text,false);
select core_test.act(9);
set role authenticated;
select public.record_courier_locations(core_test.s('route_w3'),current_setting('core.track_points')::jsonb);
reset role;
select core_test.check('NEXT customer sees the courier',
 (core_test.public_view('t1')->'courier'->>'latitude')::numeric=-23.56
 and core_test.public_view('t1')->'courier'->>'recordedAt' is not null);
-- Its own pin and the courier's area only (push-contracts.sql checks the area itself).
select core_test.check('a later stop never sees the courier''s point (it would reveal another address)',
 core_test.public_view('t2')->'courier'='null'::jsonb and core_test.public_view('t3')->'courier'='null'::jsonb
 and core_test.public_view('t2')->'courierArea'<>'null'::jsonb
 and (core_test.public_view('t2')->'destination'->>'latitude')::numeric=-23.55);

select core_test.act(9);
set role authenticated;
select public.complete_delivery(core_test.id(9801),core_test.s('route_w3'),core_test.s('t1'));
reset role;
select core_test.check('delivered customer sees the time and no courier',
 core_test.public_view('t1')->>'status'='DELIVERED' and core_test.public_view('t1')->>'deliveredAt' is not null
 and core_test.public_view('t1')->'courier'='null'::jsonb and core_test.public_view('t1')->'stopsBefore'='null'::jsonb);
select core_test.check('new NEXT sees courier and own destination',
 core_test.public_view('t2')->>'status'='NEXT' and core_test.public_view('t2')->'courier'<>'null'::jsonb
 and (core_test.public_view('t2')->'destination'->>'latitude')::numeric=-23.55
 and (core_test.public_view('t3')->>'stopsBefore')::int=1);

-- The way along the streets (migration 20270101120000): t1's door → t2's pin, kept by the panel; the courier is
-- on its second piece, at (-23.56, -46.64). t1 has a pin only for this part.
create function core_test.keep_way(p_from_lat numeric, p_from_lng numeric, p_path text) returns void language sql as $$
 insert into private.route_paths(restaurant_id,from_latitude,from_longitude,to_latitude,to_longitude,seconds,meters,path)
 values (core_test.id(101),p_from_lat,p_from_lng,-23.55,-46.63,600,4000,p_path);
$$;
create function core_test.courier_at(p_lat numeric, p_lng numeric) returns void language sql as $$
 update public.courier_locations set latitude=p_lat, longitude=p_lng where route_id=core_test.s('route_w3');
$$;
select core_test.check('without a kept way the page has no line and asks for nothing',
 core_test.public_view('t2')->'courierWay'='null'::jsonb);
select set_config('core.way','noznCniv{Gg^g^o}@o}@g^g^',false);
update public.orders set latitude=-23.57, longitude=-46.65
 where id=(select order_id from public.deliveries where id=core_test.s('t1'));
select core_test.keep_way(-23.57,-46.65,current_setting('core.way'));
select core_test.check('the next customer gets only what is ahead of the courier, with what is left of the ride',
 core_test.public_view('t2')->'courierWay'=jsonb_build_object('rest','g^g^','seconds',300,'meters',2000,'start',
  '[{"latitude": -23.56, "longitude": -46.64}, {"latitude": -23.555, "longitude": -46.635}]'::jsonb));
select core_test.check('nobody else gets a way',
 core_test.public_view('t1')->'courierWay'='null'::jsonb and core_test.public_view('t3')->'courierWay'='null'::jsonb
 and core_test.public_view('t4')->'courierWay'='null'::jsonb);
select core_test.courier_at(-23.5695,-46.6495);
select core_test.check('still at the other customer''s door: no way that would start there',
 core_test.public_view('t2')->'courier'<>'null'::jsonb and core_test.public_view('t2')->'courierWay'='null'::jsonb);
select core_test.courier_at(-23.571,-46.651);
select core_test.check('nor from behind it, where the closest point is the door itself',
 core_test.public_view('t2')->'courierWay'='null'::jsonb);
select core_test.courier_at(-23.568,-46.648);
select core_test.check('some 300 m into the ride it shows, never the door',
 core_test.public_view('t2')->'courierWay'->'start'->0='{"latitude": -23.568, "longitude": -46.648}'::jsonb
 and position('23.57' in (core_test.public_view('t2')->'courierWay')::text)=0);
select core_test.courier_at(-23.56,-46.65);
select core_test.check('on another way: no line',core_test.public_view('t2')->'courierWay'='null'::jsonb);
select core_test.courier_at(-23.56,-46.64);
update public.courier_locations set recorded_at=recorded_at-interval '3 minutes' where route_id=core_test.s('route_w3');
select core_test.check('a reading some minutes old keeps the line and hides the minutes',
 core_test.public_view('t2')->'courierWay'->'seconds'='null'::jsonb
 and (core_test.public_view('t2')->'courierWay'->>'meters')::int=2000);
update public.courier_locations set recorded_at=recorded_at+interval '3 minutes' where route_id=core_test.s('route_w3');
update private.route_paths set path=left(path,length(path)-1) where restaurant_id=core_test.id(101);
select core_test.check('a broken text gives no line and never breaks the page',
 core_test.public_view('t2')->>'status'='NEXT' and core_test.public_view('t2')->'courierWay'='null'::jsonb);
update private.route_paths set path=current_setting('core.way'), fetched_at=now()-interval '91 days' where restaurant_id=core_test.id(101);
select core_test.check('a way older than 90 days is not used',core_test.public_view('t2')->'courierWay'='null'::jsonb);
update private.route_paths set restaurant_id=core_test.id(102), fetched_at=now() where restaurant_id=core_test.id(101);
select core_test.check('nor another store''s',core_test.public_view('t2')->'courierWay'='null'::jsonb);
select core_test.check('the functions behind it are not reachable by anyone',
 not has_function_privilege('anon','private.tracking_street_way(uuid,double precision,double precision,timestamptz)','EXECUTE')
 and not has_function_privilege('authenticated','private.tracking_street_way(uuid,double precision,double precision,timestamptz)','EXECUTE')
 and not has_function_privilege('anon','private.street_way_ahead(text,double precision,double precision,double precision,double precision)','EXECUTE'));
delete from private.route_paths;
update public.orders set latitude=null, longitude=null
 where id=(select order_id from public.deliveries where id=core_test.s('t1'));

-- "Cheguei" in the courier's app (migration 20261222120100).
select core_test.check('before the arrival the page has no arrival time',
 core_test.public_view('t2')->'arrivedAt'='null'::jsonb);
select core_test.act(9);
set role authenticated;
select core_test.raises('"Cheguei" only for the next stop',
 format($s$select public.mark_arrived_at_customer(%L,%L)$s$,core_test.s('route_w3'),core_test.s('t3')),'RPM_DELIVERY_STATE');
select set_config('core.arrived',public.mark_arrived_at_customer(core_test.s('route_w3'),core_test.s('t2'))->>'arrivedAt',false);
select core_test.check('"Cheguei" again (a lost answer) keeps the first time',
 public.mark_arrived_at_customer(core_test.s('route_w3'),core_test.s('t2'))->>'arrivedAt'=current_setting('core.arrived'));
select core_test.check('the courier''s route shows the arrival on that stop only',
 (select bool_and((s->>'arrivedAt' is not null)=(s->>'deliveryId'=core_test.s('t2')::text))
  from jsonb_array_elements(public.get_courier_route()->'stops') s));
reset role;
select core_test.act(5);
set role authenticated;
select core_test.raises('another courier cannot say they arrived',
 format($s$select public.mark_arrived_at_customer(%L,%L)$s$,core_test.s('route_w3'),core_test.s('t2')),'RPM_ROUTE_NOT_FOUND');
reset role;
select core_test.check('the next customer sees "chegou" with the time; the others do not',
 (core_test.public_view('t2')->>'arrivedAt')::timestamptz=current_setting('core.arrived')::timestamptz
 and core_test.public_view('t3')->'arrivedAt'='null'::jsonb
 and (select arrival_source='BUTTON' from public.deliveries where id=core_test.s('t2')));

-- A stale point is hidden instead of showing a courier standing still.
update public.courier_locations set recorded_at=recorded_at-interval '11 minutes'
 where route_id=core_test.s('route_w3');
select core_test.check('stale position is hidden',core_test.public_view('t2')->'courier'='null'::jsonb);

-- Failure and retry.
select core_test.act(9);
set role authenticated;
select public.report_delivery_failure(core_test.id(9802),core_test.s('route_w3'),core_test.s('t2'),'OTHER','interfone quebrado');
reset role;
select core_test.check('failed attempt shows the reason, never the courier note',
 core_test.public_view('t2')->>'status'='ATTEMPT_FAILED' and core_test.public_view('t2')->>'issueReason'='OTHER'
 and position('interfone' in core_test.public_view('t2')::text)=0
 and core_test.public_view('t2')->'destination'='null'::jsonb
 and core_test.public_view('t2')->'storeLocation'='null'::jsonb);
select core_test.check('a failed attempt clears the arrival: the retry arrives again',
 core_test.public_view('t2')->'arrivedAt'='null'::jsonb
 and (select arrived_at is null and arrival_source is null from public.deliveries where id=core_test.s('t2')));
select core_test.act(2);
set role authenticated;
select public.decide_delivery_failure(core_test.id(101),core_test.s('t2'),'RETRY');
reset role;
select core_test.check('retried stop goes after the remaining first attempts',
 core_test.public_view('t2')->>'status'='ON_ROUTE' and (core_test.public_view('t2')->>'stopsBefore')::int=1
 and core_test.public_view('t2')->'issueReason'='null'::jsonb
 and (core_test.public_view('t3')->>'stopsBefore')::int=0);

-- ---------------------------------------------------------
-- Privacy and expiry
-- ---------------------------------------------------------
select core_test.check('answer carries only the public fields',
 (select array_agg(k order by k) from jsonb_object_keys(core_test.public_view('t3')) k)
  =array['arrivedAt','chat','courier','courierArea','courierWay','deliveredAt','deliveryCode','deliveryCodeDigits','destination','distanceMeters','issueReason','promisedAt','restaurantName','startedAt','status','stopsBefore','storeLocation']);
select core_test.check('the promise is the order time plus the promised minutes',
 (select o.promised_minutes is not null
   and (core_test.public_view('t3')->>'promisedAt')::timestamptz=o.ordered_at+make_interval(mins=>o.promised_minutes)
  from public.orders o join public.deliveries d on d.order_id=o.id where d.id=core_test.s('t3')));
select core_test.check('no customer data of any stop leaks',
 not exists (select 1 from (values ('t1'),('t2'),('t3'),('t4')) t(k)
  where position('Sigiloso' in core_test.public_view(t.k)::text)>0
     or position('Secreta' in core_test.public_view(t.k)::text)>0
     or position('5555000' in core_test.public_view(t.k)::text)>0));
select core_test.check('restaurant name identifies the store',core_test.public_view('t3')->>'restaurantName'='Synthetic A');
set role anon;
select core_test.raises('unknown token',
 $s$select public.get_tracking(gen_random_uuid())$s$,'RPM_TRACKING_NOT_FOUND');
select core_test.raises('missing token',$s$select public.get_tracking(null)$s$,'RPM_TRACKING_NOT_FOUND');
select core_test.expect('anon still cannot read deliveries',$s$select count(*) from public.deliveries$s$,'42501');
select core_test.expect('anon still cannot read locations',$s$select count(*) from public.courier_locations$s$,'42501');
reset role;
-- A day after delivery the link stops answering, like an unknown token.
update public.deliveries set delivered_at=clock_timestamp()-interval '25 hours' where id=core_test.s('e1');
select set_config('core.e1_token',(select tracking_token::text from public.deliveries where id=core_test.s('e1')),false);
set role anon;
select core_test.raises('delivered link expires after 24 hours',
 $s$select public.get_tracking(current_setting('core.e1_token')::uuid)$s$,'RPM_TRACKING_NOT_FOUND');
reset role;
select core_test.check('tracking is public, definer and with an empty search_path',
 has_function_privilege('anon','public.get_tracking(uuid)','EXECUTE')
 and has_function_privilege('authenticated','public.get_tracking(uuid)','EXECUTE')
 and (select prosecdef and proconfig=array['search_path=""'] from pg_proc where oid='public.get_tracking(uuid)'::regprocedure));
