-- Contracts for the store ↔ courier chat (migration 20261219120000). A fresh store H (120): owner 85,
-- operator 86, couriers 87 (in line) and 88 (out on a route at close time). The outsider (8) and
-- owner B (4) are not members of H. core_test.try_as comes from courier-card-contracts.sql.
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(85,88) n;
insert into public.restaurants(id,name,address) values (core_test.id(120),'Synthetic H','Rua Loja 8');
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(120),core_test.id(85),'OWNER',true),(core_test.id(120),core_test.id(86),'OPERATOR',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color)
 select core_test.id(400+n),core_test.id(n),'Moto '||n,'HHH1H'||(n-80),'Azul' from generate_series(87,88) n;
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status)
 select core_test.id(500+n),core_test.id(120),core_test.id(400+n),'ACTIVE' from generate_series(87,88) n;
select set_config('core.ch_shift_'||n,core_test.as_actor(n,$s$select public.request_shift(core_test.id(120))$s$)->>'shiftId',false)
 from generate_series(87,88) n;
select core_test.as_actor(85,format($s$select to_jsonb(public.review_shift(core_test.id(120),%L,true))$s$,core_test.s('ch_shift_'||n)))
 from generate_series(87,88) n;

-- ---------------------------------------------------------
-- Sending and reading
-- ---------------------------------------------------------
select set_config('core.ch_m1',core_test.as_actor(85,format(
 $s$select public.send_shift_message(%L,'  Pode vir buscar o #12  ',core_test.id(9101))$s$,core_test.s('ch_shift_87')))::text,false);
select core_test.check('the store sends: trimmed, from the store, not seen yet',
 current_setting('core.ch_m1')::jsonb->>'body' = 'Pode vir buscar o #12'
 and current_setting('core.ch_m1')::jsonb->>'from' = 'STORE'
 and current_setting('core.ch_m1')::jsonb->'readAt' = 'null'::jsonb);
select core_test.check('the same send again (no internet, sent twice) saves it once',
 core_test.as_actor(86,format($s$select public.send_shift_message(%L,'Pode vir buscar o #12',core_test.id(9101))$s$,
   core_test.s('ch_shift_87')))->>'id' = current_setting('core.ch_m1')::jsonb->>'id'
 and (select count(*)=1 from public.shift_messages where shift_id=core_test.s('ch_shift_87')));

select core_test.check('the courier home says it too: one unread, the newest store message',
 (core_test.as_actor(87,$s$select public.get_courier_home()$s$)->'chat'->>'unread')::int = 1
 and core_test.as_actor(87,$s$select public.get_courier_home()$s$)->'chat'->>'lastBody' = 'Pode vir buscar o #12'
 and core_test.as_actor(87,$s$select public.get_courier_home()$s$)->'chat'->>'lastId' = current_setting('core.ch_m1')::jsonb->>'id'
 and core_test.as_actor(87,$s$select public.get_courier_home()$s$)->'chat'->>'shiftId' = core_test.s('ch_shift_87')::text
 and core_test.as_actor(87,$s$select public.get_courier_home()$s$) ? 'shift');
select core_test.check('the courier has one unread message from the store',
 (core_test.as_actor(87,$s$select public.get_courier_chat()$s$)->>'unread')::int = 1
 and core_test.as_actor(87,$s$select public.get_courier_chat()$s$)->>'storeName' = 'Synthetic H'
 and core_test.as_actor(87,$s$select public.get_courier_chat()$s$)->>'side' = 'COURIER');
select core_test.as_actor(87,format($s$select to_jsonb(public.mark_shift_chat_read(%L))$s$,core_test.s('ch_shift_87')));
select core_test.check('the courier opened it: the store sees it was seen (two ticks)',
 (core_test.as_actor(85,format($s$select public.get_shift_chat(%L)$s$,core_test.s('ch_shift_87')))->'messages'->0->>'readAt') is not null
 and (core_test.as_actor(87,$s$select public.get_courier_chat()$s$)->>'unread')::int = 0);

select core_test.as_actor(87,format($s$select public.send_shift_message(%L,'Estou chegando',core_test.id(9102))$s$,core_test.s('ch_shift_87')));
select core_test.check('the board lists the conversation, with the courier message the store has not read',
 (select c->>'courierName' = 'Synthetic 87' and (c->>'unread')::int = 1 and c->>'lastFrom' = 'COURIER'
    and c->>'lastBody' = 'Estou chegando' and (c->>'open')::boolean
  from jsonb_array_elements(core_test.as_actor(86,$s$select public.get_operations_board(core_test.id(120))$s$)->'chats') c));
select core_test.check('marking read only marks the other side, and only once',
 core_test.as_actor(86,format($s$select to_jsonb(public.mark_shift_chat_read(%L))$s$,core_test.s('ch_shift_87')))::text = '1'
 and core_test.as_actor(86,format($s$select to_jsonb(public.mark_shift_chat_read(%L))$s$,core_test.s('ch_shift_87')))::text = '0');

-- ---------------------------------------------------------
-- Who may
-- ---------------------------------------------------------
select core_test.check('outsiders, another store and another courier are refused; empty or long messages too',
 core_test.try_as(8,format($s$select public.get_shift_chat(%L)$s$,core_test.s('ch_shift_87')))='42501'
 and core_test.try_as(4,format($s$select public.send_shift_message(%L,'oi',core_test.id(9103))$s$,core_test.s('ch_shift_87')))='42501'
 and core_test.try_as(88,format($s$select public.get_shift_chat(%L)$s$,core_test.s('ch_shift_87')))='42501'
 and core_test.try_as(88,format($s$select public.mark_shift_chat_read(%L)$s$,core_test.s('ch_shift_87')))='42501'
 and core_test.try_as(85,format($s$select public.send_shift_message(%L,'   ',core_test.id(9104))$s$,core_test.s('ch_shift_87')))='22023'
 and core_test.try_as(85,format($s$select public.send_shift_message(%L,repeat('a',501),core_test.id(9105))$s$,core_test.s('ch_shift_87')))='22023'
 and core_test.try_as(85,format($s$select public.send_shift_message(%L,'oi',null)$s$,core_test.s('ch_shift_87')))='22023'
 and core_test.try_as(85,$s$select public.get_shift_chat(core_test.id(9999))$s$)='42501');
select core_test.check('nobody reads the table directly; nobody signed out calls the chat',
 not has_table_privilege('authenticated','public.shift_messages','SELECT')
 and not has_function_privilege('anon','public.send_shift_message(uuid,text,uuid)','EXECUTE')
 and not has_function_privilege('anon','public.get_courier_chat()','EXECUTE')
 and not has_function_privilege('anon','public.get_shift_chat(uuid)','EXECUTE')
 and not has_function_privilege('anon','public.mark_shift_chat_read(uuid)','EXECUTE'));
select core_test.check('a courier without an open shift has no conversation',
 coalesce(core_test.as_actor(8,$s$select public.get_courier_chat()$s$),'null'::jsonb) = 'null'::jsonb);
select core_test.check('seen: the courier home has nothing unread',
 (core_test.as_actor(87,$s$select public.get_courier_home()$s$)->'chat'->>'unread')::int = 0
 and core_test.as_actor(87,$s$select public.get_courier_home()$s$)->'chat'->'lastId' = 'null'::jsonb
 and has_function_privilege('authenticated','public.get_courier_home()','EXECUTE')
 and not has_function_privilege('anon','public.get_courier_home()','EXECUTE'));

-- ---------------------------------------------------------
-- Too fast, then the end of the shift and the close of the day
-- ---------------------------------------------------------
select core_test.as_actor(88,format($s$select public.send_shift_message(%L,'msg '||%s,core_test.id(9200+%s))$s$,
 core_test.s('ch_shift_88'),n,n)) from generate_series(1,20) n;
select core_test.check('more than 20 a minute from one side is refused',
 core_test.try_as(88,format($s$select public.send_shift_message(%L,'mais uma',core_test.id(9230))$s$,core_test.s('ch_shift_88')))='54000'
 and core_test.try_as(85,format($s$select public.send_shift_message(%L,'a loja ainda pode',core_test.id(9231))$s$,core_test.s('ch_shift_88')))='ok');
-- 88 is out on a route when the day closes (the shift stays open, so does the conversation).
update public.courier_shifts set status='ON_ROUTE' where id=core_test.s('ch_shift_88');

select core_test.as_actor(87,format($s$select to_jsonb(public.end_shift(%L))$s$,core_test.s('ch_shift_87')));
select core_test.check('without an open shift the courier home has no chat',
 core_test.as_actor(87,$s$select public.get_courier_home()$s$)->'chat' = 'null'::jsonb);
select core_test.check('after the shift ends nobody sends, but the store still reads it until the day closes',
 core_test.try_as(85,format($s$select public.send_shift_message(%L,'oi',core_test.id(9106))$s$,core_test.s('ch_shift_87')))='55000'
 and core_test.try_as(87,format($s$select public.send_shift_message(%L,'oi',core_test.id(9107))$s$,core_test.s('ch_shift_87')))='55000'
 and jsonb_array_length(core_test.as_actor(85,format($s$select public.get_shift_chat(%L)$s$,core_test.s('ch_shift_87')))->'messages') = 2
 and (core_test.as_actor(85,format($s$select public.get_shift_chat(%L)$s$,core_test.s('ch_shift_87')))->>'open')::boolean = false);

select core_test.as_actor(85,$s$select public.close_store_day(core_test.id(120),core_test.id(9300))$s$);
select core_test.check('closing the day deletes the ended shift''s conversation and keeps the one still out',
 (select count(*)=0 from public.shift_messages where shift_id=core_test.s('ch_shift_87'))
 and (select count(*)=21 from public.shift_messages where shift_id=core_test.s('ch_shift_88'))
 and jsonb_array_length(core_test.as_actor(85,$s$select public.get_operations_board(core_test.id(120))$s$)->'chats') = 1);
