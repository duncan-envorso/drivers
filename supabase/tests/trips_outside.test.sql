-- Drop-offs outside every zone: pickups stay inside, the longest trip, the
-- return charge, and how such trips show. Runs in its own zone, far from the
-- other tests, and pauses it at the end. Pricing is the test default from
-- trips.test.sql: R10 plus R5 a km, at least R15, R10 an extra passenger.
\set QUIET on
\set ON_ERROR_STOP 1
set client_min_messages = notice;

insert into auth.users (id, phone, raw_user_meta_data) values
  ('e3000000-0000-0000-0000-000000000001', '27870000001', '{"full_name":"Far Rider"}');

-- Hill Town: 18.4 to 18.6 east, -32.55 to -32.45 south.
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_zone(null, 'Hill Town',
  '{"type":"Polygon","coordinates":[[[18.4,-32.55],[18.6,-32.55],[18.6,-32.45],[18.4,-32.45],[18.4,-32.55]]]}');
select test.eq((public.admin_fare_settings() ->> 'max_trip_km')::int, 80, 'the longest trip starts at 80 km');
select test.eq((public.admin_fare_settings() ->> 'return_pct')::int, 0, 'the return charge starts off');
select test.fails($$select public.admin_save_fare_settings(public.admin_fare_settings() || '{"return_pct":101}')$$,
                  'drive back must be between', 'the return charge is at most 100%');
select test.fails($$select public.admin_save_fare_settings(public.admin_fare_settings() || '{"max_trip_km":4}')$$,
                  'longest trip must be between', 'the longest trip is at least 5 km');

-- ---------------------------------------------------------------- quoting
select test.as_user('e3000000-0000-0000-0000-000000000001');
-- Road distances the server worked out (/api/road-distance).
select test.road(-32.5, 18.5, -32.5, 18.75, 30000);
select test.fails($$select public.quote_fare(-32.5, 18.75, -32.5, 18.5)$$, 'pick up there',
                  'a pickup outside every zone is still refused');
create temp table q as select public.quote_fare(-32.5, 18.5, -32.5, 18.75, 30000) as v;
select test.eq((select (v ->> 'outside_area')::boolean from q), true, 'a drop-off outside every zone is quoted');
select test.eq((select v ->> 'to_zone' from q), 'Outside our area', 'and says where it is');
select test.eq((select (v ->> 'fare_cents')::int from q), 16000, 'priced by distance as usual: R10 + 30 km × R5');
select test.eq((select (v ->> 'return_cents')::int from q), 0, 'with no return charge while it is off');
select test.eq((public.quote_fare(-32.5, 18.45, -32.5, 18.55, 9000) ->> 'outside_area')::boolean, false,
               'a trip inside the zone is not outside');

-- The return charge at 50%: half of R5 a km on the way back from 18.75 to
-- the zone's edge at 18.6 (about 14 km, × 1.3 on roads).
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_fare_settings(public.admin_fare_settings() || '{"return_pct":50}');
select test.eq((public.admin_fare_settings() ->> 'base_fare_cents')::int, 1000, 'saving it keeps the pricing');
select test.as_user('e3000000-0000-0000-0000-000000000001');
create temp table q2 as select public.quote_fare(-32.5, 18.5, -32.5, 18.75, 30000) as v;
select test.eq((select (v ->> 'return_cents')::int between 4000 and 5000 from q2), true,
               'the return charge is about R45 for 18 km back at R2.50');
select test.eq((select (v ->> 'fare_cents')::int - (v ->> 'return_cents')::int from q2), 16000,
               'and is added on top of the fare');
select test.eq((public.quote_fare(-32.5, 18.45, -32.5, 18.55, 9000) ->> 'return_cents')::int, 0,
               'a trip inside the zone has no return charge');

-- The longest trip.
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_fare_settings(public.admin_fare_settings() || '{"max_trip_km":20}');
select test.as_user('e3000000-0000-0000-0000-000000000001');
select test.fails($$select public.quote_fare(-32.5, 18.5, -32.5, 18.75, 30000)$$, 'further than we go',
                  'a trip longer than the longest is refused');
select test.fails($$select public.request_trip(-32.5, 18.5, -32.5, 18.75, null, null, false, 30000)$$,
                  'up to 20 km', 'and cannot be booked');
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_fare_settings(public.admin_fare_settings() || '{"max_trip_km":80}');

-- ---------------------------------------------------------------- booking
select test.as_user('e3000000-0000-0000-0000-000000000001');
create temp table b as
  select public.request_trip(-32.5, 18.5, -32.5, 18.75, null, 'Cape Town CBD', false, 30000,
                             (select (v ->> 'fare_cents')::int from q2)) as v;
select test.eq((select v ->> 'to_zone' from b), 'Cape Town CBD', 'the trip is named by the rider''s note');
select test.eq((select (v ->> 'outside_area')::boolean from b), true, 'and marked outside');
select test.eq((select (v ->> 'return_cents')::int from b), (select (v ->> 'return_cents')::int from q2),
               'and keeps the return charge');
select test.eq((select to_zone from public.trips where id = (select (v ->> 'id')::uuid from b)), null::uuid,
               'it has no drop-off zone');
select test.as_user('a2000000-0000-0000-0000-000000000001');
select test.eq((select e ->> 'to_zone' from jsonb_array_elements(public.admin_trips()) e
                 where e ->> 'id' = (select v ->> 'id' from b)), 'Cape Town CBD',
               'the dashboard lists it');
select test.as_user('e3000000-0000-0000-0000-000000000001');
select public.cancel_trip((select (v ->> 'id')::uuid from b));
select test.as_postgres();
select test.eq(public.place_name(null, '  '), 'Outside our area', 'with no note it is "Outside our area"');

-- ---------------------------------------------------------------- shared rides
-- Two riders east of the pickup, the far one outside: the driver drives back
-- once, from the far stop, and the total pays for that once.
create temp table base_plan as select * from public.share_plan(
  array[public.make_point(-32.5, 18.55), public.make_point(-32.5, 18.75)], array[6000, 30000], array[1, 1],
  array[4000, 20600], 1000, 500, 1500, 1, 1000, 2000, 1000);
create temp table back_plan as select * from public.share_plan(
  array[public.make_point(-32.5, 18.55), public.make_point(-32.5, 18.75)], array[6000, 30000], array[1, 1],
  array[4000, 20600], 1000, 500, 1500, 1, 1000, 2000, 1000, array[0, 18000], 250);
select test.eq((select max(total_cents) from back_plan) - (select max(total_cents) from base_plan), 4500,
               'a shared ride adds one return charge: 18 km at R2.50');
select test.eq((select max(route_m) from back_plan), (select max(route_m) from base_plan),
               'the route is the same');
-- Two stops the same distance out, one inside, one 20 km from our areas:
-- ending at the one inside saves the drive back.
select test.eq((select idx from public.share_plan(
  array[public.make_point(-32.5, 18.55), public.make_point(-32.6, 18.5)], array[6000, 13000], array[1, 1],
  array[4000, 7500], 1000, 500, 1500, 1, 1000, 2000, 1000, array[0, 20000], 500) where stop = 2), 1,
  'the order ends inside the zone when the drive back costs more');

-- ---------------------------------------------------------------- tidy up
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_fare_settings(public.admin_fare_settings() || '{"return_pct":0}');
select test.as_postgres();
update public.fare_zones set active = false where name = 'Hill Town';

-- ---------------------------------------------------------------- the pickup area
select test.as_user('e3000000-0000-0000-0000-000000000001');
select test.eq((select count(*)::int from jsonb_array_elements(public.pickup_areas()) a
                 where a ->> 'type' = 'MultiPolygon'), jsonb_array_length(public.pickup_areas()),
               'riders read the active zones'' outlines for pickup search');
select test.eq(public.pickup_areas()::text like '%18.4,-32.55%', false, 'a paused zone is left out');
select test.as_postgres();
select test.eq(has_function_privilege('anon', 'public.pickup_areas()', 'execute'), false,
               'signed-out callers cannot read them');
