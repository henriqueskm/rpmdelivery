-- Contracts for Anota AI's own tables (migration 20261229120000).
-- Store O (160): owner 160, operator 161. Store P (165): owner 165.
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(160,165) n;
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(160),'Synthetic O','Rua Loja 18, Itatiba',-23.0058,-46.8389),
 (core_test.id(165),'Synthetic P','Rua Loja 19, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(160),core_test.id(160),'OWNER',true),
 (core_test.id(160),core_test.id(161),'OPERATOR',true),
 (core_test.id(165),core_test.id(165),'OWNER',true);

-- ---------------------------------------------------------
-- The partner's token
-- ---------------------------------------------------------
set role service_role;
select core_test.check('no token kept yet', public.anota_ai_partner_token() is null);
select core_test.raises('a token that already ended is refused',
 $s$select public.anota_ai_save_partner_token(repeat('a',40),clock_timestamp()-interval '1 second')$s$,'RPM_INTEGRATION_FIELDS');
select core_test.raises('a token too short is refused',
 $s$select public.anota_ai_save_partner_token('short',clock_timestamp()+interval '1 hour')$s$,
 'new row for relation "anota_ai_partner_token" violates check constraint "anota_ai_partner_token_check"');
select public.anota_ai_save_partner_token(repeat('a',40),clock_timestamp()+interval '1 hour');
select public.anota_ai_save_partner_token(repeat('b',40),clock_timestamp()+interval '1 hour');
select core_test.check('one token for every function: the last one received',
 public.anota_ai_partner_token()->>'accessToken'=repeat('b',40));
select public.anota_ai_drop_partner_token(repeat('a',40));
select core_test.check('dropping a token that was already replaced keeps the new one',
 public.anota_ai_partner_token()->>'accessToken'=repeat('b',40));
select public.anota_ai_drop_partner_token(repeat('b',40));
select core_test.check('dropping the refused token forgets it', public.anota_ai_partner_token() is null);
select public.anota_ai_save_partner_token(repeat('c',40),clock_timestamp()+interval '30 seconds');
select core_test.check('a token with less than a minute left is not handed out', public.anota_ai_partner_token() is null);
reset role;
select core_test.check('only one row, ever',
 (select count(*)=1 from private.anota_ai_partner_token));

-- ---------------------------------------------------------
-- The link (the base's integration_connect, as anota-ai-connect calls it)
-- ---------------------------------------------------------
set role service_role;
select core_test.raises('an operator cannot link the store',
 $s$select public.integration_connect(core_test.id(161),core_test.id(160),'ANOTA_AI','page-160-aaaa',p_status=>'PENDING')$s$,
 'RPM_MANAGER_REQUIRED');
select set_config('core.aa',public.integration_connect(core_test.id(160),core_test.id(160),'ANOTA_AI','page-160-aaaa',
 p_settings=>'{"statusSync":true}'::jsonb,p_secret=>jsonb_build_object('webhookToken',repeat('w',43),'pageId','page-160-aaaa'),
 p_status=>'PENDING')::text,false);
select core_test.raises('another store cannot take the same Anota AI store, even while it is linking',
 $s$select public.integration_connect(core_test.id(165),core_test.id(165),'ANOTA_AI','page-160-aaaa',p_status=>'PENDING')$s$,
 'RPM_INTEGRATION_TAKEN');
select core_test.check('no read turn while the link is not active',
 not public.anota_ai_take_poll(core_test.s('aa')));
select core_test.check('Anota AI accepted: the same link turns active',
 public.integration_connect(core_test.id(160),core_test.id(160),'ANOTA_AI','page-160-aaaa',
   p_settings=>'{"statusSync":true}'::jsonb)=core_test.s('aa'));
select core_test.check('found by the store''s page id, active',
 public.integration_find('ANOTA_AI','page-160-aaaa')->>'status'='ACTIVE');
select core_test.check('and the webhook token is kept',
 public.integration_get_secret(core_test.s('aa'))->>'webhookToken'=repeat('w',43));

-- ---------------------------------------------------------
-- The backstop read's turn
-- ---------------------------------------------------------
select core_test.check('the first panel gets the turn', public.anota_ai_take_poll(core_test.s('aa')));
select core_test.check('a second panel right after does not', not public.anota_ai_take_poll(core_test.s('aa')));
reset role;
update private.anota_ai_polls set polled_at=clock_timestamp()-interval '46 seconds' where integration_id=core_test.s('aa');
set role service_role;
select core_test.check('45 s later the turn comes again', public.anota_ai_take_poll(core_test.s('aa')));
select core_test.check('an unknown link never gets a turn', not public.anota_ai_take_poll(core_test.id(9999)));

-- ---------------------------------------------------------
-- Orders already in
-- ---------------------------------------------------------
select public.integration_import_order(core_test.s('aa'),jsonb_build_object(
 'p_external_id','anota-order-0001','p_customer_name','Cliente Anota','p_customer_phone','11955551601',
 'p_delivery_address','Rua Anota 1','p_latitude',-23.0148,'p_longitude',-46.8389,'p_reference','1042'));
reset role;
select core_test.check('the order came in as Anota AI''s, with its number',
 (select source='ANOTA_AI' and reference='1042' and integration_id=core_test.s('aa')
   from public.orders where external_id='anota-order-0001'));
set role service_role;
select core_test.check('known orders: only the ones this link brought',
 public.anota_ai_known_orders(core_test.s('aa'),array['anota-order-0001','anota-order-0002'])=array['anota-order-0001']
 and public.anota_ai_known_orders(core_test.id(9999),array['anota-order-0001'])='{}'::text[]);
reset role;

-- ---------------------------------------------------------
-- Privileges: the functions only
-- ---------------------------------------------------------
select core_test.check('the store cannot read the partner token nor take turns',
 core_test.try_as(160,'select public.anota_ai_partner_token()')='42501'
 and core_test.try_as(160,format('select public.anota_ai_take_poll(%L)',core_test.s('aa')))='42501'
 and core_test.try_as(160,format('select public.anota_ai_known_orders(%L,array[''x''])',core_test.s('aa')))='42501'
 and core_test.try_as(160,'select count(*) from private.anota_ai_partner_token')='42501');
