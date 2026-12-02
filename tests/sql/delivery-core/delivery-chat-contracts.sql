-- Contracts for the courier ↔ customer chat (migrations 20261220120000 and 20261220120100). A fresh
-- store M (121) with a pin: owner 89, courier 90 (couriers.id 490). The outsider (8) and owner B (4)
-- are not members of M. Helpers: core_test.try_as (courier-card), core_test.raised (distance),
-- core_test.anon, core_test.token, core_test.subscribe and core_test.pushes (push).
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(89,90) n;
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(121),'Synthetic M','Rua Loja 15, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(121),core_test.id(89),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(490),core_test.id(90),'Moto M','MMM9M90','Preta');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(590),core_test.id(121),core_test.id(490),'ACTIVE');
select set_config('core.shift_m',core_test.as_actor(90,$s$select public.request_shift(core_test.id(121))$s$)->>'shiftId',false);
select core_test.as_actor(89,format($s$select to_jsonb(public.review_shift(core_test.id(121),%L,true))$s$,core_test.s('shift_m')));
select core_test.as_actor(90,'select public.arrive_for_shift(-23.0060,-46.8389,12,false)');

-- dc1: the store's own order; dc2: an iFood order.
select set_config('core.dc'||n,core_test.as_actor(89,format($s$select public.create_order(p_restaurant_id=>core_test.id(121),
 p_request_id=>core_test.id(%s),p_customer_name=>'Conversa %s',p_customer_phone=>'1195555198%s',
 p_delivery_address=>'Rua Conversa %s',p_latitude=>-23.0148,p_longitude=>-46.8389)$s$,9650+n,n,n,n))->>'deliveryId',false)
 from generate_series(1,2) n;
update public.orders set source='IFOOD', external_id='ifood-chat-2'
 where id=(select order_id from public.deliveries where id=core_test.s('dc2'));

create function core_test.chat(k text) returns jsonb language sql as $$
 select core_test.anon(format('select public.get_tracking_chat(%L)::text',core_test.token(k)))::jsonb
$$;
create function core_test.say(k text, body text, n integer) returns text language sql as $$
 select core_test.anon(format('select public.send_tracking_message(%L,%L,core_test.id(%s))::text',core_test.token(k),body,n))
$$;
create function core_test.tracking_chat(k text) returns jsonb language sql as $$
 select core_test.anon(format('select public.get_tracking(%L)::text',core_test.token(k)))::jsonb->'chat'
$$;

-- ---------------------------------------------------------
-- Before the order leaves: no conversation yet
-- ---------------------------------------------------------
select core_test.check('in the kitchen the page shows no chat, and the customer cannot write yet',
 core_test.tracking_chat('dc1') = 'null'::jsonb
 and core_test.say('dc1','Oi',9660) = 'RPM_CHAT_CLOSED'
 and (core_test.chat('dc1')->>'open')::boolean = false);

select set_config('core.route_m',core_test.as_actor(89,format(
 $s$select public.create_route(core_test.id(121),core_test.id(9661),%L,array[%L]::uuid[])$s$,
 core_test.s('shift_m'),core_test.s('dc1')))->>'routeId',false);
select core_test.as_actor(89,format($s$select public.release_route_pickup(core_test.id(121),%L,1)$s$,core_test.s('route_m')));
select core_test.as_actor(90,format($s$select public.start_route(%L,1)$s$,core_test.s('route_m')));

-- ---------------------------------------------------------
-- On the street: the customer writes, the courier reads
-- ---------------------------------------------------------
select core_test.check('on the street the courier home offers the chat on the stop, nothing new yet',
 (select (c->>'unread')::int = 0 and (c->>'open')::boolean and c->'lastId' = 'null'::jsonb
  from jsonb_array_elements(core_test.as_actor(90,$s$select public.get_courier_home()$s$)->'customerChats') c
  where c->>'deliveryId' = core_test.s('dc1')::text)
 and jsonb_array_length(core_test.as_actor(90,$s$select public.get_courier_home()$s$)->'customerChats') = 1);
select core_test.check('on the street the page shows the chat, with the courier''s first name',
 (core_test.tracking_chat('dc1')->>'open')::boolean
 and (core_test.tracking_chat('dc1')->>'unread')::int = 0
 and core_test.tracking_chat('dc1')->>'courierName' = 'Synthetic');
select set_config('core.dm1',core_test.say('dc1','  Estou descendo  ',9662),false);
select core_test.check('the customer sends: trimmed, from the customer, not seen yet; sent twice, saved once',
 current_setting('core.dm1')::jsonb->>'body' = 'Estou descendo'
 and current_setting('core.dm1')::jsonb->>'from' = 'CUSTOMER'
 and current_setting('core.dm1')::jsonb->'readAt' = 'null'::jsonb
 and core_test.say('dc1','Estou descendo',9662)::jsonb->>'id' = current_setting('core.dm1')::jsonb->>'id'
 and (select count(*)=1 from public.delivery_messages where delivery_id=core_test.s('dc1')));
select core_test.check('the customer''s view: no names of their own, the store''s name',
 core_test.chat('dc1')->>'side' = 'CUSTOMER'
 and core_test.chat('dc1')->'customerName' = 'null'::jsonb
 and core_test.chat('dc1')->>'storeName' = 'Synthetic M'
 and jsonb_array_length(core_test.chat('dc1')->'messages') = 1);

select core_test.check('the courier home lists it: one unread, the newest customer message',
 (select (c->>'unread')::int = 1 and c->>'lastBody' = 'Estou descendo' and (c->>'open')::boolean
    and c->>'lastId' = current_setting('core.dm1')::jsonb->>'id' and c->>'deliveryId' = core_test.s('dc1')::text
  from jsonb_array_elements(core_test.as_actor(90,$s$select public.get_courier_home()$s$)->'customerChats') c)
 and core_test.as_actor(90,$s$select public.get_courier_home()$s$) ? 'chat');
select core_test.check('the board lists it for the store to read',
 (select c->>'customerName' = 'Conversa 1' and (c->>'count')::int = 1 and c->>'lastFrom' = 'CUSTOMER'
    and c->>'courierName' = 'Synthetic' and (c->>'open')::boolean
  from jsonb_array_elements(core_test.as_actor(89,$s$select public.get_operations_board(core_test.id(121))$s$)->'customerChats') c));
select core_test.check('the courier sees one unread and the customer''s name',
 (core_test.as_actor(90,format($s$select public.get_delivery_chat(%L)$s$,core_test.s('dc1')))->>'unread')::int = 1
 and core_test.as_actor(90,format($s$select public.get_delivery_chat(%L)$s$,core_test.s('dc1')))->>'customerName' = 'Conversa 1'
 and core_test.as_actor(90,format($s$select public.get_delivery_chat(%L)$s$,core_test.s('dc1')))->>'side' = 'COURIER');
select core_test.check('the store reading it marks nothing; the courier reading it marks it seen',
 core_test.as_actor(89,format($s$select to_jsonb(public.mark_delivery_chat_read(%L))$s$,core_test.s('dc1')))::text = '0'
 and core_test.as_actor(90,format($s$select to_jsonb(public.mark_delivery_chat_read(%L))$s$,core_test.s('dc1')))::text = '1'
 and (core_test.chat('dc1')->'messages'->0->>'readAt') is not null);

-- ---------------------------------------------------------
-- The courier answers: the customer's browser rings
-- ---------------------------------------------------------
select core_test.subscribe('dc1','https://fcm.googleapis.com/fcm/send/chat-m:XYZ');
-- The status pushes so far went out (or nobody asked): start from a clean outbox.
update public.delivery_notifications set status='SENT' where delivery_id=core_test.s('dc1') and channel='PUSH';
select core_test.as_actor(90,format($s$select public.send_delivery_message(%L,'Cheguei',core_test.id(9663))$s$,core_test.s('dc1')));
select core_test.check('a courier message queues the customer''s notification',
 core_test.pushes('dc1') ~ 'COURIER_MESSAGE:PENDING');
select private.queue_push(core_test.s('dc1'),core_test.id(121),'COURIER_NEARBY');
select core_test.check('a status push does not cancel the message waiting to go',
 core_test.pushes('dc1') ~ 'COURIER_MESSAGE:PENDING' and core_test.pushes('dc1') ~ 'COURIER_NEARBY:PENDING');
select set_config('core.claim_m',public.claim_route_push(core_test.id(90),core_test.s('route_m'))::text,false);
select core_test.check('the claim carries the message text for the notification',
 (select i->>'message' = 'Cheguei' from jsonb_array_elements(current_setting('core.claim_m')::jsonb) i
   where i->>'type' = 'COURIER_MESSAGE')
 and (select i->'message' = 'null'::jsonb from jsonb_array_elements(current_setting('core.claim_m')::jsonb) i
   where i->>'type' = 'COURIER_NEARBY'));
select public.complete_notification((i->>'notificationId')::uuid,'SENT')
 from jsonb_array_elements(current_setting('core.claim_m')::jsonb) i;
select core_test.as_actor(90,format($s$select public.send_delivery_message(%L,'Pode descer?',core_test.id(9664))$s$,core_test.s('dc1')));
select core_test.check('the next message arms the notification again, with the new text',
 (select status='PENDING' and attempts=0 and claimed_at is null from public.delivery_notifications
   where delivery_id=core_test.s('dc1') and channel='PUSH' and type='COURIER_MESSAGE')
 and (select i->>'message' = 'Pode descer?' from jsonb_array_elements(public.claim_route_push(core_test.id(90),core_test.s('route_m'))) i
   where i->>'type' = 'COURIER_MESSAGE'));
select core_test.check('the page says two courier messages are new; opening the chat sees them',
 (core_test.tracking_chat('dc1')->>'unread')::int = 2
 and core_test.anon(format('select public.mark_tracking_chat_read(%L)::text',core_test.token('dc1'))) = '2'
 and (core_test.tracking_chat('dc1')->>'unread')::int = 0
 and (core_test.as_actor(90,format($s$select public.get_delivery_chat(%L)$s$,core_test.s('dc1')))->'messages'->2->>'readAt') is not null);

-- ---------------------------------------------------------
-- Who may
-- ---------------------------------------------------------
select core_test.check('the store only reads; outsiders and another store are refused; bad messages too',
 core_test.try_as(89,format($s$select public.send_delivery_message(%L,'oi',core_test.id(9665))$s$,core_test.s('dc1')))='42501'
 and core_test.try_as(89,format($s$select public.get_delivery_chat(%L)$s$,core_test.s('dc1')))='ok'
 and core_test.try_as(8,format($s$select public.get_delivery_chat(%L)$s$,core_test.s('dc1')))='42501'
 and core_test.try_as(4,format($s$select public.send_delivery_message(%L,'oi',core_test.id(9666))$s$,core_test.s('dc1')))='42501'
 and core_test.try_as(90,format($s$select public.send_delivery_message(%L,'   ',core_test.id(9667))$s$,core_test.s('dc1')))='22023'
 and core_test.try_as(90,format($s$select public.send_delivery_message(%L,repeat('a',501),core_test.id(9668))$s$,core_test.s('dc1')))='22023'
 and core_test.try_as(90,$s$select public.get_delivery_chat(core_test.id(9999))$s$)='42501'
 and core_test.say('dc1','   ',9669) = 'RPM_CHAT_MESSAGE_INVALID'
 and core_test.anon($s$select public.send_tracking_message(gen_random_uuid(),'oi',gen_random_uuid())::text$s$) = 'RPM_TRACKING_NOT_FOUND'
 and core_test.anon($s$select public.get_tracking_chat(gen_random_uuid())::text$s$) = 'RPM_TRACKING_NOT_FOUND');
select core_test.check('nobody reads the table directly; the page has only its token functions',
 not has_table_privilege('authenticated','public.delivery_messages','SELECT')
 and not has_table_privilege('anon','public.delivery_messages','SELECT')
 and not has_function_privilege('anon','public.send_delivery_message(uuid,text,uuid)','EXECUTE')
 and not has_function_privilege('anon','public.get_delivery_chat(uuid)','EXECUTE')
 and not has_function_privilege('anon','public.mark_delivery_chat_read(uuid)','EXECUTE')
 and has_function_privilege('anon','public.get_tracking_chat(uuid)','EXECUTE')
 and has_function_privilege('anon','public.send_tracking_message(uuid,text,uuid)','EXECUTE')
 and has_function_privilege('anon','public.mark_tracking_chat_read(uuid)','EXECUTE')
 and has_function_privilege('anon','public.get_tracking(uuid)','EXECUTE')
 and not has_function_privilege('anon','public.claim_route_push(uuid,uuid)','EXECUTE')
 and not has_function_privilege('authenticated','public.claim_route_push(uuid,uuid)','EXECUTE')
 and (select bool_and(prosecdef and proconfig=array['search_path=""']) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname in ('get_tracking_chat','send_tracking_message','mark_tracking_chat_read',
     'send_delivery_message','get_delivery_chat','mark_delivery_chat_read','get_tracking')));
select core_test.check('an iFood order has no chat',
 core_test.tracking_chat('dc2') = 'null'::jsonb
 and core_test.chat('dc2') is null
 and core_test.say('dc2','Oi',9670) = 'RPM_CHAT_CLOSED');

-- ---------------------------------------------------------
-- Too fast, then delivered, then the close of the day
-- ---------------------------------------------------------
select core_test.say('dc1','msg '||n,9670+n) from generate_series(1,9) n;
select core_test.check('more than 10 a minute from the customer is refused; the courier still writes',
 core_test.say('dc1','mais uma',9680) = 'RPM_CHAT_TOO_FAST'
 and core_test.try_as(90,format($s$select public.send_delivery_message(%L,'Já vou',core_test.id(9681))$s$,core_test.s('dc1')))='ok');

select core_test.as_actor(90,format($s$select public.complete_delivery(core_test.id(9682),%L,%L,-23.0148,-46.8389,8)$s$,
 core_test.s('route_m'),core_test.s('dc1')));
select core_test.check('delivered: nobody writes, both still read it',
 core_test.try_as(90,format($s$select public.send_delivery_message(%L,'oi',core_test.id(9683))$s$,core_test.s('dc1')))='55000'
 and (core_test.tracking_chat('dc1')->>'open')::boolean = false
 and (core_test.chat('dc1')->>'open')::boolean = false
 and jsonb_array_length(core_test.chat('dc1')->'messages') = 13);

select core_test.as_actor(89,$s$select public.close_store_day(core_test.id(121),core_test.id(9684))$s$);
select core_test.check('closing the day deletes the delivered order''s conversation',
 (select count(*)=0 from public.delivery_messages where delivery_id=core_test.s('dc1'))
 and jsonb_array_length(core_test.as_actor(89,$s$select public.get_operations_board(core_test.id(121))$s$)->'customerChats') = 0
 and core_test.tracking_chat('dc1') = 'null'::jsonb);
