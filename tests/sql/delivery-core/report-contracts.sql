-- Contracts for the reports (migration 20261218120000). Store F (106) from day-close-contracts.sql:
-- courier 48 delivered "cash" and "card", courier 47 delivered "paid" and "none". Here the orders get
-- times (counted back from the moment each was delivered), bairros and pins, so the numbers are known.
create function core_test.rp_delivered_at(k text) returns timestamptz language sql as $$
  select a.reported_at from public.delivery_attempts a
    where a.delivery_id = (current_setting('core.dc_'||k)::jsonb->>'deliveryId')::uuid and a.outcome = 'DELIVERED';
$$;
-- cash: 50 min, promise 40 (late by 10). card: 30 min, promise 40. paid: 20 min, no promise of its
-- own, so the store's (15): late by 5. none: 25 min, promise 30. No pin and no bairro on "none".
update public.orders o set ordered_at = core_test.rp_delivered_at(v.k) - make_interval(mins => v.m),
  promised_minutes = v.p, neighborhood = v.b, latitude = v.lat, longitude = v.lng
  from (values ('cash',50,40,'Centro',-23.01234,-46.83891),('card',30,40,' Centro ',-23.01241,-46.83886),
    ('paid',20,null,'Vila Nova',-23.0300,-46.8500),('none',25,30,null,null,null)) v(k,m,p,b,lat,lng)
  where o.id = (current_setting('core.dc_'||v.k)::jsonb->>'orderId')::uuid;
-- Each route left 10 minutes before its first delivery.
update public.routes r set started_at = (select min(a.reported_at) from public.delivery_attempts a
    where a.route_id = r.id and a.outcome = 'DELIVERED') - interval '10 minutes'
  where r.id in (core_test.s('dc_route_47'), core_test.s('dc_route_48'));
update public.restaurants set default_delivery_promise_minutes = 15 where id = core_test.id(106);

select set_config('core.rp',core_test.as_actor(46,$s$select public.get_delivery_report(core_test.id(106),1)$s$)::text,false);

select core_test.check('today: 4 delivered, none refused, times from the order, 2 late (by 8 min on average)',
 current_setting('core.rp')::jsonb->'summary' = jsonb_build_object(
   'delivered',4,'failed',0,'avgMinutes',31,'avgStoreMinutes',21,'avgStreetMinutes',10,'late',2,'avgLateMinutes',8));
select core_test.check('each courier: delivered, refused, times and late',
 current_setting('core.rp')::jsonb->'couriers' = jsonb_build_array(
   jsonb_build_object('name','Synthetic 47','delivered',2,'failed',0,'avgMinutes',23,'avgStreetMinutes',10,'late',1),
   jsonb_build_object('name','Synthetic 48','delivered',2,'failed',0,'avgMinutes',40,'avgStreetMinutes',10,'late',1)));
select core_test.check('each bairro (spaces typed around it do not split it), and the orders without one',
 current_setting('core.rp')::jsonb->'neighborhoods' = jsonb_build_array(
   jsonb_build_object('name','Centro','delivered',2,'avgMinutes',40,'late',1),
   jsonb_build_object('name',null,'delivered',1,'avgMinutes',25,'late',0),
   jsonb_build_object('name','Vila Nova','delivered',1,'avgMinutes',20,'late',1)));
select core_test.check('the map: pins rounded to about 100 m, the two Centro orders on one spot, none without a pin',
 current_setting('core.rp')::jsonb->'spots' = '[
   {"latitude":-23.012,"longitude":-46.839,"deliveries":2},
   {"latitude":-23.030,"longitude":-46.850,"deliveries":1}]'::jsonb);
select core_test.check('the period starts at midnight in São Paulo',
 (current_setting('core.rp')::jsonb->>'periodStart')::timestamptz
   = (date_trunc('day', now() at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo'
 and (current_setting('core.rp')::jsonb->>'days')::int = 1);

-- A delivery reported 3 days ago is out of today and in the last 7 days.
update public.delivery_attempts set reported_at = reported_at - interval '3 days'
  where delivery_id = (current_setting('core.dc_none')::jsonb->>'deliveryId')::uuid and outcome = 'DELIVERED';
select core_test.check('a delivery from 3 days ago is out of today and in the last 7 days',
 (core_test.as_actor(46,$s$select public.get_delivery_report(core_test.id(106),1)$s$)->'summary'->>'delivered')::int = 3
 and (core_test.as_actor(46,$s$select public.get_delivery_report(core_test.id(106),7)$s$)->'summary'->>'delivered')::int = 4);

select core_test.check('any member reads it (the operator too); others and the couriers do not; 1 to 90 days',
 core_test.try_as(2,$s$select public.get_delivery_report(core_test.id(101),7)$s$)='ok'
 and core_test.try_as(8,$s$select public.get_delivery_report(core_test.id(106),1)$s$)='42501'
 and core_test.try_as(4,$s$select public.get_delivery_report(core_test.id(106),7)$s$)='42501'
 and core_test.try_as(48,$s$select public.get_delivery_report(core_test.id(106),7)$s$)='42501'
 and core_test.try_as(46,$s$select public.get_delivery_report(core_test.id(106),0)$s$)='22023'
 and core_test.try_as(46,$s$select public.get_delivery_report(core_test.id(106),91)$s$)='22023'
 and core_test.try_as(46,$s$select public.get_delivery_report(core_test.id(106),null)$s$)='22023'
 and not has_function_privilege('anon','public.get_delivery_report(uuid,integer)','EXECUTE')
 and has_function_privilege('authenticated','public.get_delivery_report(uuid,integer)','EXECUTE'));

drop function core_test.rp_delivered_at(text);
