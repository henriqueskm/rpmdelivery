-- Contracts for the order's items at the customer's door (migration 20261224120000).
-- A fresh store O (123) with a pin: owner 93, courier 94 (couriers.id 494). Owner B (4) is an outsider.
-- Helpers: core_test.as_actor (earnings), core_test.raised (distance), core_test.s (route).
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(93,94) n;
insert into public.restaurants(id,name,address,latitude,longitude) values
 (core_test.id(123),'Synthetic O','Rua Loja 17, Itatiba',-23.0058,-46.8389);
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(123),core_test.id(93),'OWNER',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color) values
 (core_test.id(494),core_test.id(94),'Moto O','OOO9O94','Branca');
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status) values
 (core_test.id(594),core_test.id(123),core_test.id(494),'ACTIVE');

-- ---------------------------------------------------------
-- What survives from another system's items
-- ---------------------------------------------------------
select core_test.check('a readable list is kept as it is, quantity 1 when missing',
 private.clean_order_items('[{"quantity":2,"name":" X-Bacon ","details":["Ponto: ao ponto"," Obs.: sem picles "]},{"name":"Coca 2L"}]')
 = '[{"quantity":2,"name":"X-Bacon","details":["Ponto: ao ponto","Obs.: sem picles"]},{"quantity":1,"name":"Coca 2L","details":[]}]');
select core_test.check('items without a name, odd values and empty details are dropped',
 private.clean_order_items('[{"quantity":3},"texto",{"name":"  "},{"name":"Batata","quantity":"dois","details":[1,"",null,"Molho"]}]')
 = '[{"quantity":1,"name":"Batata","details":["Molho"]}]');
select core_test.check('nothing readable, not a list or null: no items at all',
 private.clean_order_items('[{"quantity":1}]') is null and private.clean_order_items('{"name":"x"}') is null
 and private.clean_order_items(null) is null);
select core_test.check('long text is cut and the list stops at 60 items and 12 details',
 jsonb_array_length(private.clean_order_items((select jsonb_agg(jsonb_build_object('name','Item '||n)) from generate_series(1,80) n))) = 60
 and char_length(private.clean_order_items(jsonb_build_array(jsonb_build_object('name',repeat('a',300))))->0->>'name') = 120
 and jsonb_array_length(private.clean_order_items(jsonb_build_array(jsonb_build_object('name','Pizza',
   'details',(select jsonb_agg('Sabor '||n) from generate_series(1,20) n))))->0->'details') = 12);
select core_test.check('only the database uses the cleaner',
 not has_function_privilege('authenticated','private.clean_order_items(jsonb)','EXECUTE'));

-- ---------------------------------------------------------
-- Imported orders keep their items; the same code again changes nothing
-- ---------------------------------------------------------
select set_config('core.oi1',core_test.as_actor(93,format($s$select public.import_order(%L,'PRINTER','0148','Lucas Itens',
 '11955552001','Rua Itens 1',p_source_app=>'Balcão',p_latitude=>-23.0148,p_longitude=>-46.8389,
 p_items=>'[{"quantity":2,"name":"X-Bacon Artesanal","details":["Adicional: Cheddar"]},{"quantity":1,"name":"Guaraná 2L"}]')$s$,
 core_test.id(123)))->>'deliveryId',false);
select set_config('core.oi2',core_test.as_actor(93,format($s$select public.import_order(%L,'PRINTER','0149','Sem Itens',
 '11955552002','Rua Itens 2',p_source_app=>'Balcão',p_latitude=>-23.0150,p_longitude=>-46.8391,p_items=>'"lixo"')$s$,
 core_test.id(123)))->>'deliveryId',false);
select core_test.check('the printed order keeps its items; unreadable items leave the order without them',
 (select o.items->0->>'name'='X-Bacon Artesanal' and jsonb_array_length(o.items)=2
   from public.orders o join public.deliveries d on d.order_id=o.id where d.id=core_test.s('oi1'))
 and (select o.items is null from public.orders o join public.deliveries d on d.order_id=o.id where d.id=core_test.s('oi2')));
select core_test.as_actor(93,format($s$select public.import_order(%L,'PRINTER','0148','Lucas Itens','11955552001',
 'Rua Itens 1',p_source_app=>'Balcão',p_items=>'[{"name":"Outro"}]')$s$,core_test.id(123)));
select core_test.check('a reprint keeps the items of the first one',
 (select o.items->0->>'name'='X-Bacon Artesanal' from public.orders o join public.deliveries d on d.order_id=o.id
   where d.id=core_test.s('oi1')));
select set_config('core.oi_typed',core_test.as_actor(93,format($s$select public.create_order(p_restaurant_id=>%L,
 p_request_id=>core_test.id(9880),p_customer_name=>'Digitado',p_customer_phone=>'11955552003',
 p_delivery_address=>'Rua Itens 3')$s$,core_test.id(123)))->>'deliveryId',false);
select core_test.check('an order typed in the panel has no items',
 (select o.items is null from public.orders o join public.deliveries d on d.order_id=o.id where d.id=core_test.s('oi_typed')));

-- The iFood webhook's import passes the items through.
set role service_role;
select set_config('core.oi_hook',public.ifood_import_order(core_test.id(93),core_test.id(123),
 '{"p_source":"IFOOD","p_external_id":"ifood-itens","p_customer_name":"Cliente iFood Itens","p_customer_phone":null,
   "p_delivery_address":"Rua iFood Itens, 5","p_source_app":"iFood","p_customer_contact":"0800 123 4567",
   "p_items":[{"quantity":1,"name":"Açaí 500 ml","details":["Granola","Leite em pó"]}]}')->>'orderId',false);
reset role;
select core_test.check('the iFood webhook keeps the items',
 (select items->0->'details'='["Granola","Leite em pó"]' from public.orders where id=current_setting('core.oi_hook')::uuid));

-- ---------------------------------------------------------
-- The courier sees them on each stop
-- ---------------------------------------------------------
select set_config('core.shift_o',core_test.as_actor(94,$s$select public.request_shift(core_test.id(123))$s$)->>'shiftId',false);
select core_test.as_actor(93,format($s$select to_jsonb(public.review_shift(core_test.id(123),%L,true))$s$,core_test.s('shift_o')));
select core_test.as_actor(94,'select public.arrive_for_shift(-23.0060,-46.8389,12,false)');
select set_config('core.route_o',core_test.as_actor(93,format(
 $s$select public.create_route(core_test.id(123),core_test.id(9881),%L,array[%L,%L]::uuid[])$s$,
 core_test.s('shift_o'),core_test.s('oi1'),core_test.s('oi2')))->>'routeId',false);
select core_test.check('the courier''s route has the items of the printed order, and null for the other',
 (select bool_and(case when (s->>'deliveryId')::uuid = core_test.s('oi1')
     then s->'items'->1->>'name' = 'Guaraná 2L' and (s->'items'->0->>'quantity')::integer = 2
     else s->'items' = 'null'::jsonb end)
   from jsonb_array_elements(core_test.as_actor(94,'select public.get_courier_route()')->'stops') s));

select core_test.check('signed-in users only',
 not has_function_privilege('anon','public.import_order(uuid,text,text,text,text,text,text,text,text,text,text,double precision,double precision,text,text,timestamptz,integer,text,integer,integer,text,jsonb)','EXECUTE')
 and has_function_privilege('authenticated','public.import_order(uuid,text,text,text,text,text,text,text,text,text,text,double precision,double precision,text,text,timestamptz,integer,text,integer,integer,text,jsonb)','EXECUTE')
 and not exists (select 1 from pg_proc where proname='import_order' and pronargs=21));
