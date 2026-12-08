-- Contracts for Cardápio Web's own tables (migration 20261226130000).
-- Store M (150): owner 150, operator 151, couriers 152 "Carlos Silva" (couriers.id 452) and 153 (453,
-- not active in the store). Store N (155): owner 155.
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(150,155) n;
update public.profiles set name='Carlos Silva' where id=core_test.id(152);
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(150),'Synthetic M','Rua Loja 16, Itatiba',-23.0058,-46.8389),
 (core_test.id(155),'Synthetic N','Rua Loja 17, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(150),core_test.id(150),'OWNER',true),
 (core_test.id(150),core_test.id(151),'OPERATOR',true),
 (core_test.id(155),core_test.id(155),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(452),core_test.id(152),'Moto M','MMM1M11','Preta'),
 (core_test.id(453),core_test.id(153),'Moto M2','MMM2M22','Branca');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(552),core_test.id(150),core_test.id(452),'ACTIVE'),
 (core_test.id(553),core_test.id(150),core_test.id(453),'PENDING');

-- ---------------------------------------------------------
-- Connection attempts
-- ---------------------------------------------------------
set role service_role;
select core_test.raises('an operator cannot start a connection',
 $s$select public.cardapio_web_oauth_begin(core_test.id(151),core_test.id(150),repeat('a',43),repeat('v',64))$s$,'RPM_MANAGER_REQUIRED');
select core_test.raises('a state that is not opaque and long is refused',
 $s$select public.cardapio_web_oauth_begin(core_test.id(150),core_test.id(150),'short',repeat('v',64))$s$,
 'new row for relation "cardapio_web_oauth_attempts" violates check constraint "cardapio_web_oauth_attempts_state_check"');
select public.cardapio_web_oauth_begin(core_test.id(150),core_test.id(150),repeat('s',43),repeat('v',64));
select core_test.check('the attempt is taken back once, with the store, the user and the verifier',
 public.cardapio_web_oauth_take(repeat('s',43))=jsonb_build_object('restaurantId',core_test.id(150),
   'userId',core_test.id(150),'verifier',repeat('v',64)));
select core_test.check('and never again',
 public.cardapio_web_oauth_take(repeat('s',43)) is null and public.cardapio_web_oauth_take('unknown') is null);
select core_test.check('the traded code waits for the panel under a new token',
 public.cardapio_web_oauth_finish(repeat('s',43),repeat('c',43),'7001','Loja CW 7001','{"accessToken":"synthetic"}'::jsonb));
select core_test.check('only once',
 not public.cardapio_web_oauth_finish(repeat('s',43),repeat('d',43),'7001',null,'{}'::jsonb)
 and not public.cardapio_web_oauth_finish('unknown',repeat('e',43),'7001',null,'{}'::jsonb));
select core_test.raises('another signed-in user cannot confirm it (a link sent to the owner)',
 $s$select public.cardapio_web_oauth_confirm(core_test.id(155),repeat('c',43))$s$,'RPM_CONNECT_OTHER_USER');
select core_test.raises('an unknown confirmation is refused',
 $s$select public.cardapio_web_oauth_confirm(core_test.id(150),repeat('z',43))$s$,'RPM_CONNECT_EXPIRED');
select set_config('core.cw7001',public.cardapio_web_oauth_confirm(core_test.id(150),repeat('c',43))::text,false);
select core_test.check('the user who started it links the store, with the tokens',
 public.integration_find('CARDAPIO_WEB','7001')->>'integrationId'=current_setting('core.cw7001')
 and public.integration_get_secret(current_setting('core.cw7001')::uuid)->>'accessToken'='synthetic');
select core_test.raises('a confirmation is used once',
 $s$select public.cardapio_web_oauth_confirm(core_test.id(150),repeat('c',43))$s$,'RPM_CONNECT_EXPIRED');
select public.cardapio_web_oauth_begin(core_test.id(150),core_test.id(150),repeat('t',43)||n,repeat('v',64))
 from generate_series(1,7) n;
reset role;
select core_test.check('a store keeps its last 5 attempts',
 (select count(*)=5 from private.cardapio_web_oauth_attempts where restaurant_id=core_test.id(150)));
update private.cardapio_web_oauth_attempts set expires_at=clock_timestamp()-interval '1 minute'
 where state=repeat('t',43)||'7';
set role service_role;
select core_test.check('an expired attempt is not taken',
 public.cardapio_web_oauth_take(repeat('t',43)||'7') is null);
select core_test.raises('no link: nothing to list drivers for',
 $s$select public.cardapio_web_manager_link(core_test.id(155),core_test.id(155))$s$,'RPM_INTEGRATION_OFF');
select set_config('core.cwm',public.integration_connect(core_test.id(150),core_test.id(150),'CARDAPIO_WEB','9001',
 'Pizzaria M',null,'{"accessToken":"synthetic"}'::jsonb)::text,false);
select core_test.check('reconnecting another Cardápio Web store keeps the same link',
 core_test.s('cwm')::text=current_setting('core.cw7001'));
select core_test.check('the manager''s link, for the drivers list',
 public.cardapio_web_manager_link(core_test.id(150),core_test.id(150))=core_test.s('cwm'));
select core_test.raises('not for an operator',
 $s$select public.cardapio_web_manager_link(core_test.id(151),core_test.id(150))$s$,'RPM_MANAGER_REQUIRED');
reset role;

select core_test.check('nobody but the functions reads or starts attempts',
 core_test.try_as(150,$s$select count(*) from private.cardapio_web_oauth_attempts$s$)='42501'
 and core_test.try_as(150,$s$select public.cardapio_web_oauth_take('x')$s$)='42501'
 and core_test.try_as(150,format($s$select public.cardapio_web_driver_for(%L,core_test.id(452))$s$,core_test.s('cwm')))='42501');

-- ---------------------------------------------------------
-- Courier ↔ driver
-- ---------------------------------------------------------
select core_test.check('the owner sees the store''s active couriers, none picked yet',
 core_test.as_actor(150,$s$select public.get_cardapio_web_couriers(core_test.id(150))$s$)
  =jsonb_build_array(jsonb_build_object('courierId',core_test.id(452),'name','Carlos Silva',
    'driverId',null,'driverName',null,'matched',null)));
select core_test.check('an operator does not',
 core_test.try_as(151,$s$select public.get_cardapio_web_couriers(core_test.id(150))$s$)='42501');
select core_test.check('a courier who is not active in the store cannot be picked',
 core_test.try_as(150,$s$select public.set_cardapio_web_driver(core_test.id(150),core_test.id(453),42,'Bia')$s$)='P0002');
select core_test.check('nor by the owner of another store',
 core_test.try_as(155,$s$select public.set_cardapio_web_driver(core_test.id(150),core_test.id(452),42,'Carlos')$s$)='42501');

set role service_role;
select core_test.check('the outbox matched the name',
 public.cardapio_web_remember_driver(core_test.s('cwm'),core_test.id(452),77,'Carlos Silva'));
select core_test.check('and it is kept',public.cardapio_web_driver_for(core_test.s('cwm'),core_test.id(452))=77);
reset role;
select core_test.check('the owner picks another driver',
 core_test.as_actor(150,$s$select to_jsonb(public.set_cardapio_web_driver(core_test.id(150),core_test.id(452),42,'Carlão'))$s$)='true'::jsonb);
select core_test.check('the pick wins',
 core_test.as_actor(150,$s$select public.get_cardapio_web_couriers(core_test.id(150))->0$s$)
   =jsonb_build_object('courierId',core_test.id(452),'name','Carlos Silva','driverId',42,'driverName','Carlão','matched','MANUAL'));
set role service_role;
select public.cardapio_web_remember_driver(core_test.s('cwm'),core_test.id(452),77,'Carlos Silva');
select core_test.check('a name match never replaces the store''s pick',
 public.cardapio_web_driver_for(core_test.s('cwm'),core_test.id(452))=42);
select public.integration_connect(core_test.id(150),core_test.id(150),'CARDAPIO_WEB','9002');
select core_test.check('reconnected to another Cardápio Web account: the old pick no longer counts',
 public.cardapio_web_driver_for(core_test.s('cwm'),core_test.id(452)) is null);
select public.cardapio_web_remember_driver(core_test.s('cwm'),core_test.id(452),5,'Carlos Silva');
select core_test.check('and a name match in the new account is kept',
 public.cardapio_web_driver_for(core_test.s('cwm'),core_test.id(452))=5);
reset role;
select core_test.check('the owner clears the pick',
 core_test.as_actor(150,$s$select to_jsonb(public.set_cardapio_web_driver(core_test.id(150),core_test.id(452),null))$s$)='true'::jsonb);
select core_test.check('and it is gone',
 not exists (select 1 from private.cardapio_web_drivers where courier_id=core_test.id(452)));
select core_test.as_actor(150,$s$select to_jsonb(public.disconnect_store_integration(core_test.id(150),'CARDAPIO_WEB'))$s$);
select core_test.check('a disconnected link takes no pick',
 core_test.try_as(150,$s$select public.set_cardapio_web_driver(core_test.id(150),core_test.id(452),42,'Carlos')$s$)='P0002');
