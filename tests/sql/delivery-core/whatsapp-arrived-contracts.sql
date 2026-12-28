-- Contracts for the WhatsApp "o motoboy chegou" (migration 20270105120000): the customer hears "está
-- chegando" or "chegou", never both. A fresh store (180), owner 180, courier 181 (couriers.id 481).
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(180,181) n;
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(180),'Synthetic Chegou','Rua Loja 80, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(180),core_test.id(180),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(481),core_test.id(181),'Moto Chegou','CHG1A80','Preta');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(581),core_test.id(180),core_test.id(481),'ACTIVE');

-- Six stops: 1 has no pin, 5 has no phone, the others have both.
select set_config('core.wc'||n,core_test.as_actor(180,format($s$select public.create_order(p_restaurant_id=>core_test.id(180),
 p_request_id=>core_test.id(%s),p_customer_name=>'Chegada %s',p_customer_phone=>%L,p_delivery_address=>'Rua Chegada %s',
 p_latitude=>%s,p_longitude=>%s)$s$,18000+n,n,'1195555180'||n,n,
 case n when 1 then 'null' else (-23.0100-n*0.01)::text end,case n when 1 then 'null' else '-46.8389' end))->>'deliveryId',false)
 from generate_series(1,6) n;
update public.orders set customer_phone=null, customer_contact='0800 555 0005'
 where client_request_id=core_test.id(18005);
select set_config('core.wc_shift',core_test.as_actor(181,$s$select public.request_shift(core_test.id(180))$s$)->>'shiftId',false);
select core_test.as_actor(180,format($s$select to_jsonb(public.review_shift(core_test.id(180),%L,true))$s$,core_test.s('wc_shift')));
select set_config('core.wc_route',core_test.as_actor(180,format(
 $s$select public.create_route(core_test.id(180),core_test.id(18010),%L,array[%L,%L,%L,%L,%L,%L]::uuid[])$s$,core_test.s('wc_shift'),
 core_test.s('wc1'),core_test.s('wc2'),core_test.s('wc3'),core_test.s('wc4'),core_test.s('wc5'),core_test.s('wc6')))->>'routeId',false);
select core_test.as_actor(180,format($s$select public.release_route_pickup(core_test.id(180),%L,1)$s$,core_test.s('wc_route')));
select core_test.as_actor(181,format($s$select public.start_route(%L,1)$s$,core_test.s('wc_route')));

-- "saiu" is out of the way, so each claim below brings only the arrival's message.
create function core_test.wc_claim() returns jsonb language sql as $$
 select public.claim_route_notifications(core_test.id(181),core_test.s('wc_route'))
$$;
create function core_test.wc_arrive(n integer) returns jsonb language sql as $$
 select core_test.as_actor(181,format($s$select public.mark_arrived_at_customer(%L,%L)$s$,core_test.s('wc_route'),core_test.s('wc'||n)))
$$;
create function core_test.wc_deliver(n integer) returns jsonb language sql as $$
 select core_test.as_actor(181,format($s$select public.complete_delivery(core_test.id(%s),%L,%L)$s$,18020+n,
  core_test.s('wc_route'),core_test.s('wc'||n)))
$$;
-- About 300 m from the pin of stop n.
create function core_test.wc_near(n integer) returns jsonb language sql as $$
 select core_test.as_actor(181,format($s$select to_jsonb(public.record_courier_locations(%L,jsonb_build_array(jsonb_build_object(
  'latitude',%s,'longitude',-46.8389,'accuracy',8,'recordedAt',clock_timestamp()+interval '%s seconds'))))$s$,
  core_test.s('wc_route'),-23.0100-n*0.01+0.0027,n))
$$;
-- The arrival's one row: status, tries and error.
create function core_test.wc_row(n integer) returns text language sql stable as $$
 select coalesce(string_agg(type::text||':'||status::text||':'||attempts||coalesce(':'||error_message,''),','),'')
  from public.delivery_notifications where delivery_id=core_test.s('wc'||n) and channel='WHATSAPP' and type<>'TRACKING_LINK'
$$;
select public.complete_notification((c->>'notificationId')::uuid,'SENT') from jsonb_array_elements(core_test.wc_claim()) c;

-- 1. No pin: the GPS never says "está chegando", so "Cheguei" says "chegou".
select core_test.check('nothing queued before the arrival',core_test.wc_row(1)='');
select core_test.wc_arrive(1);
select core_test.wc_arrive(1);
select set_config('core.wc_c1',core_test.wc_claim()::text,false);
select core_test.check('"Cheguei" sends "chegou" once, to the customer''s phone',
 jsonb_array_length(current_setting('core.wc_c1')::jsonb)=1
 and current_setting('core.wc_c1')::jsonb->0->>'type'='COURIER_ARRIVED'
 and current_setting('core.wc_c1')::jsonb->0->>'to'='+5511955551801'
 and current_setting('core.wc_c1')::jsonb->0->>'deliveryCode'='false');
select public.complete_notification((current_setting('core.wc_c1')::jsonb->0->>'notificationId')::uuid,'SENT');
select core_test.wc_arrive(1);
select core_test.check('repeating "Cheguei" sends nothing more',core_test.wc_claim()='[]'::jsonb and core_test.wc_row(1)='COURIER_NEARBY:SENT:1');
select core_test.wc_deliver(1);

-- 2. "Está chegando" still waiting at the arrival: one message, with the words of now.
select core_test.wc_near(2);
select core_test.check('300 m away "está chegando" waits',core_test.wc_row(2)='COURIER_NEARBY:PENDING:0');
select core_test.wc_arrive(2);
select core_test.check('one row, and it leaves as "chegou"',
 core_test.wc_row(2)='COURIER_NEARBY:PENDING:0'
 and (select array_agg(c->>'type')=array['COURIER_ARRIVED'] from jsonb_array_elements(core_test.wc_claim()) c));
select core_test.wc_deliver(2);

-- 3. "Está chegando" already sent: the arrival is silent. Being sent at that moment, too.
select core_test.wc_near(3);
select set_config('core.wc_c3',core_test.wc_claim()::text,false);
select core_test.check('on the way it leaves as "está chegando"',
 (select array_agg(c->>'type')=array['COURIER_NEARBY'] from jsonb_array_elements(current_setting('core.wc_c3')::jsonb) c));
select core_test.wc_arrive(3);
select core_test.check('arriving while it is being sent does not send another',core_test.wc_claim()='[]'::jsonb);
select public.complete_notification((current_setting('core.wc_c3')::jsonb->0->>'notificationId')::uuid,'SENT');
select core_test.check('sent: nothing after the arrival',core_test.wc_claim()='[]'::jsonb and core_test.wc_row(3)='COURIER_NEARBY:SENT:1');
select core_test.wc_deliver(3);

-- 4. "Está chegando" expired unsent (the phone had no signal): the arrival sends "chegou".
select core_test.wc_near(4);
update public.delivery_notifications set created_at=clock_timestamp()-interval '11 minutes'
 where delivery_id=core_test.s('wc4') and type='COURIER_NEARBY';
select core_test.check('late, "está chegando" is not sent',core_test.wc_claim()='[]'::jsonb);
select core_test.check('it closed as expired, never tried',core_test.wc_row(4)='COURIER_NEARBY:FAILED:0:EXPIRED');
select core_test.wc_arrive(4);
select core_test.check('and the arrival says "chegou"',
 (select array_agg(c->>'type')=array['COURIER_ARRIVED'] from jsonb_array_elements(core_test.wc_claim()) c));
select core_test.wc_deliver(4);

-- 5. No phone in the order: nothing to send.
select core_test.wc_arrive(5);
select core_test.check('an order without a phone queues nothing at the arrival',core_test.wc_claim()='[]'::jsonb and core_test.wc_row(5)='');
select core_test.wc_deliver(5);

-- 6. Refused (a phone without WhatsApp): the arrival does not insist.
select core_test.wc_near(6);
select public.complete_notification((c->>'notificationId')::uuid,'FAILED',null,'ORKESIO_not_on_whatsapp') from jsonb_array_elements(core_test.wc_claim()) c;
select core_test.wc_arrive(6);
select core_test.check('a refused number is not tried again',
 core_test.wc_claim()='[]'::jsonb and core_test.wc_row(6)='COURIER_NEARBY:FAILED:1:ORKESIO_not_on_whatsapp');
select core_test.wc_deliver(6);
select core_test.check('only the server claims and records the arrival',
 not has_function_privilege('authenticated','public.claim_route_notifications(uuid,uuid)','EXECUTE')
 and not has_function_privilege('authenticated','private.mark_delivery_arrived(uuid,text,timestamptz)','EXECUTE'));
