-- Contracts for iFood intake (migration 20261210120000). Store A (101): owner 1, operator 2.
-- Owner B (4), outsider (8). core_test.try_as comes from courier-card-contracts.sql, as_actor from earnings,
-- raises from execution-contracts.

-- ---------------------------------------------------------
-- import_order with source IFOOD
-- ---------------------------------------------------------
-- An iFood order: no mobile, only iFood's 0800 with the order's code.
select set_config('core.ifood1', core_test.as_actor(2, format(
  'select public.import_order(%L, %L, %L, %L, %L, %L, p_source_app => %L, p_neighborhood => %L, p_latitude => %s, p_longitude => %s, p_payment_method => %L, p_customer_contact => %L)',
  core_test.id(101), 'IFOOD', '9c964c28-c833-44bb-9457-9b9accca3a6c', 'João iFood', null, 'Rua Exemplo, 123',
  'iFood', 'Centro', -23.5505, -46.6333, 'PAID', '0800 123 4567 · ID 12345678'))::text, false);
select core_test.check('the operator brings an iFood order: origin IFOOD, iFood id as the code, only the 0800 contact',
 (current_setting('core.ifood1')::jsonb->>'created')::boolean
 and exists (select 1 from public.orders o
   where o.id = (current_setting('core.ifood1')::jsonb->>'orderId')::uuid
     and o.source = 'IFOOD' and o.source_app = 'iFood' and o.external_id = '9c964c28-c833-44bb-9457-9b9accca3a6c'
     and o.customer_phone is null and o.customer_contact = '0800 123 4567 · ID 12345678'
     and o.payment_method = 'PAID' and o.latitude = -23.5505));

select set_config('core.ifood2', core_test.as_actor(1, format(
  'select public.import_order(%L, %L, %L, %L, %L, %L, p_source_app => %L, p_customer_contact => %L)',
  core_test.id(101), 'IFOOD', '9c964c28-c833-44bb-9457-9b9accca3a6c', 'Outro Nome', null, 'Outra Rua, 1',
  'iFood', '0800 123 4567'))::text, false);
select core_test.check('the same iFood order again (an event delivered twice) answers the one already there',
 current_setting('core.ifood2')::jsonb = jsonb_set(current_setting('core.ifood1')::jsonb, '{created}', 'false')
 and (select count(*) from public.orders where source = 'IFOOD') = 1
 and (select customer_name from public.orders where source = 'IFOOD') = 'João iFood');

select core_test.check('the board says where it came from',
 exists (select 1 from jsonb_array_elements(core_test.as_actor(1, format(
     'select public.get_operations_board(%L)', core_test.id(101)))->'orderSources') s
   where s->>'source' = 'IFOOD' and s->>'app' = 'iFood'
     and s->>'deliveryId' = current_setting('core.ifood1')::jsonb->>'deliveryId'));

select core_test.check('another store and outsiders cannot bring an iFood order into store A',
 core_test.try_as(4, format('select public.import_order(%L, %L, %L, %L, %L, %L, p_customer_contact => %L)',
   core_test.id(101), 'IFOOD', 'f1', 'Ana', null, 'Rua A, 1', '0800 123 4567')) = '42501'
 and core_test.try_as(8, format('select public.import_order(%L, %L, %L, %L, %L, %L, p_customer_contact => %L)',
   core_test.id(101), 'IFOOD', 'f1', 'Ana', null, 'Rua A, 1', '0800 123 4567')) = '42501');

-- ---------------------------------------------------------
-- claim_ifood_poll (service_role: the Edge Function)
-- ---------------------------------------------------------
set role service_role;
select core_test.check('the first read of the iFood events is allowed',
 public.claim_ifood_poll(core_test.id(2), core_test.id(101)));
select core_test.check('another panel 1 s later does not read again',
 not public.claim_ifood_poll(core_test.id(1), core_test.id(101)));
select core_test.raises('the owner of another store cannot read store A''s events',
 $s$select public.claim_ifood_poll(core_test.id(4), core_test.id(101))$s$, 'RPM_STORE_NOT_FOUND');
select core_test.raises('an outsider cannot read them',
 $s$select public.claim_ifood_poll(core_test.id(8), core_test.id(101))$s$, 'RPM_STORE_NOT_FOUND');
select core_test.raises('nobody, no read',
 $s$select public.claim_ifood_poll(null, core_test.id(101))$s$, 'RPM_STORE_NOT_FOUND');
select core_test.check('store B has its own clock',
 public.claim_ifood_poll(core_test.id(4), core_test.id(102)));
reset role;

update private.ifood_polls set polled_at = polled_at - interval '30 seconds' where restaurant_id = core_test.id(101);
set role service_role;
select core_test.check('30 s later the next read is allowed, once',
 public.claim_ifood_poll(core_test.id(1), core_test.id(101))
 and not public.claim_ifood_poll(core_test.id(2), core_test.id(101)));
reset role;

-- ---------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------
select core_test.check('only the Edge Function claims a read',
 not has_function_privilege('anon', 'public.claim_ifood_poll(uuid, uuid)', 'EXECUTE')
 and not has_function_privilege('authenticated', 'public.claim_ifood_poll(uuid, uuid)', 'EXECUTE')
 and has_function_privilege('service_role', 'public.claim_ifood_poll(uuid, uuid)', 'EXECUTE'));
select core_test.check('nobody reads the poll clock through the API',
 not has_table_privilege('anon', 'private.ifood_polls', 'SELECT')
 and not has_table_privilege('authenticated', 'private.ifood_polls', 'SELECT'));
