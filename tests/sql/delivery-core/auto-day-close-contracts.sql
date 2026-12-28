-- Contracts for the automatic day close (migration 20270106120000). A fresh store (130), owner 130,
-- operator 131, couriers 132 and 133. Outsider: 8. The job is private.close_due_days(); here the test
-- calls it and moves the schedule instead of waiting for the clock.
insert into auth.users(id,email,raw_user_meta_data) select core_test.id(n),'core-'||n||'@fixture.invalid',
 jsonb_build_object('name','Synthetic '||n) from generate_series(130,133) n;
insert into public.restaurants(id,name,address) values (core_test.id(1300),'Synthetic Auto','Rua Loja 130');
insert into public.restaurant_members(restaurant_id,user_id,role,active) values
 (core_test.id(1300),core_test.id(130),'OWNER',true),(core_test.id(1300),core_test.id(131),'OPERATOR',true);
insert into public.couriers(id,user_id,motorcycle_model,motorcycle_plate,motorcycle_color)
 select core_test.id(1200+n),core_test.id(n),'Moto '||n,'AUT1'||n,'Azul' from generate_series(132,133) n;
insert into public.restaurant_couriers(id,restaurant_id,courier_id,status)
 select core_test.id(1400+n),core_test.id(1300),core_test.id(1200+n),'ACTIVE' from generate_series(132,133) n;
select core_test.as_actor(130,$s$select public.set_courier_pay(core_test.id(1300),3000,500)$s$);

create function core_test.ad_closes() returns integer language sql as $$
  select count(*)::integer from private.store_day_closes where restaurant_id = core_test.id(1300) $$;
create function core_test.ad_board() returns jsonb language sql as $$
  select core_test.as_actor(131,'select public.get_operations_board(core_test.id(1300))') $$;
-- As if the time had been p_ago ago.
create function core_test.ad_due(p_ago interval) returns void language sql as $$
  update private.store_day_schedules set planned_at = date_trunc('minute', clock_timestamp()) - p_ago,
    due_at = date_trunc('minute', clock_timestamp()) - p_ago where restaurant_id = core_test.id(1300) $$;
create function core_test.ad_shift(n integer) returns void language plpgsql as $$
declare v_shift text;
begin
  v_shift := core_test.as_actor(n,'select public.request_shift(core_test.id(1300))')->>'shiftId';
  perform core_test.as_actor(130,format('select to_jsonb(public.review_shift(core_test.id(1300),%L,true))',v_shift));
  perform set_config('core.ad_shift_'||n,v_shift,false);
end $$;
create function core_test.ad_order(k text, n integer, method text, cents integer) returns void language plpgsql as $$
begin
  perform set_config('core.ad_'||k,core_test.as_actor(130,format(
   'select public.create_order(p_restaurant_id=>core_test.id(1300),p_request_id=>core_test.id(%s),
     p_customer_name=>%L,p_customer_phone=>%L,p_delivery_address=>%L,p_neighborhood=>%L,p_payment_method=>%L,p_amount_due_cents=>%L)',
   13000+n,'Cliente '||k,'119555540'||lpad(n::text,2,'0'),'Rua Auto '||n,'Centro',method,cents))::text,false);
end $$;
create function core_test.ad_id(k text) returns text language sql as $$
  select current_setting('core.ad_'||k)::jsonb->>'deliveryId' $$;

-- ---------------------------------------------------------
-- The store's choice
-- ---------------------------------------------------------
select core_test.check('off by default, and the board says nothing',
 core_test.as_actor(130,'select public.get_route_settings(core_test.id(1300))')->'dayClose'
   = '{"on":false,"time":"23:30","nextAt":null}'::jsonb
 and core_test.ad_board()->'dayClose' = 'null'::jsonb and core_test.ad_board()->'daySummary' = 'null'::jsonb);
select core_test.check('only the owner or a manager chooses',
 core_test.try_as(131,$s$select public.set_day_close_schedule(core_test.id(1300),true,'23:40')$s$)='42501'
 and core_test.try_as(8,$s$select public.set_day_close_schedule(core_test.id(1300),true,'23:40')$s$)='42501'
 and core_test.try_as(130,$s$select public.set_day_close_schedule(core_test.id(1300),true,null)$s$)='22023');
select core_test.check('the next close is the next time the clock of the store shows it',
 private.next_day_close('23:40','2026-12-28 00:10+00') = '2026-12-28 02:40+00'   -- Sunday 21:10 → Sunday 23:40
 and private.next_day_close('00:30','2026-12-28 00:10+00') = '2026-12-28 03:30+00' -- → Monday 00:30
 and private.next_day_close('23:40','2026-12-28 02:40+00') = '2026-12-29 02:40+00'); -- never the same one again
select set_config('core.ad_set',core_test.as_actor(130,$s$select public.set_day_close_schedule(core_test.id(1300),true,'23:40')$s$)::text,false);
select core_test.check('turning it on answers the settings with the next close',
 current_setting('core.ad_set')::jsonb->'dayClose'->>'time'='23:40'
 and (current_setting('core.ad_set')::jsonb->'dayClose'->>'nextAt')::timestamptz between clock_timestamp() and clock_timestamp()+interval '24 hours'
 and current_setting('core.ad_set')::jsonb ? 'maxStops');

-- ---------------------------------------------------------
-- Due, and nothing to close
-- ---------------------------------------------------------
select core_test.ad_due(interval '1 minute');
select set_config('core.ad_ran',private.close_due_days()::text,false);
select core_test.check('a day off has no close, and the schedule moves on',
 current_setting('core.ad_ran')='0' and core_test.ad_closes()=0
 and (select due_at > clock_timestamp() and due_at = planned_at from private.store_day_schedules where restaurant_id=core_test.id(1300)));

-- ---------------------------------------------------------
-- Pushing it
-- ---------------------------------------------------------
update private.store_day_schedules set planned_at=date_trunc('minute',clock_timestamp())+interval '8 minutes',
 due_at=date_trunc('minute',clock_timestamp())+interval '8 minutes' where restaurant_id=core_test.id(1300);
select set_config('core.ad_due',(core_test.ad_board()->'dayClose'->>'dueAt'),false);
select core_test.as_actor(131,format($s$select public.postpone_day_close(core_test.id(1300),%L)$s$,current_setting('core.ad_due')));
select core_test.as_actor(130,format($s$select public.postpone_day_close(core_test.id(1300),%L)$s$,current_setting('core.ad_due')));
select core_test.check('two counters looking at the same close push it once, 30 minutes',
 core_test.ad_board()->'dayClose'->>'closes'='false' and
 (core_test.ad_board()->'dayClose'->>'dueAt')::timestamptz = current_setting('core.ad_due')::timestamptz + interval '30 minutes'
 and (core_test.ad_board()->'dayClose'->>'plannedAt')::timestamptz = current_setting('core.ad_due')::timestamptz);
select core_test.as_actor(130,$s$select public.set_day_close_schedule(core_test.id(1300),true,'23:40')$s$);
select core_test.check('saving the same choice keeps the push',
 (core_test.ad_board()->'dayClose'->>'dueAt')::timestamptz = current_setting('core.ad_due')::timestamptz + interval '30 minutes');
select core_test.as_actor(131,$s$select public.restore_day_close(core_test.id(1300))$s$);
select core_test.check('and back to the scheduled time; outsiders do neither',
 (core_test.ad_board()->'dayClose'->>'dueAt')::timestamptz = current_setting('core.ad_due')::timestamptz
 and core_test.try_as(8,format($s$select public.postpone_day_close(core_test.id(1300),%L)$s$,current_setting('core.ad_due')))='42501'
 and core_test.try_as(8,$s$select public.restore_day_close(core_test.id(1300))$s$)='42501');

-- ---------------------------------------------------------
-- A night: 132 delivers cash and one without payment; 133 stays in line; one order waits
-- ---------------------------------------------------------
select core_test.ad_shift(132), core_test.ad_shift(133);
select core_test.ad_order('cash',1,'CASH',5000), core_test.ad_order('none',2,null,null), core_test.ad_order('wait',3,'PAID',null);
select core_test.ad_due(interval '1 minute');
select core_test.check('an order without a route holds the close, and the panel says so',
 private.close_due_days()=0 and core_test.ad_closes()=0 and core_test.ad_board()->'dayClose' @> '{"blockedBy":"ORDERS","closes":true}'
 and (select count(*)=2 from public.courier_shifts where restaurant_id=core_test.id(1300) and status='AVAILABLE'));

select set_config('core.ad_route',core_test.as_actor(130,format(
 $s$select public.create_route(core_test.id(1300),core_test.id(13101),%L,array[%L,%L,%L]::uuid[])$s$,
 core_test.s('ad_shift_132'),core_test.ad_id('cash'),core_test.ad_id('none'),core_test.ad_id('wait')))->>'routeId',false);
select core_test.as_actor(130,format($s$select public.release_route_pickup(core_test.id(1300),%L,1)$s$,core_test.s('ad_route')));
select core_test.as_actor(132,format($s$select public.start_route(%L,1)$s$,core_test.s('ad_route')));
select set_config('core.ad_ran',private.close_due_days()::text,false);
select core_test.check('a courier on the street is waited for',
 current_setting('core.ad_ran')='0' and core_test.ad_closes()=0 and core_test.ad_board()->'dayClose'->>'blockedBy'='ROUTES'
 and (select waited_for=array['Synthetic 132'] from private.store_day_schedules where restaurant_id=core_test.id(1300)));
select core_test.as_actor(132,format($s$select public.complete_delivery(core_test.id(%s),%L,%L)$s$,
 13200+i,core_test.s('ad_route'),core_test.ad_id(k))) from (values ('cash',1),('none',2),('wait',3)) v(k,i) order by i;
select core_test.check('delivered but not back yet: still waited for', private.close_due_days()=0 and core_test.ad_closes()=0);
select core_test.as_actor(132,format($s$select core_test.arrive_at_store_here(%L)$s$,core_test.s('ad_route')));
select core_test.check('back at the store: the day closes by itself, once', private.close_due_days()=1 and private.close_due_days()=0 and core_test.ad_closes()=1);

select set_config('core.ad_close',core_test.ad_board()->>'daySummary',false);
select set_config('core.ad_report',core_test.as_actor(131,format(
 $s$select public.get_day_close_report(core_test.id(1300),%L)$s$,current_setting('core.ad_close')))::text,false);
select core_test.check('every shift ended, nobody signed it, and the next close is in the future',
 (select bool_and(status='ENDED' and ended_by is null) from public.courier_shifts where restaurant_id=core_test.id(1300))
 and current_setting('core.ad_report')::jsonb->>'automatic'='true' and current_setting('core.ad_report')::jsonb->'closedBy'='null'::jsonb
 and current_setting('core.ad_report')::jsonb->'waitedFor'='["Synthetic 132"]'::jsonb
 and (core_test.ad_board()->'dayClose'->>'dueAt')::timestamptz > clock_timestamp());
select core_test.check('the courier reads that the store ended the shift',
 core_test.home(133)->'shiftEndedByStore'->>'restaurantName'='Synthetic Auto');
select core_test.check('the report lists the deliveries, with the customer read from the order and never saved',
 (select jsonb_agg(jsonb_build_array(x->>'customer',x->>'method',x->'amountCents') order by x->>'customer')
   from jsonb_array_elements(current_setting('core.ad_report')::jsonb->'deliveries') x)
   = '[["Cliente cash","CASH",5000],["Cliente none",null,null],["Cliente wait","PAID",null]]'::jsonb
 and (select report::text not like '%Cliente%' from private.store_day_closes where id=core_test.s('ad_close'))
 and current_setting('core.ad_report')::jsonb->'payments'='{"paid":1,"cashCents":5000,"cardCents":0,"pixCents":0,"notInformed":1}'::jsonb);

-- ---------------------------------------------------------
-- The summary, until someone sees it
-- ---------------------------------------------------------
select core_test.check('an outsider cannot dismiss it',
 core_test.try_as(8,format($s$select public.mark_day_close_seen(core_test.id(1300),%L)$s$,current_setting('core.ad_close')))='42501'
 and core_test.ad_board()->>'daySummary'=current_setting('core.ad_close'));
select core_test.try_as(131,format($s$select public.mark_day_close_seen(core_test.id(1300),%L)$s$,current_setting('core.ad_close')));
select core_test.check('seen once, it does not open again', core_test.ad_board()->'daySummary'='null'::jsonb);

-- ---------------------------------------------------------
-- Correcting a payment after the close
-- ---------------------------------------------------------
create function core_test.ad_correct(actor integer, k text, method text, cents integer) returns jsonb language sql as $$
  select core_test.as_actor(actor,format('select public.correct_day_payment(core_test.id(1300),%L,%L,%L,%L)',
    current_setting('core.ad_close'),core_test.ad_id(k),method,cents)) $$;
select set_config('core.ad_fixed',core_test.ad_correct(131,'none','CASH',4500)::text,false);
select core_test.check('order, delivery and totals change together; what it was and who changed it stay',
 current_setting('core.ad_fixed')::jsonb->'payments'='{"paid":1,"cashCents":9500,"cardCents":0,"pixCents":0,"notInformed":0}'::jsonb
 and (current_setting('core.ad_fixed')::jsonb->'couriers'->0->>'cashCents')::int=9500
 and (current_setting('core.ad_fixed')::jsonb->'couriers'->0->>'totalCents')::int=4500
 and exists (select 1 from jsonb_array_elements(current_setting('core.ad_fixed')::jsonb->'deliveries') x
   where x->>'customer'='Cliente none' and x->'was'='{"method":null,"amountCents":null}'::jsonb and x->>'correctedBy'='Synthetic 131')
 and (select payment_method='CASH' and amount_due_cents=4500 from public.orders where id=(current_setting('core.ad_none')::jsonb->>'orderId')::uuid)
 and core_test.as_actor(130,'select public.get_closed_days(core_test.id(1300))')->0
   @> '{"automatic":true,"deliveries":3,"collectedCents":9500,"corrected":true}'::jsonb);
select core_test.ad_correct(130,'cash','PIX',5000);
select core_test.check('back to the first value there is no correction left',
 not exists (select 1 from jsonb_array_elements(core_test.ad_correct(130,'cash','CASH',5000)->'deliveries') x
   where x->>'customer'='Cliente cash' and (x ? 'was' or x->>'correctedBy' is not null)));
select core_test.check('refused: no value, a value on a paid order, another store, an unknown delivery',
 core_test.try_as(131,format($s$select public.correct_day_payment(core_test.id(1300),%L,%L,'CASH',null)$s$,current_setting('core.ad_close'),core_test.ad_id('cash')))='22023'
 and core_test.try_as(131,format($s$select public.correct_day_payment(core_test.id(1300),%L,%L,'PAID',100)$s$,current_setting('core.ad_close'),core_test.ad_id('cash')))='22023'
 and core_test.try_as(131,format($s$select public.correct_day_payment(core_test.id(1300),%L,%L,null,null)$s$,current_setting('core.ad_close'),core_test.ad_id('cash')))='22023'
 and core_test.try_as(4,format($s$select public.correct_day_payment(core_test.id(1300),%L,%L,'PIX',100)$s$,current_setting('core.ad_close'),core_test.ad_id('cash')))='42501'
 and core_test.try_as(4,format($s$select public.correct_day_payment(core_test.id(102),%L,%L,'PIX',100)$s$,current_setting('core.ad_close'),core_test.ad_id('cash')))='P0002'
 and core_test.try_as(131,format($s$select public.correct_day_payment(core_test.id(1300),%L,core_test.id(1),'PIX',100)$s$,current_setting('core.ad_close')))='P0002');

-- ---------------------------------------------------------
-- A second close on the same day, and the three-hour limit
-- ---------------------------------------------------------
select core_test.ad_shift(132);
select core_test.ad_order('late',4,'PIX',2000);
select core_test.ad_due(interval '2 hours 50 minutes');
select core_test.check('ten minutes before the limit it still asks', private.close_due_days()=0 and core_test.ad_closes()=1);
select core_test.ad_due(interval '3 hours');
select core_test.check('three hours later it closes anyway', private.close_due_days()=1 and core_test.ad_closes()=2);
select set_config('core.ad_last',(select report::text from private.store_day_closes where restaurant_id=core_test.id(1300) order by closed_at desc limit 1),false);
select core_test.check('the report says what was left, and the order stays on the panel',
 jsonb_array_length(current_setting('core.ad_last')::jsonb->'waitingOrders')=1
 and current_setting('core.ad_last')::jsonb->'waitingOrders'->0->>'neighborhood'='Centro'
 and (select status='WAITING' from public.deliveries where id=core_test.ad_id('late')::uuid));
-- Across midnight in São Paulo the second shift is another day, and the encosta counts again.
select core_test.check('the encosta of a day counts in one report only, as in the earnings',
 (select count(distinct (approved_at at time zone 'America/Sao_Paulo')::date)*3000 from public.courier_shifts
   where restaurant_id=core_test.id(1300) and courier_id=core_test.id(1332))
 = (select sum((c->>'shiftFeeCents')::int) from private.store_day_closes x, jsonb_array_elements(x.report->'couriers') c
   where x.restaurant_id=core_test.id(1300) and c->>'name'='Synthetic 132'));

-- ---------------------------------------------------------
-- Closing by hand while it waits
-- ---------------------------------------------------------
select core_test.ad_shift(133);
select core_test.ad_due(interval '1 minute');
select core_test.as_actor(131,$s$select public.close_store_day(core_test.id(1300),core_test.id(13901))$s$);
select core_test.check('"Fechar agora" was the close of the day: the automatic one goes to the next',
 private.close_due_days()=0 and core_test.ad_closes()=3 and core_test.ad_board()->'daySummary'='null'::jsonb
 and (core_test.ad_board()->'dayClose'->>'dueAt')::timestamptz > clock_timestamp());

-- An old report (before this migration) still reads, and has nothing to correct.
update private.store_day_closes set report = report - '{deliveries,waitingOrders,occurrences,waitedFor}'::text[] where client_request_id=core_test.id(13901);
select core_test.check('a report saved before this reads as it was',
 not (core_test.as_actor(130,format($s$select public.get_day_close_report(core_test.id(1300),%L)$s$,
   (select id from private.store_day_closes where client_request_id=core_test.id(13901)))) ? 'deliveries')
 and jsonb_array_length(core_test.as_actor(130,'select public.get_closed_days(core_test.id(1300))'))=3);

-- Off, or suspended by the platform: never.
select core_test.ad_shift(133);
select core_test.ad_due(interval '4 hours');
update public.restaurants set is_active=false where id=core_test.id(1300);
select core_test.check('a suspended store does not close', private.close_due_days()=0);
update public.restaurants set is_active=true where id=core_test.id(1300);
select core_test.as_actor(130,$s$select public.set_day_close_schedule(core_test.id(1300),false,'23:40')$s$);
select core_test.ad_due(interval '4 hours');
select core_test.check('turned off, it does not close, and the time is remembered',
 private.close_due_days()=0 and core_test.ad_closes()=3
 and core_test.as_actor(130,'select public.get_route_settings(core_test.id(1300))')->'dayClose'='{"on":false,"time":"23:40","nextAt":null}'::jsonb);

select core_test.check('the job and the tables are out of the API',
 not has_table_privilege('authenticated','private.store_day_schedules','SELECT')
 and not has_function_privilege('authenticated','private.close_due_days()','EXECUTE')
 and not has_function_privilege('authenticated','private.close_day(uuid,uuid,uuid,boolean,text[])','EXECUTE')
 and not has_function_privilege('anon','public.correct_day_payment(uuid,uuid,uuid,text,integer)','EXECUTE')
 and not has_function_privilege('anon','public.get_closed_days(uuid)','EXECUTE'));

-- The reads work in a read-only transaction, as the API runs them.
begin transaction read only;
select core_test.act(131);
set local role authenticated;
select set_config('core.ad_ro', jsonb_build_array(public.get_closed_days(core_test.id(1300)),
 public.get_operations_board(core_test.id(1300))->'dayClose', public.get_route_settings(core_test.id(1300))->'dayClose')::text, true);
reset role;
select core_test.check('closed days, board and settings read in a read-only transaction', jsonb_array_length(current_setting('core.ad_ro')::jsonb)=3);
commit;
