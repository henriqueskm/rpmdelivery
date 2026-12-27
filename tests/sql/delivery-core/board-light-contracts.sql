-- The light board read (20270103120000): it no longer walks the store's whole history, but every number
-- stays what it was, and a conversation leaves the list 12 hours after its last message.
-- Store A (101) by now has orders with and without a reference, routes of every status and occurrences.

-- ---------------------------------------------------------
-- Numbers: the position in the store's history
-- ---------------------------------------------------------
select set_config('core.b',core_test.board(2,101)::text,false);
select core_test.check('every route keeps its position in the history',
 jsonb_array_length(current_setting('core.b')::jsonb->'routes') > 0
 and not exists (
  select 1 from jsonb_array_elements(current_setting('core.b')::jsonb->'routes') r
   join (select id, row_number() over (order by created_at,id) n from public.routes
     where restaurant_id=core_test.id(101)) h on h.id=(r->>'id')::uuid
   where r->>'reference' is distinct from 'R-'||h.n));
select core_test.check('every order keeps the store''s reference, or its position in the history',
 (select count(*) from jsonb_array_elements(current_setting('core.b')::jsonb->'orders') o
   where o->>'reference' ~ '^[0-9]+$') > 0
 and not exists (
  select 1 from jsonb_array_elements(current_setting('core.b')::jsonb->'orders') o
   join (select id, reference, row_number() over (order by created_at,id) n from public.orders
     where restaurant_id=core_test.id(101)) h on h.id=(o->>'orderId')::uuid
   where o->>'reference' is distinct from coalesce(nullif(btrim(h.reference),''),h.n::text)));
select core_test.check('the orders on screen: in play, touched in the last 12 hours, or on a shown route',
 (select array_agg(d.id order by d.id) from public.deliveries d where d.restaurant_id=core_test.id(101)
   and (d.status not in ('DELIVERED','CANCELLED') or d.updated_at >= clock_timestamp()-interval '12 hours'
     or exists (select 1 from jsonb_array_elements(current_setting('core.b')::jsonb->'routes') r
       where r->'deliveryIds' ? d.id::text)))
 = (select array_agg((o->>'deliveryId')::uuid order by (o->>'deliveryId')::uuid)
   from jsonb_array_elements(current_setting('core.b')::jsonb->'orders') o));
insert into public.restaurants(id,name,address) values (core_test.id(199),'Synthetic new','Fictional new');
insert into public.restaurant_members(restaurant_id,user_id,role,active) values (core_test.id(199),core_test.id(1),'OWNER',true);
select core_test.check('a store with no order or route yet has an empty board',
 core_test.board(1,199)->'orders' = '[]'::jsonb and core_test.board(1,199)->'routes' = '[]'::jsonb
 and core_test.board(1,199)->'chats' = '[]'::jsonb and core_test.board(1,199)->'customerChats' = '[]'::jsonb);

-- ---------------------------------------------------------
-- Conversations: open ones, and 12 hours of the others
-- ---------------------------------------------------------
-- Store H (120): courier 88 is still out, with messages. Aged a day, the open shift keeps them listed;
-- with the shift ended, 12 hours after the last message they leave the list, and stay in the database.
create function core_test.chats() returns integer language sql as $$
 select jsonb_array_length(core_test.as_actor(85,$s$select public.get_operations_board(core_test.id(120))$s$)->'chats')
$$;
select core_test.check('one conversation to start from', core_test.chats() = 1);
update public.shift_messages set created_at=created_at-interval '1 day' where shift_id=core_test.s('ch_shift_88');
select core_test.check('an open shift keeps its conversation, however old', core_test.chats() = 1);
update public.courier_shifts set status='ENDED' where id=core_test.s('ch_shift_88');
select core_test.check('an ended shift leaves the list 12 hours after the last message',
 core_test.chats() = 0
 and (select count(*)>0 from public.shift_messages where shift_id=core_test.s('ch_shift_88')));
update public.shift_messages set created_at=clock_timestamp()-interval '11 hours'
 where id=(select id from public.shift_messages where shift_id=core_test.s('ch_shift_88') order by id limit 1);
select core_test.check('with a message inside the 12 hours the whole conversation counts',
 (select (c->>'unread')::int from jsonb_array_elements(
   core_test.as_actor(85,$s$select public.get_operations_board(core_test.id(120))$s$)->'chats') c)
 = (select count(*) from public.shift_messages where shift_id=core_test.s('ch_shift_88')
   and sender='COURIER' and read_at is null));

-- ---------------------------------------------------------
-- Still nobody else's
-- ---------------------------------------------------------
select core_test.check('the inner readers stay out of the API',
 not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  cross join (values ('anon'),('authenticated')) r(name)
  where n.nspname='private' and p.proname like 'operations_board%' and has_function_privilege(r.name,p.oid,'EXECUTE')));
