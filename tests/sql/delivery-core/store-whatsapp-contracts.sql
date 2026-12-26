-- Contracts for the store's own WhatsApp (migration 20270102120000). Store A (101): owner 1,
-- operator 2, inactive owner 3; store B (102): owner 4. route_w3 of courier 9 is store A's.
select core_test.act(2);
set role authenticated;
select core_test.check('no number linked: nothing to show, and the operator does not manage',
 public.get_store_whatsapp(core_test.id(101))='{"canManage":false,"link":null}'::jsonb);
select core_test.raises('the operator does not pause',
 $s$select public.set_store_whatsapp_paused(core_test.id(101),true)$s$,'RPM_MANAGER_REQUIRED');
select core_test.expect('nobody signed in reads the inboxes','select * from private.store_whatsapp','42501');
select core_test.expect('nor asks for the token',
 $s$select public.whatsapp_store_access(core_test.id(1),core_test.id(101))$s$,'42501');
select core_test.expect('nor opens a route''s inbox',
 $s$select public.open_route_whatsapp(core_test.id(9),core_test.s('route_w3'))$s$,'42501');
reset role;
select core_test.act(1);
set role authenticated;
select core_test.raises('nothing to pause yet',
 $s$select public.set_store_whatsapp_paused(core_test.id(101),true)$s$,'RPM_WHATSAPP_NOT_FOUND');
reset role;
select core_test.check('another store reads nothing of this one',
 core_test.try_as(4,$s$select public.get_store_whatsapp(core_test.id(101))$s$) is distinct from 'ok');

-- Linking (service_role: whatsapp-connect)
set role service_role;
select core_test.check('owner gets the store with no link yet',
 (select a->>'restaurantName'='Synthetic A' and (a->>'canManage')::boolean and a->'link'='null'::jsonb
  from public.whatsapp_store_access(core_test.id(1),core_test.id(101)) a));
select core_test.check('operator may look, not manage',
 not (public.whatsapp_store_access(core_test.id(2),core_test.id(101))->>'canManage')::boolean);
select core_test.raises('an inactive member gets nothing',
 $s$select public.whatsapp_store_access(core_test.id(3),core_test.id(101))$s$,'RPM_STORE_NOT_FOUND');
select core_test.raises('nor the owner of another store',
 $s$select public.whatsapp_store_access(core_test.id(4),core_test.id(101))$s$,'RPM_STORE_NOT_FOUND');
select core_test.raises('an operator does not link',
 $s$select public.whatsapp_store_save(core_test.id(2),core_test.id(101),'rinbox1','token-one-1')$s$,'RPM_MANAGER_REQUIRED');
select core_test.check('the inbox is kept',
 public.whatsapp_store_save(core_test.id(1),core_test.id(101),'rinbox1','token-one-1')->>'inboxId'='rinbox1');
select core_test.check('a second click gets the first inbox back',
 public.whatsapp_store_save(core_test.id(1),core_test.id(101),'rinbox2','token-two-2')
  ='{"inboxId":"rinbox1","token":"token-one-1"}'::jsonb);
select core_test.check('while the code was not read, the route keeps using what it used',
 public.open_route_whatsapp(core_test.id(9),core_test.s('route_w3')) is null);
select core_test.check('the state of an inbox that is not the store''s changes nothing',
 not public.whatsapp_store_status(core_test.id(101),'rinbox2','CONNECTED'));
select core_test.raises('unknown state',
 $s$select public.whatsapp_store_status(core_test.id(101),'rinbox1','MAYBE')$s$,'RPM_WHATSAPP_FIELDS');
select core_test.check('the phone confirmed',
 public.whatsapp_store_status(core_test.id(101),'rinbox1','CONNECTED','+55 11 91234-5678','Pizzaria A'));
reset role;

-- A message waiting on the route
delete from public.delivery_notifications where delivery_id=core_test.s('t3') and channel='WHATSAPP';
insert into public.delivery_notifications(restaurant_id,delivery_id,channel,type,destination,provider,status)
 values (core_test.id(101),core_test.s('t3'),'WHATSAPP','TRACKING_LINK','+5511988887777','meta_cloud','PENDING');
set role service_role;
select core_test.raises('another courier does not open the route',
 $s$select public.open_route_whatsapp(core_test.id(13),core_test.s('route_w3'))$s$,'RPM_ROUTE_NOT_FOUND');
select core_test.raises('nor does another store',
 $s$select public.open_route_whatsapp(core_test.id(4),core_test.s('route_w3'))$s$,'RPM_ROUTE_NOT_FOUND');
select core_test.check('the courier''s call finds the store''s inbox and what waits',
 (select w->>'inboxId'='rinbox1' and w->>'token'='token-one-1' and w->>'status'='CONNECTED'
   and w->>'restaurantId'=core_test.id(101)::text and not (w->>'paused')::boolean and (w->>'waiting')::integer>=1
  from public.open_route_whatsapp(core_test.id(9),core_test.s('route_w3')) w));
select core_test.check('and the queue hands it out as always',
 exists (select 1 from jsonb_array_elements(public.claim_route_notifications(core_test.id(9),core_test.s('route_w3'))) c
  where c->>'to'='+5511988887777'));
reset role;
select core_test.check('marked as sent through the store''s number',
 (select provider='orkesio' from public.delivery_notifications where delivery_id=core_test.s('t3') and channel='WHATSAPP'));
update public.delivery_notifications set status='SENT',sent_at=clock_timestamp()
 where delivery_id=core_test.s('t3') and channel='WHATSAPP';

select core_test.act(1);
set role authenticated;
select core_test.check('the store sees its number and what went out, never the token',
 (select l->>'status'='CONNECTED' and l->>'phone'='5511912345678' and l->>'profileName'='Pizzaria A'
   and (l->>'sent24h')::integer=1 and (l->>'failed24h')::integer=0 and l->>'lastSentAt' is not null
   and l->>'connectedAt' is not null and not l ? 'token' and not l ? 'inboxId'
  from (select public.get_store_whatsapp(core_test.id(101))->'link' l) x));
select core_test.check('the owner pauses',public.set_store_whatsapp_paused(core_test.id(101),true));
reset role;
update public.delivery_notifications set status='PENDING',provider='meta_cloud'
 where delivery_id=core_test.s('t3') and channel='WHATSAPP';
set role service_role;
select core_test.check('paused: the route still knows, so no other number writes to the customer',
 (public.open_route_whatsapp(core_test.id(9),core_test.s('route_w3'))->>'paused')::boolean);
select public.whatsapp_store_status(core_test.id(101),'rinbox1','DISCONNECTED',p_reason=>'logged_out');
reset role;
select core_test.check('paused messages are not marked',
 (select provider='meta_cloud' from public.delivery_notifications where delivery_id=core_test.s('t3') and channel='WHATSAPP'));
select core_test.act(1);
set role authenticated;
select core_test.check('off, with the reason and the number it had',
 (select l->>'status'='DISCONNECTED' and l->>'reason'='logged_out' and l->>'phone'='5511912345678'
  from (select public.get_store_whatsapp(core_test.id(101))->'link' l) x));
reset role;
set role service_role;
select core_test.raises('an operator does not unlink',
 $s$select public.whatsapp_store_remove(core_test.id(2),core_test.id(101))$s$,'RPM_MANAGER_REQUIRED');
select core_test.check('the owner unlinks',public.whatsapp_store_remove(core_test.id(1),core_test.id(101)));
select core_test.check('and the route goes back to what it used',
 public.open_route_whatsapp(core_test.id(9),core_test.s('route_w3')) is null);
reset role;
