-- Contracts for the routes' street paths (migration 20261230120000). Store A (101): owner 1, operator 2.
-- Owner B (4), outsider (8). core_test.try_as comes from courier-card-contracts.sql.

select set_config('core.path_points', '[{"latitude": -23.0, "longitude": -46.8}, {"latitude": -23.005, "longitude": -46.8}, {"latitude": -23.03, "longitude": -46.8}, {"latitude": -23.0, "longitude": -46.8}]', false);
select set_config('core.paths', jsonb_build_array(
  jsonb_build_object('fromLatitude', -23.000001, 'fromLongitude', -46.8, 'toLatitude', -23.005, 'toLongitude', -46.8, 'seconds', 95, 'meters', 700, 'path', 'abc'),
  jsonb_build_object('fromLatitude', -23.03, 'fromLongitude', -46.8, 'toLatitude', -23.0, 'toLongitude', -46.8, 'seconds', 300, 'meters', 3400, 'path', 'xyz'),
  jsonb_build_object('fromLatitude', -23.03, 'fromLongitude', -46.8, 'toLatitude', -23.0, 'toLongitude', -46.8, 'seconds', 300, 'meters', 3400, 'path', 'xyz')
)::text, false);

select core_test.check('the operator saves the paths; the same pair twice counts once',
 core_test.as_actor(2, format('select public.save_route_paths(%L, %L::jsonb)', core_test.id(101), current_setting('core.paths')))->>'saved' = '2');
select core_test.check('and reads them back by leg, in the route''s order; the unknown one is absent',
 core_test.as_actor(1, format('select public.read_route_paths(%L, %L::jsonb)', core_test.id(101), current_setting('core.path_points')))
  = '[{"leg": 0, "path": "abc", "meters": 700, "seconds": 95}, {"leg": 2, "path": "xyz", "meters": 3400, "seconds": 300}]'::jsonb);
select core_test.check('only consecutive points count: the way back is another path',
 core_test.as_actor(1, format('select public.read_route_paths(%L, %L::jsonb)', core_test.id(101),
  '[{"latitude": -23.005, "longitude": -46.8}, {"latitude": -23.0, "longitude": -46.8}]')) = '[]'::jsonb);
select core_test.check('another store never sees them',
 core_test.as_actor(4, format('select public.read_route_paths(%L, %L::jsonb)', core_test.id(102), current_setting('core.path_points'))) = '[]'::jsonb);
select core_test.check('nor reads or writes the store''s paths',
 core_test.try_as(4, format('select public.read_route_paths(%L, %L::jsonb)', core_test.id(101), current_setting('core.path_points'))) = '42501'
 and core_test.try_as(8, format('select public.save_route_paths(%L, %L::jsonb)', core_test.id(101), current_setting('core.paths'))) = '42501');
select core_test.check('bad values and oversized lists are refused',
 core_test.try_as(2, format('select public.save_route_paths(%L, %L::jsonb)', core_test.id(101),
  '[{"fromLatitude": -23.0, "fromLongitude": -46.8, "toLatitude": -23.1, "toLongitude": -46.8, "seconds": -5, "meters": 10, "path": "a"}]')) = '22023'
 and core_test.try_as(2, format('select public.save_route_paths(%L, %L::jsonb)', core_test.id(101),
  '[{"fromLatitude": -23.0, "fromLongitude": -46.8, "toLatitude": -23.1, "toLongitude": -46.8, "seconds": 5, "meters": 10}]')) = '22023'
 and core_test.try_as(2, format('select public.read_route_paths(%L, %L::jsonb)', core_test.id(101),
  (select jsonb_agg(jsonb_build_object('latitude', -23, 'longitude', -46.8)) from generate_series(1, 41))::text)) = '22023');
update private.route_paths set fetched_at = now() - interval '91 days' where restaurant_id = core_test.id(101) and path = 'xyz';
select core_test.check('paths older than 90 days are asked again',
 jsonb_array_length(core_test.as_actor(1, format('select public.read_route_paths(%L, %L::jsonb)', core_test.id(101), current_setting('core.path_points')))) = 1);
select core_test.check('the table is never reachable directly, and only signed-in users call these',
 not has_table_privilege('authenticated', 'private.route_paths', 'SELECT')
 and not has_table_privilege('authenticated', 'private.route_paths', 'INSERT')
 and not has_function_privilege('anon', 'public.read_route_paths(uuid, jsonb)', 'EXECUTE')
 and not has_function_privilege('anon', 'public.save_route_paths(uuid, jsonb)', 'EXECUTE'));
