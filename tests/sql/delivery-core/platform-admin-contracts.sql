-- Contracts for the platform admin (migration 20261231120000): approval, suspension, billing, reports, alerts.
-- 401 the platform admin, 402 a new owner, 403 another new owner with the same phone, 404 courier (couriers.id 1494).
insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n),case when n<>403 then now() end from generate_series(401,404) n;
insert into private.platform_admins(user_id) values (core_test.id(401));
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(1494),core_test.id(404),'Moto P','PPP9P94','Preta');

create function core_test.overview_store(p_store uuid) returns jsonb language sql as $$
 select s from jsonb_array_elements(core_test.as_actor(401,'select public.admin_overview()')->'stores') s
  where s->>'id' = p_store::text $$;

-- Stores that already existed
select core_test.check('every store has an account that matches is_active',
 (select bool_and((a.status='ACTIVE') = r.is_active) and count(*) = (select count(*) from public.restaurants)
  from public.restaurants r join private.store_accounts a on a.restaurant_id=r.id));
select core_test.check('an existing owner keeps the store',
 core_test.as_actor(1,'select public.get_my_access()') @> jsonb_build_object('admin',false,
  'store',jsonb_build_object('id',core_test.id(101),'status','ACTIVE')));

-- A new store waits
select set_config('core.new_store',core_test.as_actor(402,
 $s$select to_jsonb(public.create_restaurant('Pizzaria Nova','Rua Nova 1, Itatiba','11955550402',-23.0,-46.8,'mapbox','new_1'))$s$)#>>'{}',false);
select core_test.check('a new store is born waiting and inactive',
 (select a.status='PENDING' and not r.is_active from public.restaurants r join private.store_accounts a on a.restaurant_id=r.id
  where r.id=core_test.s('new_store')::uuid));
select core_test.check('its owner sees only its situation',
 core_test.as_actor(402,'select public.get_my_access()')->'store'->>'status'='PENDING'
 and core_test.as_actor(402,'select to_jsonb(count(*)) from public.restaurants')='0'::jsonb);
select core_test.check('a second waiting store is refused',
 core_test.raised(402,$s$select public.create_restaurant('Outra','Rua 2',null,-23.0,-46.8,'mapbox','new_2')$s$)='RPM_STORE_WAITING');

-- Every way in is closed: reads, orders, settings, invites, profile, integrations
do $$
declare v text := core_test.s('new_store'); q text;
begin
 foreach q in array array[
  'select public.get_operations_board(%L)','select public.get_route_settings(%L)',
  'select public.set_delivery_code_required(%L,true)','select public.create_courier_invite(%L)',
  'select public.get_store_integrations(%L)','select public.get_delivery_report(%L,7)','select public.get_day_close(%L)',
  'select public.create_order(p_restaurant_id=>%L,p_request_id=>gen_random_uuid(),p_customer_name=>''C'',p_customer_phone=>''11955550001'',p_delivery_address=>''Rua 1'')',
  'select public.update_restaurant_profile(%L,''Novo'','''')'] loop
  perform core_test.check('waiting store refused: '||split_part(split_part(q,'.',2),'(',1),
   core_test.raised(402,format(q,v)) in ('RPM_MEMBER_REQUIRED','RPM_MANAGER_REQUIRED','RPM_STORE_MANAGER_REQUIRED','RPM_STORE_NOT_FOUND'));
 end loop;
end $$;
select core_test.check('no webhook works for a waiting store', public.ifood_webhook_actor(core_test.s('new_store')::uuid) is null);

-- Only the admin
do $$
declare q text; n integer;
begin
 foreach n in array array[1,402,404] loop
  foreach q in array array['select public.admin_overview()',
   format('select to_jsonb(public.admin_review_store(%L,''APPROVE''))',core_test.s('new_store')),
   format('select to_jsonb(public.admin_set_store_billing(%L)::text)',core_test.s('new_store')),
   format('select to_jsonb(public.admin_mark_store_paid(%L,current_date))',core_test.s('new_store')),
   format('select to_jsonb(public.admin_save_store_note(%L,''x'')::text)',core_test.s('new_store')),
   'select to_jsonb(public.admin_resolve_feedback(gen_random_uuid(),true)::text)',
   'select public.admin_get_push(''x'')','select to_jsonb(public.admin_save_push(''x'',''x'',''x'',true,true)::text)'] loop
   perform core_test.check('user '||n||' is not the admin: '||split_part(split_part(q,'public.',2),'(',1),
    core_test.raised(n,q)='RPM_ADMIN_REQUIRED');
  end loop;
 end loop;
end $$;
select core_test.check('nobody reads the private tables or runs the outbox',
 not has_schema_privilege('anon','private','usage')
 and not has_table_privilege('authenticated','private.store_accounts','select')
 and not has_table_privilege('authenticated','private.feedback_reports','select')
 and not has_table_privilege('authenticated','private.platform_admins','insert')
 and not has_function_privilege('authenticated','public.claim_admin_alerts()','execute')
 and not has_function_privilege('authenticated','private.admin_stores()','execute')
 and not has_function_privilege('anon','public.admin_overview()','execute')
 and not has_function_privilege('anon','public.get_my_access()','execute')
 and not has_function_privilege('anon','public.submit_feedback(uuid,text,text,uuid,text)','execute'));

-- What the admin sees
select core_test.as_actor(403,$s$select to_jsonb(public.create_restaurant('teste','Rua X, BH','11955550402',-19.9,-43.9,'mapbox','new_3'))$s$);
select core_test.check('the waiting store with its contact, and the repeated phone',
 core_test.overview_store(core_test.s('new_store')::uuid) @> '{"status":"PENDING","ownerName":"Synthetic 402","ownerEmail":"core-402@fixture.invalid","emailConfirmed":true,"samePhone":"teste"}'
 and jsonb_array_length(core_test.overview_store(core_test.s('new_store')::uuid)->'days')=14);
select core_test.check('deliveries of the store are counted, as many as the attempts say',
 (select sum((s->>'last30')::int) from jsonb_array_elements(core_test.as_actor(401,'select public.admin_overview()')->'stores') s)
  = (select count(*) from public.delivery_attempts where outcome='DELIVERED' and reported_at > now()-interval '29 days'));
select core_test.check('no customer appears in the overview',
 not exists (select 1 from public.orders o where char_length(o.customer_name) > 6
  and position(o.customer_name in core_test.as_actor(401,'select public.admin_overview()')::text) > 0));

-- Approve with a trial
select core_test.check('wrong steps are refused',
 core_test.raised(401,format('select to_jsonb(public.admin_review_store(%L,''SUSPEND''))',core_test.s('new_store')))='RPM_STORE_STATE'
 and core_test.raised(401,format('select to_jsonb(public.admin_review_store(%L,null))',core_test.s('new_store')))='RPM_STORE_STATE'
 and core_test.raised(401,format('select to_jsonb(public.admin_review_store(%L,''APPROVE'',0))',core_test.s('new_store')))='RPM_ADMIN_FIELDS');
select core_test.as_actor(401,format('select to_jsonb(public.admin_review_store(%L,''APPROVE'',15))',core_test.s('new_store')));
select core_test.check('approved: the owner is in, with the trial set',
 core_test.as_actor(402,'select public.get_my_access()')->'store'->>'status'='ACTIVE'
 and core_test.as_actor(402,'select to_jsonb(count(*)) from public.restaurants')='1'::jsonb
 and (core_test.overview_store(core_test.s('new_store')::uuid)->>'trialEndsOn')::date
  = (now() at time zone 'America/Sao_Paulo')::date + 15);

-- Billing
select core_test.as_actor(401,format('select to_jsonb(public.admin_set_store_billing(%L,null,19900,date ''2027-01-31'')::text)',core_test.s('new_store')));
select core_test.as_actor(401,format('select to_jsonb(public.admin_mark_store_paid(%L,date ''2027-01-31''))',core_test.s('new_store')));
select core_test.check('paid: the next month is due once, and the trial ended',
 core_test.overview_store(core_test.s('new_store')::uuid) @> '{"dueOn":"2027-02-28","feeCents":19900,"trialEndsOn":null}'
 and core_test.raised(401,format('select to_jsonb(public.admin_mark_store_paid(%L,date ''2027-01-31''))',core_test.s('new_store')))='RPM_STORE_STATE');
select core_test.check('half a billing is refused',
 core_test.raised(401,format('select to_jsonb(public.admin_set_store_billing(%L,null,19900,null)::text)',core_test.s('new_store')))='RPM_ADMIN_FIELDS');

-- Suspend with a route already built: it leaves and finishes, nothing new comes in
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status)
 values (core_test.id(1594),core_test.s('new_store')::uuid,core_test.id(1494),'ACTIVE');
select set_config('core.adm_order',core_test.as_actor(402,format($s$select public.create_order(p_restaurant_id=>%L,
 p_request_id=>core_test.id(9401),p_customer_name=>'Cliente Painel',p_customer_phone=>'11955550001',
 p_delivery_address=>'Rua Um')$s$,core_test.s('new_store')))->>'deliveryId',false);
select set_config('core.adm_shift',core_test.as_actor(404,format('select public.request_shift(%L)',core_test.s('new_store')))->>'shiftId',false);
select core_test.as_actor(402,format('select to_jsonb(public.review_shift(%L,%L,true))',core_test.s('new_store'),core_test.s('adm_shift')));
select set_config('core.adm_route',core_test.as_actor(402,format('select public.create_route(%L,core_test.id(9402),%L,array[%L]::uuid[])',
 core_test.s('new_store'),core_test.s('adm_shift'),core_test.s('adm_order')))->>'routeId',false);
select core_test.as_actor(402,format('select public.release_route_pickup(%L,%L,1)',core_test.s('new_store'),core_test.s('adm_route')));
select core_test.check('an active store reads its courier''s contact',
 core_test.as_actor(402,format('select to_jsonb(count(*)) from public.couriers where id=%L',core_test.id(1494)))='1'::jsonb);
select core_test.check('the admin sees the route in progress before suspending',
 (core_test.overview_store(core_test.s('new_store')::uuid)->>'openRoutes')::int=1);
select core_test.as_actor(401,format('select to_jsonb(public.admin_review_store(%L,''SUSPEND'',null,''Mensalidade em aberto''))',core_test.s('new_store')));
select core_test.check('suspended: the panel closes and the owner sees why it is off, not the reason',
 core_test.as_actor(402,'select public.get_my_access()')->'store'->>'status'='SUSPENDED'
 and position('Mensalidade' in core_test.as_actor(402,'select public.get_my_access()')::text)=0
 and core_test.raised(402,format('select public.get_operations_board(%L)',core_test.s('new_store')))='RPM_MEMBER_REQUIRED'
 and core_test.as_actor(402,format('select to_jsonb(count(*)) from public.couriers where id=%L',core_test.id(1494)))='0'::jsonb);
select core_test.check('suspended: the courier''s app still shows the route and the shift',
 core_test.as_actor(404,'select public.get_courier_home()')->'route'->>'routeId'=core_test.s('adm_route')::text
 and core_test.as_actor(404,'select public.get_courier_home()')->'shift'->>'shiftId'=core_test.s('adm_shift')::text);
select core_test.as_actor(404,format('select public.start_route(%L,1)',core_test.s('adm_route')));
select core_test.as_actor(404,format('select public.complete_delivery(core_test.id(9403),%L,%L)',core_test.s('adm_route'),core_test.s('adm_order')));
select core_test.as_actor(404,format('select public.arrive_at_store(%L,-23.0,-46.8,10)',core_test.s('adm_route')));
select core_test.as_actor(404,format('select to_jsonb(public.end_shift(%L))',core_test.s('adm_shift')));
select core_test.check('the courier finished the route and the shift',
 (select status='DELIVERED' from public.deliveries where id=core_test.s('adm_order')::uuid)
 and (select status='ENDED' from public.courier_shifts where id=core_test.s('adm_shift')::uuid));
select core_test.check('no new shift in a suspended store',
 core_test.raised(404,format('select public.request_shift(%L)',core_test.s('new_store')))='RPM_COURIER_LINK_REQUIRED');
select core_test.as_actor(401,format('select to_jsonb(public.admin_review_store(%L,''REACTIVATE''))',core_test.s('new_store')));
select core_test.check('reactivated with everything it had, and the history kept',
 core_test.as_actor(402,format('select public.get_operations_board(%L)',core_test.s('new_store'))) is not null
 and (select array_agg(action order by id) from private.store_account_log where restaurant_id=core_test.s('new_store')::uuid)
  = array['SIGNUP','APPROVED','BILLING','PAID','SUSPENDED','REACTIVATED']);

-- Reports
select set_config('core.fb',core_test.as_actor(402,format($s$select to_jsonb(public.submit_feedback(core_test.id(9410),'ERROR','  O mapa não abriu  ',%L,'Painel'))$s$,core_test.s('new_store')))#>>'{}',false);
select core_test.check('the same report twice is one',
 core_test.as_actor(402,format($s$select to_jsonb(public.submit_feedback(core_test.id(9410),'ERROR','O mapa não abriu',%L))$s$,core_test.s('new_store')))#>>'{}'=core_test.s('fb')::text);
select core_test.as_actor(404,$s$select to_jsonb(public.submit_feedback(core_test.id(9411),'IDEA','Aumentar a letra',null,'1.0.18'))$s$);
select core_test.check('the admin reads who, where and what',
 core_test.as_actor(401,'select public.admin_overview()')->'feedback' @> jsonb_build_array(
  jsonb_build_object('origin','STORE','kind','ERROR','message','O mapa não abriu','restaurantName','Pizzaria Nova','phone','+5511955550402'),
  jsonb_build_object('origin','COURIER','kind','IDEA','message','Aumentar a letra','senderName','Synthetic 404','context','1.0.18')));
select core_test.check('not from another store, not without a courier profile, not empty',
 core_test.raised(4,format($s$select to_jsonb(public.submit_feedback(gen_random_uuid(),'ERROR','abc',%L))$s$,core_test.s('new_store')))='RPM_MEMBER_REQUIRED'
 and core_test.raised(403,$s$select to_jsonb(public.submit_feedback(gen_random_uuid(),'ERROR','abc'))$s$)='RPM_COURIER_REQUIRED'
 and core_test.raised(404,$s$select to_jsonb(public.submit_feedback(gen_random_uuid(),'ERROR','  '))$s$)='RPM_FEEDBACK_FIELDS');
do $$ begin for n in 1..9 loop
 perform core_test.as_actor(404,format($s$select to_jsonb(public.submit_feedback(core_test.id(%s),'IDEA','Outra ideia'))$s$,9420+n)); end loop; end $$;
select core_test.check('ten an hour per person',
 core_test.raised(404,$s$select to_jsonb(public.submit_feedback(gen_random_uuid(),'IDEA','Mais uma'))$s$)='RPM_FEEDBACK_TOO_MANY');
select core_test.as_actor(401,format('select to_jsonb(public.admin_resolve_feedback(%L,true)::text)',core_test.s('fb')));
select core_test.check('resolved', (select resolved_at is not null from private.feedback_reports where id=core_test.s('fb')::uuid));

-- Alerts: one outbox, each browser with its own choice
select core_test.check('nobody asked: nothing to send, and the backlog is closed',
 public.claim_admin_alerts()='[]'::jsonb);
select core_test.check('they were skipped', not exists (select 1 from private.admin_alerts where status='PENDING'));
select core_test.check('only a real push service',
 core_test.raised(401,$s$select to_jsonb(public.admin_save_push('https://evil.example/x',repeat('a',87),repeat('b',22),true,true)::text)$s$)='RPM_PUSH_FIELDS');
select core_test.as_actor(401,$s$select to_jsonb(public.admin_save_push('https://fcm.googleapis.com/fcm/send/abc',repeat('a',87),repeat('b',22),true,false)::text)$s$);
insert into private.admin_alerts(kind,title,body) values ('SIGNUP','Loja','A'),('REPORT','Erro','B');
select set_config('core.alerts',public.claim_admin_alerts()::text,false);
select core_test.check('only the kind this browser wants, claimed once',
 jsonb_array_length(current_setting('core.alerts')::jsonb)=1
 and current_setting('core.alerts')::jsonb->0->>'kind'='SIGNUP'
 and jsonb_array_length(current_setting('core.alerts')::jsonb->0->'subscriptions')=1
 and public.claim_admin_alerts()='[]'::jsonb);
select public.complete_admin_alert((current_setting('core.alerts')::jsonb->0->>'id')::uuid,'RETRY');
select core_test.check('a retry comes back', jsonb_array_length(public.claim_admin_alerts())=1);
select public.complete_admin_alert((current_setting('core.alerts')::jsonb->0->>'id')::uuid,'SENT');
select core_test.check('sent stays sent', public.claim_admin_alerts()='[]'::jsonb);
select core_test.as_actor(401,$s$select to_jsonb(public.admin_save_push('https://fcm.googleapis.com/fcm/send/abc',repeat('a',87),repeat('b',22),false,false)::text)$s$);
select core_test.check('both off: the browser is forgotten', not exists (select 1 from private.admin_push_subscriptions));
