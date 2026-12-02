-- Contracts for the iFood webhook and the live signals (migration 20261215120000). Store A (101):
-- owner 1, operator 2, inactive owner 3. Owner B (4), outsider (8). as_actor comes from
-- earnings-contracts.sql, raises from execution-contracts. Runs last: it creates a stand-in
-- realtime.send (Realtime does not exist here) and drops it at the end.

-- ---------------------------------------------------------
-- The webhook acts as the store's owner
-- ---------------------------------------------------------
select core_test.check('the webhook acts as the store''s active owner',
 public.ifood_webhook_actor(core_test.id(101)) = core_test.id(1)
 and public.ifood_webhook_actor(core_test.id(102)) = core_test.id(4)
 and public.ifood_webhook_actor(core_test.id(999)) is null);

select core_test.check('only the function (service_role) brings or cancels orders on behalf of the owner',
 has_function_privilege('service_role', 'public.ifood_import_order(uuid,uuid,jsonb)', 'execute')
 and has_function_privilege('service_role', 'public.ifood_cancel_order(uuid,uuid,uuid)', 'execute')
 and has_function_privilege('service_role', 'public.ifood_webhook_actor(uuid)', 'execute')
 and not has_function_privilege('authenticated', 'public.ifood_import_order(uuid,uuid,jsonb)', 'execute')
 and not has_function_privilege('anon', 'public.ifood_import_order(uuid,uuid,jsonb)', 'execute')
 and not has_function_privilege('authenticated', 'public.ifood_cancel_order(uuid,uuid,uuid)', 'execute')
 and not has_function_privilege('authenticated', 'public.ifood_webhook_actor(uuid)', 'execute')
 and not has_function_privilege('authenticated', 'private.act_as_member(uuid,uuid)', 'execute')
 and not has_function_privilege('authenticated', 'private.live_signal(text)', 'execute'));

select set_config('core.hook_order', jsonb_build_object(
 'p_source', 'IFOOD', 'p_source_app', 'iFood', 'p_external_id', 'webhook-order-1',
 'p_customer_name', 'Ana Webhook', 'p_customer_phone', null, 'p_delivery_address', 'Rua do Gancho, 10',
 'p_customer_contact', '0800 000 0000', 'p_neighborhood', 'Centro', 'p_latitude', -23.55, 'p_longitude', -46.63,
 'p_payment_method', 'PAID', 'p_promised_minutes', 40)::text, false);

set role service_role;
select set_config('core.hook1', public.ifood_import_order(core_test.id(1), core_test.id(101),
 current_setting('core.hook_order')::jsonb)::text, false);
select set_config('core.hook2', public.ifood_import_order(core_test.id(1), core_test.id(101),
 current_setting('core.hook_order')::jsonb)::text, false);
select core_test.raises('an outsider cannot be the one bringing the order',
 format('select public.ifood_import_order(%L, %L, %L)', core_test.id(8), core_test.id(101), current_setting('core.hook_order')),
 'RPM_STORE_NOT_FOUND');
select core_test.raises('nor an inactive owner',
 format('select public.ifood_import_order(%L, %L, %L)', core_test.id(3), core_test.id(101), current_setting('core.hook_order')),
 'RPM_STORE_NOT_FOUND');
select core_test.raises('nor the owner of another store',
 format('select public.ifood_import_order(%L, %L, %L)', core_test.id(4), core_test.id(101), current_setting('core.hook_order')),
 'RPM_STORE_NOT_FOUND');
select core_test.raises('an order that is not an object is refused',
 format('select public.ifood_import_order(%L, %L, %L)', core_test.id(1), core_test.id(101), '[]'),
 'RPM_ORDER_FIELDS');
reset role;

select core_test.check('the webhook brings the order with the same rules as the panel, in the owner''s name',
 (current_setting('core.hook1')::jsonb->>'created')::boolean
 and exists (select 1 from public.orders o
   where o.id = (current_setting('core.hook1')::jsonb->>'orderId')::uuid and o.restaurant_id = core_test.id(101)
     and o.source = 'IFOOD' and o.source_app = 'iFood' and o.external_id = 'webhook-order-1'
     and o.customer_name = 'Ana Webhook' and o.customer_phone is null and o.payment_method = 'PAID'
     and o.latitude = -23.55 and o.created_by = core_test.id(1)));
select core_test.check('the same event again answers the order already there',
 current_setting('core.hook2')::jsonb = jsonb_set(current_setting('core.hook1')::jsonb, '{created}', 'false')
 and (select count(*) from public.orders where external_id = 'webhook-order-1') = 1);

set role service_role;
select set_config('core.hook_cancel', public.ifood_cancel_order(core_test.id(1), core_test.id(101),
 (current_setting('core.hook1')::jsonb->>'orderId')::uuid), false);
reset role;
select core_test.check('iFood cancelled it while waiting: the webhook cancels it',
 exists (select 1 from public.deliveries d
   where d.id = (current_setting('core.hook1')::jsonb->>'deliveryId')::uuid and d.status = 'CANCELLED'));

-- ---------------------------------------------------------
-- Who may listen to which topic
-- ---------------------------------------------------------
select core_test.check('a member hears their store; not another store',
 (core_test.as_actor(2, format('select to_jsonb(private.can_hear_topic(%L))', 'store:' || core_test.id(101))))::boolean
 and not (core_test.as_actor(2, format('select to_jsonb(private.can_hear_topic(%L))', 'store:' || core_test.id(102))))::boolean
 and not (core_test.as_actor(8, format('select to_jsonb(private.can_hear_topic(%L))', 'store:' || core_test.id(101))))::boolean
 and not (core_test.as_actor(3, format('select to_jsonb(private.can_hear_topic(%L))', 'store:' || core_test.id(101))))::boolean
 and not (core_test.as_actor(2, format('select to_jsonb(private.can_hear_topic(%L))', 'store:not-a-store')))::boolean);
select core_test.check('a courier hears only their own topic',
 (core_test.as_actor(5, format('select to_jsonb(private.can_hear_topic(%L))', 'courier:' || core_test.id(5))))::boolean
 and not (core_test.as_actor(5, format('select to_jsonb(private.can_hear_topic(%L))', 'courier:' || core_test.id(9))))::boolean
 and not (core_test.as_actor(5, format('select to_jsonb(private.can_hear_topic(%L))', 'store:' || core_test.id(101))))::boolean);
select set_config('request.jwt.claim.sub', '', false);
select core_test.check('nobody signed in hears nothing',
 not private.can_hear_topic('courier:') and not private.can_hear_topic('store:' || core_test.id(101)));

-- ---------------------------------------------------------
-- Signals (a stand-in for Realtime's realtime.send)
-- ---------------------------------------------------------
select core_test.check('without Realtime a change still goes through, with no signal',
 (select count(*) from public.orders where restaurant_id = core_test.id(101)) > 0);
update public.orders set notes = notes where restaurant_id = core_test.id(101);

create schema realtime;
create table realtime.sent (topic text, event text, payload jsonb, private boolean);
create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
returns void language sql as $$ insert into realtime.sent values (topic, event, payload, private) $$;

select set_config('rpm.live_sent', '', false);
update public.orders set notes = notes where restaurant_id = core_test.id(101);
select core_test.check('orders changed in store A: one bare private "changed" to store A, nothing to store B',
 (select count(*) from realtime.sent where topic = 'store:' || core_test.id(101)) = 1
 and not exists (select 1 from realtime.sent where topic = 'store:' || core_test.id(102))
 and not exists (select 1 from realtime.sent where event <> 'changed' or payload <> '{}'::jsonb or not private));

-- A shift: its courier and every courier with an open shift in the store. A courier of store A with
-- no open shift gets one here (synthetic, inserted directly).
select set_config('core.live_rc', (select rc.id::text from public.restaurant_couriers rc
 where rc.restaurant_id = core_test.id(101) and rc.status = 'ACTIVE' and not exists (
   select 1 from public.courier_shifts s where s.courier_id = rc.courier_id
     and s.status in ('PENDING', 'AVAILABLE', 'ON_ROUTE', 'RETURNING'))
 order by rc.id limit 1), false);
insert into public.courier_shifts (courier_id, restaurant_id, restaurant_courier_id, status)
 select rc.courier_id, rc.restaurant_id, rc.id, 'PENDING' from public.restaurant_couriers rc
 where rc.id = current_setting('core.live_rc')::uuid;
select set_config('core.live_shift', (select s.id::text from public.courier_shifts s
 where s.restaurant_courier_id = current_setting('core.live_rc')::uuid and s.status = 'PENDING'), false);

delete from realtime.sent;
select set_config('rpm.live_sent', '', false);
update public.courier_shifts set status = 'REJECTED' where id = current_setting('core.live_shift')::uuid;
select core_test.check('a shift that moves tells the store, its courier (even when rejected) and the couriers in line',
 exists (select 1 from realtime.sent where topic = 'store:' || core_test.id(101))
 and exists (select 1 from realtime.sent s join public.courier_shifts cs on cs.id = current_setting('core.live_shift')::uuid
   join public.couriers c on c.id = cs.courier_id where s.topic = 'courier:' || c.user_id)
 and not exists (select 1 from public.courier_shifts cs join public.couriers c on c.id = cs.courier_id
   where cs.restaurant_id = core_test.id(101) and cs.status in ('PENDING', 'AVAILABLE', 'ON_ROUTE', 'RETURNING')
     and not exists (select 1 from realtime.sent s where s.topic = 'courier:' || c.user_id))
 and (select count(*) from realtime.sent) = (select count(distinct topic) from realtime.sent));

delete from realtime.sent;
select set_config('rpm.live_sent', '', false);
update public.routes set status = status
 where id = (select id from public.routes where restaurant_id = core_test.id(101) order by id limit 1);
select core_test.check('a route that changes tells the store and its courier',
 not exists (select 1 from public.routes where restaurant_id = core_test.id(101))
 or (exists (select 1 from realtime.sent where topic = 'store:' || core_test.id(101))
   and exists (select 1 from realtime.sent s join public.routes r
       on r.id = (select id from public.routes where restaurant_id = core_test.id(101) order by id limit 1)
     join public.couriers c on c.id = r.courier_id where s.topic = 'courier:' || c.user_id)));

-- A broadcast that fails never blocks the change.
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true)
returns void language plpgsql as $$ begin raise exception 'realtime down'; end $$;
select set_config('rpm.live_sent', '', false);
update public.orders set notes = notes where restaurant_id = core_test.id(101);
select core_test.check('Realtime failing: the change is saved anyway',
 (select count(*) from public.orders where restaurant_id = core_test.id(101)) > 0);

drop schema realtime cascade;
select set_config('rpm.live_sent', '', false);
