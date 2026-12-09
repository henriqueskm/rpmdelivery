-- Contracts for the store seeing the courier's location off (migration 20261227120000).
-- Store O (123): owner 93, courier 94 (couriers.id 494) on route_o (ON_ROUTE, from the items contracts).
-- Courier 142 (store K) and owner B (4) are outsiders.

select set_config('core.lo_route',(select r.id::text from public.routes r
 where r.restaurant_id=core_test.id(123) and r.courier_id=core_test.id(494) and r.status='ON_ROUTE'),false);

select core_test.check('only the courier of the route reports, with a known problem',
 core_test.raised(93,format($s$select public.report_courier_location_state(%L,'SWITCHED_OFF')$s$,core_test.s('lo_route')))
   = 'RPM_COURIER_REQUIRED'
 and core_test.raised(142,format($s$select public.report_courier_location_state(%L,'SWITCHED_OFF')$s$,core_test.s('lo_route')))
   = 'RPM_ROUTE_NOT_FOUND'
 and core_test.raised(94,format($s$select public.report_courier_location_state(%L,'AIRPLANE')$s$,core_test.s('lo_route')))
   = 'RPM_LOCATION_FIELDS'
 and (select location_off_since is null from public.routes where id=core_test.s('lo_route')));

select core_test.check('the store sees nothing while the location works',
 (select jsonb_array_length(core_test.as_actor(93,format('select public.get_operations_board(%L)',core_test.id(123)))->'locationOff')=0));

select core_test.as_actor(94,format($s$select public.report_courier_location_state(%L,'SWITCHED_OFF')$s$,core_test.s('lo_route')));
select set_config('core.lo_since',(select location_off_since::text from public.routes where id=core_test.s('lo_route')),false);
select core_test.check('location off: the store sees the route, since when and why',
 (select l->>'reason'='SWITCHED_OFF' and (l->>'since')::timestamptz=current_setting('core.lo_since')::timestamptz
   from jsonb_array_elements(core_test.as_actor(93,format('select public.get_operations_board(%L)',core_test.id(123)))->'locationOff') l
   where (l->>'routeId')::uuid=core_test.s('lo_route')));
select core_test.check('another store never sees it',
 core_test.raised(4,format('select public.get_operations_board(%L)',core_test.id(123))) <> 'no error');

-- The app repeats the state (restart) and then the permission goes too: the first moment stays.
select core_test.as_actor(94,format($s$select public.report_courier_location_state(%L,'SWITCHED_OFF')$s$,core_test.s('lo_route')));
select core_test.as_actor(94,format($s$select public.report_courier_location_state(%L,'NO_PERMISSION')$s$,core_test.s('lo_route')));
select core_test.check('still off: the time it went off is kept, the reason follows',
 (select location_off_since=current_setting('core.lo_since')::timestamptz and location_off_reason='NO_PERMISSION'
   from public.routes where id=core_test.s('lo_route')));

select core_test.check('back on: the answer says so',
 (core_test.as_actor(94,format('select public.report_courier_location_state(%L,null)',core_test.s('lo_route')))->'locationOffSince')='null'::jsonb);
select core_test.check('back on: it leaves the route and the board',
 (select location_off_since is null and location_off_reason is null from public.routes where id=core_test.s('lo_route'))
 and (select jsonb_array_length(core_test.as_actor(93,format('select public.get_operations_board(%L)',core_test.id(123)))->'locationOff')=0));

-- A route that left the street (courier 13's finished route in store A): the report changes nothing and
-- does not fail (the app would only retry).
select set_config('core.lo_done',(select r.id::text from public.routes r
 where r.courier_id=core_test.id(213) and r.status='COMPLETED' limit 1),false);
select core_test.check('off the street the report is a quiet no-op',
 core_test.raised(13,format($s$select public.report_courier_location_state(%L,'SWITCHED_OFF')$s$,core_test.s('lo_done')))
   = 'no error');
select core_test.check('...and leaves the finished route untouched',
 (select location_off_since is null from public.routes where id=core_test.s('lo_done')));

select core_test.check('the command is for signed-in users only and the board core stays private',
 not has_function_privilege('anon','public.report_courier_location_state(uuid,text)','EXECUTE')
 and has_function_privilege('authenticated','public.report_courier_location_state(uuid,text)','EXECUTE')
 and not has_function_privilege('authenticated','private.operations_board_missing_items(uuid)','EXECUTE'));
