-- Hotspots: cheaper pickups at places and times an admin chooses. Runs in its
-- own zone, far from the other tests, and pauses it and its hotspots at the
-- end. Pricing is the test default from trips.test.sql: R10 plus R5 a km, at
-- least R15, R10 an extra passenger, no night or busy rate.
\set QUIET on
\set ON_ERROR_STOP 1
set client_min_messages = notice;

insert into auth.users (id, phone, raw_user_meta_data) values
  ('e4000000-0000-0000-0000-000000000001', '27880000001', '{"full_name":"Spot Rider"}');

-- Spot Town: 18.4 to 18.6 east, -31.55 to -31.45 south. Shoprite in the middle.
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_zone(null, 'Spot Town',
  '{"type":"Polygon","coordinates":[[[18.4,-31.55],[18.6,-31.55],[18.6,-31.45],[18.4,-31.45],[18.4,-31.55]]]}');

-- ---------------------------------------------------------------- the dashboard
select test.as_user('e4000000-0000-0000-0000-000000000001');
select test.fails($$select public.admin_hotspots()$$, 'only admins', 'riders cannot see hotspots');
select test.fails($$select public.admin_save_hotspot('{"name":"Mine","lat":-31.5,"lng":18.5,"radius_m":300,"discount_pct":100,"windows":[{"day":1,"start":"00:00","end":"24:00"}]}')$$,
                  'only admins', 'riders cannot add hotspots');
select test.fails($$select * from public.hotspots$$, 'permission denied', 'apps cannot read hotspots directly');

select test.as_user('a2000000-0000-0000-0000-000000000001');
select test.fails($$select public.admin_save_hotspot('{"name":"Shoprite","lat":-31.5,"lng":18.5,"radius_m":300,"discount_pct":50,"windows":[]}')$$,
                  'at least one time', 'a hotspot needs a time');
select test.fails($$select public.admin_save_hotspot('{"name":"Shoprite","lat":-31.5,"lng":18.5,"radius_m":300,"discount_pct":50,"discount_cents":500,"windows":[{"day":6,"start":"12:00","end":"14:00"}]}')$$,
                  'percent or a rand amount', 'a discount is a percent or rands, not both');
select test.fails($$select public.admin_save_hotspot('{"name":"Shoprite","lat":-31.5,"lng":18.5,"radius_m":300,"windows":[{"day":6,"start":"12:00","end":"14:00"}]}')$$,
                  'percent or a rand amount', 'and not neither');
select test.fails($$select public.admin_save_hotspot('{"name":"Shoprite","lat":-31.5,"lng":18.5,"radius_m":300,"discount_pct":50,"windows":[{"day":6,"start":"22:00","end":"02:00"}]}')$$,
                  'end after it starts', 'a time past midnight is split in two');
select test.fails($$select public.admin_save_hotspot('{"name":"Shoprite","lat":-31.5,"lng":18.5,"radius_m":10,"discount_pct":50,"windows":[{"day":6,"start":"12:00","end":"14:00"}]}')$$,
                  '50 to 3 000', 'a hotspot is at least 50 m across');
select test.fails($$select public.admin_save_hotspot('{"name":"Shoprite","lat":-31.5,"lng":18.5,"radius_m":300,"discount_pct":50,"windows":[{"day":8,"start":"12:00","end":"14:00"}]}')$$,
                  'choose a day', 'a day is Monday to Sunday');

-- Shoprite: half off the base fare, Saturdays 12:00 to 14:00.
create temp table shoprite as select public.admin_save_hotspot(
  '{"name":"Shoprite","lat":-31.5,"lng":18.5,"radius_m":300,"discount_pct":50,"windows":[{"day":6,"start":"12:00","end":"14:00"}]}') as id;
grant select on shoprite to authenticated;
select test.eq((select h ->> 'name' from jsonb_array_elements(public.admin_hotspots()) h), 'Shoprite',
               'admin lists hotspots');
select test.eq((select h -> 'windows' -> 0 ->> 'start' from jsonb_array_elements(public.admin_hotspots()) h), '12:00',
               'with their times');
select test.eq((select (h ->> 'lat')::numeric from jsonb_array_elements(public.admin_hotspots()) h), -31.5,
               'and where they are');

-- ---------------------------------------------------------------- pricing
-- 3 km east of Shoprite on a Saturday at 13:00: R10 + 3 km × R5 = R25,
-- half the base off is R20.
select test.as_postgres();
create temp table sat as select * from public.price_trip(public.make_point(-31.5, 18.5), public.make_point(-31.5, 18.53),
  3000, 1, '2026-12-05 13:00+02');
select test.eq((select fare_cents from sat), 2000, 'half the base fare comes off at the hotspot''s time');
select test.eq((select hotspot_off_cents from sat), 500, 'and says it saved R5');
select test.eq((select hotspot_name from sat), 'Shoprite', 'and which hotspot');
select test.eq((select fare_cents from public.price_trip(public.make_point(-31.5, 18.5), public.make_point(-31.5, 18.53),
  3000, 1, '2026-12-05 14:00+02')), 2500, 'it stops when the time ends');
select test.eq((select fare_cents from public.price_trip(public.make_point(-31.5, 18.5), public.make_point(-31.5, 18.53),
  3000, 1, '2026-12-05 11:59+02')), 2500, 'and has not started before');
select test.eq((select fare_cents from public.price_trip(public.make_point(-31.5, 18.5), public.make_point(-31.5, 18.53),
  3000, 1, '2026-12-06 13:00+02')), 2500, 'only on its day');
select test.eq((select fare_cents from public.price_trip(public.make_point(-31.5, 18.5), public.make_point(-31.5, 18.53),
  3000, 1, '2026-12-05 11:30+00')), 2000, 'in Cape Town time');
select test.eq((select fare_cents from public.price_trip(public.make_point(-31.5, 18.51), public.make_point(-31.5, 18.54),
  3000, 1, '2026-12-05 13:00+02')), 2500, 'a pickup outside the hotspot pays the usual');
select test.eq((select fare_cents from public.price_trip(public.make_point(-31.5, 18.53), public.make_point(-31.5, 18.5),
  3000, 1, '2026-12-05 13:00+02')), 2500, 'so does a drop-off at the hotspot');
-- 1 km: R10 + R5 is the R15 minimum either way, so nothing is saved.
create temp table short as select * from public.price_trip(public.make_point(-31.5, 18.5), public.make_point(-31.5, 18.51),
  1000, 1, '2026-12-05 13:00+02');
select test.eq((select fare_cents from short), 1500, 'the minimum fare still applies');
select test.eq((select hotspot_off_cents from short), 0, 'so a short trip saves nothing');
select test.eq((select hotspot_name from short), null::text, 'and doesn''t claim the hotspot');
-- Extra passengers still pay their extra.
select test.eq((select fare_cents from public.price_trip(public.make_point(-31.5, 18.5), public.make_point(-31.5, 18.53),
  3000, 3, '2026-12-05 13:00+02')), 4000, 'extra passengers still pay their R10 each');

-- A rand amount off, overlapping: the bigger discount wins, and a discount is
-- never more than the base.
select test.as_user('a2000000-0000-0000-0000-000000000001');
create temp table taxi as select public.admin_save_hotspot(
  '{"name":"Taxi rank","lat":-31.5,"lng":18.501,"radius_m":500,"discount_cents":800,"windows":[{"day":6,"start":"13:00","end":"15:00"}]}') as id;
grant select on taxi to authenticated;
select test.as_postgres();
select test.eq((select hotspot_name from public.price_trip(public.make_point(-31.5, 18.5), public.make_point(-31.5, 18.53),
  3000, 1, '2026-12-05 13:30+02')), 'Taxi rank', 'where hotspots overlap the bigger discount wins');
select test.eq((select fare_cents from public.price_trip(public.make_point(-31.5, 18.5), public.make_point(-31.5, 18.53),
  3000, 1, '2026-12-05 13:30+02')), 1700, 'R8 off the R10 base');
select test.eq((select hotspot_name from public.price_trip(public.make_point(-31.5, 18.5), public.make_point(-31.5, 18.53),
  3000, 1, '2026-12-05 12:30+02')), 'Shoprite', 'outside its time the other one applies');
select test.eq(public.hotspot_off(1000, null, 2000), 1000, 'a discount never takes the base below zero');
select test.eq(public.hotspot_off(1000, 100, null), 1000, '100% is the whole base');
select test.eq(public.hotspot_off(1000, 33, null), 330, 'a percent of the base');

-- Paused hotspots don't count.
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_hotspot(jsonb_build_object('id', (select id from taxi), 'name', 'Taxi rank', 'lat', -31.5,
  'lng', 18.501, 'radius_m', 500, 'discount_cents', 800, 'active', false,
  'windows', '[{"day":6,"start":"13:00","end":"15:00"}]'::jsonb));
select test.as_postgres();
select test.eq((select fare_cents from public.price_trip(public.make_point(-31.5, 18.5), public.make_point(-31.5, 18.53),
  3000, 1, '2026-12-05 13:30+02')), 2000, 'a paused hotspot gives no discount');

-- ---------------------------------------------------------------- quoting and booking
-- Make Shoprite always on, R8 off, so it applies whenever the tests run.
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_hotspot(jsonb_build_object('id', (select id from shoprite), 'name', 'Shoprite', 'lat', -31.5,
  'lng', 18.5, 'radius_m', 300, 'discount_cents', 800,
  'windows', (select jsonb_agg(jsonb_build_object('day', d, 'start', '00:00', 'end', '24:00')) from generate_series(1, 7) d)));
select test.eq((select jsonb_array_length(h -> 'windows') from jsonb_array_elements(public.admin_hotspots()) h
                 where h ->> 'name' = 'Shoprite'), 7, 'saving replaces the times');
select test.eq((select h -> 'windows' -> 0 ->> 'end' from jsonb_array_elements(public.admin_hotspots()) h
                 where h ->> 'name' = 'Shoprite'), '24:00', 'midnight at the end of a day reads 24:00');

select test.as_user('e4000000-0000-0000-0000-000000000001');
-- Road distances the server worked out (/api/road-distance).
select test.road(-31.5, 18.5, -31.5, 18.53, 3000);
select test.road(-31.5, 18.51, -31.5, 18.54, 3000);
create temp table q as select public.quote_fare(-31.5, 18.5, -31.5, 18.53, 3000) as v;
select test.eq((select (v ->> 'fare_cents')::int from q), 1700, 'the app''s quote has the hotspot price');
select test.eq((select v -> 'hotspot' ->> 'name' from q), 'Shoprite', 'and names the hotspot');
select test.eq((select (v -> 'hotspot' ->> 'off_cents')::int from q), 800, 'and what it saves');
select test.eq(public.quote_fare(-31.5, 18.51, -31.5, 18.54, 3000) -> 'hotspot', null::jsonb,
               'a quote away from hotspots has none');
select test.eq((public.quote_shared_ride(-31.5, 18.5, -31.5, 18.53, 3000) -> 'solo' -> 'hotspot' ->> 'off_cents')::int,
               800, 'the shared quote''s solo price has it too');

create temp table b as select public.request_trip(-31.5, 18.5, -31.5, 18.53, 'Shoprite', null, false, 3000, 1700) as v;
select test.eq((select (v ->> 'fare_cents')::int from b), 1700, 'the trip is booked at the hotspot price');
select public.cancel_trip((select (v ->> 'id')::uuid from b));

-- WhatsApp asks the same way.
select test.as_postgres();
select test.eq((public.wa_quote('e4000000-0000-0000-0000-000000000001', -31.5, 18.5, -31.5, 18.53, 3000)
                -> 'hotspot' ->> 'off_cents')::int, 800, 'WhatsApp quotes get it');

-- ---------------------------------------------------------------- shared rides
select test.as_user('e4000000-0000-0000-0000-000000000001');
create temp table s as
  select (public.request_shared_trip(-31.5, 18.5, -31.5, 18.53, 'Shoprite', null, false, 3000, 1700, 1, 'open')
          ->> 'id')::uuid as id;
grant select on s to authenticated;
select test.as_postgres();
select test.eq((select r.base_off_cents from public.shared_rides r join public.trips t on t.shared_ride_id = r.id
                 where t.id = (select id from s)), 800, 'a shared ride started at a hotspot keeps the discount');
select test.eq((select max(p.total_cents) from public.trips t join public.shared_rides r on r.id = t.shared_ride_id,
                 public.share_ride_plan(r) p where t.id = (select id from s)), 1700,
               'and its total starts from the lower base');
select test.as_user('e4000000-0000-0000-0000-000000000001');
select public.cancel_trip((select id from s));

-- ---------------------------------------------------------------- deleting and access
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_delete_hotspot((select id from taxi));
select test.eq(jsonb_array_length(public.admin_hotspots()), 1, 'a hotspot can be deleted');
select test.as_postgres();
select test.eq(has_function_privilege('authenticated', 'public.hotspot_at(extensions.geography, timestamptz, integer)',
               'execute'), false, 'apps cannot call the hotspot lookup');
select test.eq(has_function_privilege('anon', 'public.admin_hotspots()', 'execute'), false,
               'signed-out callers cannot list hotspots');

-- ---------------------------------------------------------------- tidy up
update public.hotspots set active = false;
update public.fare_zones set active = false where name = 'Spot Town';
