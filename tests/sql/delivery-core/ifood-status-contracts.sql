-- Contracts for the iFood status outbox (migration 20261211120000).
-- A fresh store I (111) with a pin, owner 70, courier 71 (couriers.id 271). Outsider: owner B (4).
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(70,71) n;
update public.profiles set phone='+5511912340071' where id=core_test.id(71);
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(111),'Synthetic I','Rua Loja 11, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(111),core_test.id(70),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(271),core_test.id(71),'Moto I','III1I11','Vermelha');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(371),core_test.id(111),core_test.id(271),'ACTIVE');

-- Two iFood orders (A, B) and one typed in the panel (P), all on one route.
select set_config('core.ia',core_test.as_actor(70,format($s$select public.import_order(p_restaurant_id=>core_test.id(111),
 p_source=>'IFOOD',p_external_id=>'ifood-a',p_customer_name=>'Cliente iFood A',p_customer_phone=>null,
 p_delivery_address=>'Rua iFood 1',p_source_app=>'iFood',p_latitude=>-23.0148,p_longitude=>-46.8389,
 p_customer_contact=>'0800 123 4567')$s$))->>'deliveryId',false);
select set_config('core.ib',core_test.as_actor(70,format($s$select public.import_order(p_restaurant_id=>core_test.id(111),
 p_source=>'IFOOD',p_external_id=>'ifood-b',p_customer_name=>'Cliente iFood B',p_customer_phone=>null,
 p_delivery_address=>'Rua iFood 2',p_source_app=>'iFood',p_latitude=>-23.0150,p_longitude=>-46.8391,
 p_customer_contact=>'0800 123 4567')$s$))->>'deliveryId',false);
select set_config('core.ip',core_test.as_actor(70,$s$select public.create_order(p_restaurant_id=>core_test.id(111),
 p_request_id=>core_test.id(9930),p_customer_name=>'Cliente Painel',p_customer_phone=>'11955551930',
 p_delivery_address=>'Rua Painel 3',p_latitude=>-23.0152,p_longitude=>-46.8393,p_address_provider=>'mapbox',
 p_address_provider_id=>'addr_ifood_p')$s$)->>'deliveryId',false);

select set_config('core.shift_i',core_test.as_actor(71,$s$select public.request_shift(core_test.id(111))$s$)->>'shiftId',false);
select core_test.as_actor(70,format($s$select to_jsonb(public.review_shift(core_test.id(111),%L,true))$s$,core_test.s('shift_i')));
select set_config('core.route_i',core_test.as_actor(70,format(
 $s$select public.create_route(core_test.id(111),core_test.id(9931),%L,array[%L,%L,%L]::uuid[])$s$,
 core_test.s('shift_i'),core_test.s('ia'),core_test.s('ib'),core_test.s('ip')))->>'routeId',false);
select core_test.as_actor(70,format($s$select public.release_route_pickup(core_test.id(111),%L,1)$s$,core_test.s('route_i')));

select core_test.check('nothing is told to iFood before the route leaves (the courier may still change)',
 not exists (select 1 from private.ifood_order_actions where restaurant_id=core_test.id(111)));

select core_test.as_actor(71,format($s$select public.start_route(%L,1)$s$,core_test.s('route_i')));
select core_test.check('the route left: steps 1-4 for each iFood order, none for the panel order',
 (select count(*)=8 and bool_and(status='PENDING') and count(distinct delivery_id)=2
   from private.ifood_order_actions where restaurant_id=core_test.id(111))
 and not exists (select 1 from private.ifood_order_actions where delivery_id=core_test.s('ip')));

-- ---------------------------------------------------------
-- Send in order (service_role: the Edge Function)
-- ---------------------------------------------------------
set role service_role;
select set_config('core.ic1',public.claim_ifood_actions(core_test.id(70),core_test.id(111))::text,false);
reset role;
select core_test.check('first the courier: assignDriver for each order, with name, mobile and vehicle',
 jsonb_array_length(current_setting('core.ic1')::jsonb)=2
 and (select bool_and(c->>'action'='assignDriver' and c->'worker'->>'name'='Synthetic 71'
     and c->'worker'->>'phone'='+5511912340071' and c->'worker'->>'vehicle'='MOTORCYCLE')
   from jsonb_array_elements(current_setting('core.ic1')::jsonb) c)
 and (select array_agg(c->>'orderId' order by c->>'orderId') from jsonb_array_elements(current_setting('core.ic1')::jsonb) c)
   = array['ifood-a','ifood-b']);
select set_config('core.ia1',(select c->>'actionId' from jsonb_array_elements(current_setting('core.ic1')::jsonb) c where c->>'orderId'='ifood-a'),false);
select set_config('core.ib1',(select c->>'actionId' from jsonb_array_elements(current_setting('core.ic1')::jsonb) c where c->>'orderId'='ifood-b'),false);

set role service_role;
select core_test.check('a second call meanwhile gets nothing: reserved, and the next steps wait their turn',
 public.claim_ifood_actions(core_test.id(70),core_test.id(111))='[]'::jsonb);
select core_test.check('iFood accepted A''s courier',
 public.complete_ifood_action(core_test.s('ia1')::uuid,'SENT')='SENT');
select core_test.check('B''s courier was refused for good',
 public.complete_ifood_action(core_test.s('ib1')::uuid,'FAILED','HTTP 400')='FAILED');
select core_test.check('a finished step is not finished again',
 public.complete_ifood_action(core_test.s('ia1')::uuid,'FAILED') is null);
select set_config('core.ic2',public.claim_ifood_actions(core_test.id(70),core_test.id(111))::text,false);
reset role;
select core_test.check('A goes on to goingToOrigin (no courier data); B stops: its later steps fail',
 jsonb_array_length(current_setting('core.ic2')::jsonb)=1
 and current_setting('core.ic2')::jsonb->0->>'action'='goingToOrigin'
 and current_setting('core.ic2')::jsonb->0->>'orderId'='ifood-a'
 and current_setting('core.ic2')::jsonb->0->'worker'='null'::jsonb
 and (select count(*)=3 and bool_and(status='FAILED' and error_message='PREVIOUS_FAILED')
   from private.ifood_order_actions where delivery_id=core_test.s('ib') and step>1));

-- The store's board says how far iFood accepted each order (not the panel order, which has no steps).
select core_test.check('board: A accepted up to the courier, more waiting; B refused at the courier; nothing for the panel order',
 (select jsonb_array_length(b.p)=2
   and exists (select 1 from jsonb_array_elements(b.p) x where (x->>'deliveryId')::uuid=core_test.s('ia')::uuid
     and (x->>'sent')::int=1 and x->'failedStep'='null'::jsonb and (x->>'pending')::boolean)
   and exists (select 1 from jsonb_array_elements(b.p) x where (x->>'deliveryId')::uuid=core_test.s('ib')::uuid
     and (x->>'sent')::int=0 and (x->>'failedStep')::int=1 and not (x->>'pending')::boolean) from (select core_test.as_actor(70,$s$select public.get_operations_board(core_test.id(111))$s$)->'ifoodProgress' p) b));

-- A busy iFood (429): tried again on the next call.
set role service_role;
select core_test.check('a retry goes back to the queue',
 public.complete_ifood_action((current_setting('core.ic2')::jsonb->0->>'actionId')::uuid,'RETRY','HTTP 429')='PENDING');
select set_config('core.ic3',public.claim_ifood_actions(core_test.id(70),core_test.id(111))::text,false);
select core_test.check('the same step comes back, second try',
 current_setting('core.ic3')::jsonb->0->>'action'='goingToOrigin');
select public.complete_ifood_action((current_setting('core.ic3')::jsonb->0->>'actionId')::uuid,'SENT');
select public.complete_ifood_action((public.claim_ifood_actions(core_test.id(70),core_test.id(111))->0->>'actionId')::uuid,'SENT');
select set_config('core.ic4',public.claim_ifood_actions(core_test.id(70),core_test.id(111))::text,false);
select public.complete_ifood_action((current_setting('core.ic4')::jsonb->0->>'actionId')::uuid,'SENT');
select core_test.check('then dispatch, and nothing more until the courier reaches the customer',
 current_setting('core.ic4')::jsonb->0->>'action'='dispatch'
 and public.claim_ifood_actions(core_test.id(70),core_test.id(111))='[]'::jsonb);
reset role;
select core_test.check('A''s steps 1-4 are sent, in order, the second one after two tries',
 (select array_agg(action order by sent_at, step) from private.ifood_order_actions
   where delivery_id=core_test.s('ia') and status='SENT')
   = array['assignDriver','goingToOrigin','arrivedAtOrigin','dispatch']
 and (select attempts from private.ifood_order_actions where delivery_id=core_test.s('ia') and action='goingToOrigin')=2);
select core_test.check('board: A is on the way for iFood (step 4), nothing waiting',
 (select exists (select 1 from jsonb_array_elements(b.p) x where (x->>'deliveryId')::uuid=core_test.s('ia')::uuid
     and (x->>'sent')::int=4 and x->'failedStep'='null'::jsonb and not (x->>'pending')::boolean) from (select core_test.as_actor(70,$s$select public.get_operations_board(core_test.id(111))$s$)->'ifoodProgress' p) b));

-- ---------------------------------------------------------
-- At the customer's door
-- ---------------------------------------------------------
-- "Cheguei" (migration 20261222120100): iFood hears it at the door, before the delivery.
select core_test.as_actor(71,format($s$select public.mark_arrived_at_customer(%L,%L)$s$,
 core_test.s('route_i'),core_test.s('ia')));
set role service_role;
select set_config('core.ic5',public.claim_ifood_actions(core_test.id(70),core_test.id(111))::text,false);
reset role;
select core_test.check('arrived at the door: arrivedAtDestination for A, before the delivery',
 jsonb_array_length(current_setting('core.ic5')::jsonb)=1
 and current_setting('core.ic5')::jsonb->0->>'action'='arrivedAtDestination'
 and current_setting('core.ic5')::jsonb->0->>'orderId'='ifood-a'
 and (select status='NEXT' from public.deliveries where id=core_test.s('ia')));
select core_test.as_actor(71,format($s$select public.complete_delivery(core_test.id(9932),%L,%L,-23.0148,-46.8389,8)$s$,
 core_test.s('route_i'),core_test.s('ia')));
select core_test.check('delivered afterwards: step 5 is not queued twice',
 (select count(*)=1 from private.ifood_order_actions where delivery_id=core_test.s('ia') and action='arrivedAtDestination'));

-- A step reserved by a call that died is free again after 2 minutes; one waiting 6 hours is given up.
update private.ifood_order_actions set claimed_until=clock_timestamp()-interval '1 second'
 where id=(current_setting('core.ic5')::jsonb->0->>'actionId')::uuid;
set role service_role;
select core_test.check('a reservation that expired is claimed again',
 public.claim_ifood_actions(core_test.id(70),core_test.id(111))->0->>'action'='arrivedAtDestination');
reset role;
update private.ifood_order_actions set claimed_until=clock_timestamp()-interval '1 second',
 created_at=clock_timestamp()-interval '7 hours'
 where id=(current_setting('core.ic5')::jsonb->0->>'actionId')::uuid;
set role service_role;
select core_test.check('after 6 hours it is late: given up, not sent',
 public.claim_ifood_actions(core_test.id(70),core_test.id(111))='[]'::jsonb);
reset role;
select core_test.check('and recorded as EXPIRED',
 (select status='FAILED' and error_message='EXPIRED' from private.ifood_order_actions
   where id=(current_setting('core.ic5')::jsonb->0->>'actionId')::uuid));
select core_test.check('board: A''s arrival was given up, so the store sees it refused at step 5',
 (select exists (select 1 from jsonb_array_elements(b.p) x where (x->>'deliveryId')::uuid=core_test.s('ia')::uuid
     and (x->>'sent')::int=4 and (x->>'failedStep')::int=5 and not (x->>'pending')::boolean) from (select core_test.as_actor(70,$s$select public.get_operations_board(core_test.id(111))$s$)->'ifoodProgress' p) b));

-- ---------------------------------------------------------
-- Who may send
-- ---------------------------------------------------------
set role service_role;
select core_test.raises('the owner of another store cannot send store I''s steps',
 $s$select public.claim_ifood_actions(core_test.id(4),core_test.id(111))$s$,'RPM_STORE_NOT_FOUND');
select core_test.raises('nor the courier (the store''s panel sends them)',
 $s$select public.claim_ifood_actions(core_test.id(71),core_test.id(111))$s$,'RPM_STORE_NOT_FOUND');
select core_test.raises('an unknown outcome is refused',
 $s$select public.complete_ifood_action(gen_random_uuid(),'MAYBE')$s$,'RPM_IFOOD_FIELDS');
reset role;
select core_test.check('only the Edge Function claims and completes',
 not has_function_privilege('authenticated','public.claim_ifood_actions(uuid,uuid)','EXECUTE')
 and not has_function_privilege('anon','public.claim_ifood_actions(uuid,uuid)','EXECUTE')
 and not has_function_privilege('authenticated','public.complete_ifood_action(uuid,text,text)','EXECUTE')
 and has_function_privilege('service_role','public.complete_ifood_action(uuid,text,text)','EXECUTE'));
select core_test.check('nobody reads the outbox through the API (it has the courier''s mobile on the way out)',
 not has_table_privilege('authenticated','private.ifood_order_actions','SELECT')
 and not has_table_privilege('anon','private.ifood_order_actions','SELECT'));
