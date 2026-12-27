-- Contracts for the store's delivery code outside iFood (migration 20261228120000).
-- A fresh store Q (125) with a pin: owner 95, courier 96 (couriers.id 295). Outsider: owner B (4).
-- Helpers: core_test.as_actor (earnings), core_test.raised (distance), core_test.s (route).
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(95,96) n;
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(125),'Synthetic Q','Rua Loja 25, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(125),core_test.id(95),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(295),core_test.id(96),'Moto Q','QQQ9Q95','Preta');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(395),core_test.id(125),core_test.id(295),'ACTIVE');

-- Four orders on one route: two with the customer's mobile (codes 1234 and 5678), one from an app with
-- only the app's contact, one iFood order (its code is iFood's, never the store's).
select set_config('core.qc'||n,core_test.as_actor(95,format($s$select public.create_order(p_restaurant_id=>core_test.id(125),
 p_request_id=>core_test.id(%s),p_customer_name=>'Cliente Código %s',p_customer_phone=>%L,
 p_delivery_address=>'Rua Código %s',p_latitude=>-23.0148,p_longitude=>-46.8389)$s$,
 8600+n,n,case n when 1 then '11955551234' when 2 then '(11) 95555-5678' else '11955559999' end,n))->>'deliveryId',false)
 from generate_series(1,2) n;
select set_config('core.qc3',core_test.as_actor(95,$s$select public.import_order(p_restaurant_id=>core_test.id(125),
 p_source=>'OPEN_DELIVERY',p_external_id=>'od-codigo-3',p_customer_name=>'Cliente App 3',p_customer_phone=>null,
 p_delivery_address=>'Rua Código 3',p_source_app=>'Saipos',p_latitude=>-23.0150,p_longitude=>-46.8391,
 p_customer_contact=>'0800 555 0003 · ID 4321')$s$)->>'deliveryId',false);
select set_config('core.qc4',core_test.as_actor(95,$s$select public.create_order(p_restaurant_id=>core_test.id(125),
 p_request_id=>core_test.id(8604),p_customer_name=>'Cliente iFood 4',p_customer_phone=>'11955554444',
 p_delivery_address=>'Rua Código 4',p_latitude=>-23.0152,p_longitude=>-46.8393)$s$)->>'deliveryId',false);
update public.orders set source='IFOOD', external_id='ifood-codigo-4'
 where id=(select order_id from public.deliveries where id=core_test.s('qc4'));

select set_config('core.shift_q',core_test.as_actor(96,$s$select public.request_shift(core_test.id(125))$s$)->>'shiftId',false);
select core_test.as_actor(95,format($s$select to_jsonb(public.review_shift(core_test.id(125),%L,true))$s$,core_test.s('shift_q')));
select set_config('core.route_q',core_test.as_actor(95,format(
 $s$select public.create_route(core_test.id(125),core_test.id(8610),%L,array[%L,%L,%L,%L]::uuid[])$s$,
 core_test.s('shift_q'),core_test.s('qc1'),core_test.s('qc2'),core_test.s('qc3'),core_test.s('qc4')))->>'routeId',false);
select core_test.as_actor(95,format($s$select public.release_route_pickup(core_test.id(125),%L,1)$s$,core_test.s('route_q')));

-- ---------------------------------------------------------
-- The store's choice: off by default, owner or manager only
-- ---------------------------------------------------------
select core_test.check('off by default, and no stop asks for a code',
 (core_test.as_actor(95,$s$select public.get_route_settings(core_test.id(125))$s$)->>'deliveryCodeRequired')::boolean = false
 and (select bool_and(not (s->>'codeRequired')::boolean and s->'codeKind' = 'null'::jsonb)
   from jsonb_array_elements(core_test.as_actor(96,'select public.get_courier_route()')->'stops') s));
select core_test.check('another store''s owner cannot turn it on',
 core_test.raised(4,'select public.set_delivery_code_required(core_test.id(125),true)') = 'RPM_MANAGER_REQUIRED');
select core_test.check('nor the courier',
 core_test.raised(96,'select public.set_delivery_code_required(core_test.id(125),true)') = 'RPM_MANAGER_REQUIRED');
select core_test.check('on or off, never null',
 core_test.raised(95,'select public.set_delivery_code_required(core_test.id(125),null)') = 'RPM_ROUTE_SETTINGS_INVALID');
select core_test.check('the owner turns it on',
 (core_test.as_actor(95,$s$select public.set_delivery_code_required(core_test.id(125),true)$s$)->>'deliveryCodeRequired')::boolean);

-- ---------------------------------------------------------
-- The courier sees which stops ask for it, and never the phone nor the code
-- ---------------------------------------------------------
select core_test.check('codeKind STORE only for the orders with the customer''s mobile; not the app''s contact, not iFood',
 (select bool_and((s->>'codeRequired')::boolean = ((s->>'deliveryId')::uuid in (core_test.s('qc1'),core_test.s('qc2')))
   and (s->>'codeKind') is not distinct from (case when (s->>'deliveryId')::uuid in (core_test.s('qc1'),core_test.s('qc2'))
     then 'STORE' end))
   from jsonb_array_elements(core_test.as_actor(96,'select public.get_courier_route()')->'stops') s));
select core_test.check('the route carries no customer phone, no code, no app contact',
 core_test.as_actor(96,'select public.get_courier_route()')::text not like '%1234%'
 and core_test.as_actor(96,'select public.get_courier_route()')::text not like '%5678%'
 and core_test.as_actor(96,'select public.get_courier_route()')::text not like '%95555%'
 and core_test.as_actor(96,'select public.get_courier_route()')::text not like '%0800%');
select core_test.check('the customer''s page shows the code, only for an order that asks for one',
 (public.get_tracking((select tracking_token from public.deliveries where id=core_test.s('qc1')))->>'deliveryCode')::boolean
 and not (public.get_tracking((select tracking_token from public.deliveries where id=core_test.s('qc3')))->>'deliveryCode')::boolean
 and public.get_tracking((select tracking_token from public.deliveries where id=core_test.s('qc1')))->>'deliveryCodeDigits'='1234'
 and public.get_tracking((select tracking_token from public.deliveries where id=core_test.s('qc3')))->'deliveryCodeDigits'='null'::jsonb);

select core_test.as_actor(96,format($s$select public.start_route(%L,1)$s$,core_test.s('route_q')));
select set_config('core.claim_q',public.claim_route_notifications(core_test.id(96),core_test.s('route_q'))::text,false);
select core_test.check('"saiu para entrega" says which orders ask for a code: the store''s, never iFood''s',
 (select bool_and((c->>'deliveryCode')::boolean) and count(*)=2 from jsonb_array_elements(current_setting('core.claim_q')::jsonb) c
   join public.deliveries d on d.tracking_token=(c->>'trackingToken')::uuid
   where d.id in (core_test.s('qc1'),core_test.s('qc2')))
 and not exists (select 1 from jsonb_array_elements(current_setting('core.claim_q')::jsonb) c
   join public.deliveries d on d.tracking_token=(c->>'trackingToken')::uuid
   where d.id not in (core_test.s('qc1'),core_test.s('qc2')) and (c->>'deliveryCode')::boolean is distinct from false));

-- ---------------------------------------------------------
-- At the door
-- ---------------------------------------------------------
select core_test.check('"Entregue" without the code is refused',
 core_test.raised(96,format($s$select public.complete_delivery(core_test.id(8611),%L,%L)$s$,
   core_test.s('route_q'),core_test.s('qc1'))) = 'RPM_DELIVERY_CODE_REQUIRED');
select core_test.check('only the stop the courier is at now',
 core_test.raised(96,format($s$select public.complete_delivery_with_code(core_test.id(8612),%L,%L,'5678')$s$,
   core_test.s('route_q'),core_test.s('qc2'))) = 'RPM_DELIVERY_STATE');
select core_test.check('another store''s owner is not this route''s courier',
 core_test.raised(4,format($s$select public.complete_delivery_with_code(core_test.id(8612),%L,%L,'1234')$s$,
   core_test.s('route_q'),core_test.s('qc1'))) <> 'no error');
select core_test.check('four digits only',
 core_test.raised(96,format($s$select public.complete_delivery_with_code(core_test.id(8612),%L,%L,'12a4')$s$,
   core_test.s('route_q'),core_test.s('qc1'))) = 'RPM_DELIVERY_CODE_FIELDS');
select core_test.check('a wrong code answers WRONG_CODE',
 core_test.as_actor(96,format($s$select public.complete_delivery_with_code(core_test.id(8612),%L,%L,'0000')$s$,
   core_test.s('route_q'),core_test.s('qc1'))) = jsonb_build_object('outcome','WRONG_CODE','attemptsLeft',9));
select core_test.check('the wrong code is counted and completes nothing',
 (select wrong_attempts=1 and verified_at is null from private.store_delivery_codes where delivery_id=core_test.s('qc1'))
 and (select status='NEXT' from public.deliveries where id=core_test.s('qc1')));

-- Ten wrong codes lock the stop (a 4-digit code must not be guessed).
update private.store_delivery_codes set wrong_attempts=10 where delivery_id=core_test.s('qc1');
select core_test.check('after 10 wrong codes no more tries, not even the right one',
 core_test.raised(96,format($s$select public.complete_delivery_with_code(core_test.id(8612),%L,%L,'1234')$s$,
   core_test.s('route_q'),core_test.s('qc1'))) = 'RPM_DELIVERY_CODE_LOCKED');
update private.store_delivery_codes set wrong_attempts=1 where delivery_id=core_test.s('qc1');

select set_config('core.qc1_done',core_test.as_actor(96,format(
 $s$select public.complete_delivery_with_code(core_test.id(8612),%L,%L,'1234',-23.0300,-46.8389,8)$s$,
 core_test.s('route_q'),core_test.s('qc1')))::text,false);
select core_test.check('the right code completes the delivery, even far from the pin (the code proves the door)',
 current_setting('core.qc1_done')::jsonb->>'outcome'='DELIVERED'
 and (select status='DELIVERED' from public.deliveries where id=core_test.s('qc1'))
 and (select verified_at is not null from private.store_delivery_codes where delivery_id=core_test.s('qc1'))
 and (select far_from_address from public.delivery_attempts where client_request_id=core_test.id(8612)));
select core_test.check('a retry after a lost answer is the same delivery, whatever the digits',
 (core_test.as_actor(96,format($s$select public.complete_delivery_with_code(core_test.id(8612),%L,%L,'0000')$s$,
   core_test.s('route_q'),core_test.s('qc1')))->>'replayed')::boolean);
select core_test.check('delivered, the customer''s page no longer shows the code',
 public.get_tracking((select tracking_token from public.deliveries where id=core_test.s('qc1')))->'deliveryCodeDigits'='null'::jsonb);
select core_test.check('and nothing was recorded twice',
 (select count(*)=1 from public.delivery_attempts where delivery_id=core_test.s('qc1')));
select core_test.check('the digits are never stored',
 not exists (select 1 from information_schema.columns where table_schema='private'
   and table_name='store_delivery_codes' and column_name ~ 'code$'));

-- The store turns it off with qc2 on the street: the plain "Entregue" works again.
select core_test.as_actor(95,$s$select public.set_delivery_code_required(core_test.id(125),false)$s$);
select core_test.check('turned off, the customer''s page stops showing the code',
 (select not (t->>'deliveryCode')::boolean and t->'deliveryCodeDigits'='null'::jsonb
   from public.get_tracking((select tracking_token from public.deliveries where id=core_test.s('qc2'))) t));
select core_test.check('turned off, the stop no longer asks and the code command says so',
 (select not (s->>'codeRequired')::boolean from jsonb_array_elements(core_test.as_actor(96,'select public.get_courier_route()')->'stops') s
   where (s->>'deliveryId')::uuid=core_test.s('qc2'))
 and core_test.raised(96,format($s$select public.complete_delivery_with_code(core_test.id(8613),%L,%L,'5678')$s$,
   core_test.s('route_q'),core_test.s('qc2'))) = 'RPM_DELIVERY_CODE_NOT_REQUIRED');
select core_test.as_actor(95,$s$select public.set_delivery_code_required(core_test.id(125),true)$s$);

-- The store can still mark it "Entregue" in the panel (dead phone, customer without the code).
select core_test.check('the store marks qc2 delivered without the code',
 core_test.as_actor(95,format($s$select public.store_complete_delivery(core_test.id(125),core_test.id(8614),%L,%L)$s$,
   core_test.s('route_q'),core_test.s('qc2')))->>'outcome'='DELIVERED');
select core_test.check('the app''s order without the customer''s mobile completes with the plain swipe',
 core_test.as_actor(96,format($s$select public.complete_delivery(core_test.id(8615),%L,%L)$s$,
   core_test.s('route_q'),core_test.s('qc3')))->>'outcome'='DELIVERED');

-- ---------------------------------------------------------
-- Who may call
-- ---------------------------------------------------------
select core_test.check('the courier and the store call the commands; nobody reads the attempts or the code',
 has_function_privilege('authenticated','public.complete_delivery_with_code(uuid,uuid,uuid,text,double precision,double precision,double precision)','EXECUTE')
 and not has_function_privilege('anon','public.complete_delivery_with_code(uuid,uuid,uuid,text,double precision,double precision,double precision)','EXECUTE')
 and has_function_privilege('authenticated','public.complete_delivery(uuid,uuid,uuid,double precision,double precision,double precision,boolean)','EXECUTE')
 and not has_function_privilege('anon','public.complete_delivery(uuid,uuid,uuid,double precision,double precision,double precision,boolean)','EXECUTE')
 and not has_function_privilege('anon','public.set_delivery_code_required(uuid,boolean)','EXECUTE')
 and not has_function_privilege('authenticated','private.store_delivery_code(uuid)','EXECUTE')
 and not has_function_privilege('authenticated','private.complete_delivery_far(uuid,uuid,uuid,double precision,double precision,double precision,boolean)','EXECUTE')
 and not has_table_privilege('authenticated','private.store_delivery_codes','SELECT'));
