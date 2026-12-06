-- Ride booking: fares, dispatch, the trip lifecycle, tracking and Realtime rules.
\set QUIET on
\set ON_ERROR_STOP 1
set client_min_messages = notice;

-- Riders, drivers and an admin. Driver A is nearest the pickup, then B, then
-- C, who is the only one taking card.
insert into auth.users (id, phone, raw_user_meta_data) values
  ('d1000000-0000-0000-0000-00000000000a', '27830000001', '{"full_name":"Andile Mokoena"}'),
  ('d1000000-0000-0000-0000-00000000000b', '27830000002', '{"full_name":"Bongani"}'),
  ('d1000000-0000-0000-0000-00000000000c', '27830000003', '{"full_name":"Chantal"}'),
  ('d1000000-0000-0000-0000-00000000000e', '27830000005', '{"full_name":"Not Approved"}'),
  ('e1000000-0000-0000-0000-000000000001', '27840000001', '{"full_name":"Rider One"}'),
  ('e1000000-0000-0000-0000-000000000002', '27840000002', '{"full_name":"Rider Two"}');
insert into auth.users (id, email) values ('a2000000-0000-0000-0000-000000000001', 'fares@example.org');
update public.profiles set is_admin = true where id = 'a2000000-0000-0000-0000-000000000001';

insert into public.drivers (user_id, accepts_card) values
  ('d1000000-0000-0000-0000-00000000000a', false),
  ('d1000000-0000-0000-0000-00000000000b', false),
  ('d1000000-0000-0000-0000-00000000000c', true),
  ('d1000000-0000-0000-0000-00000000000e', true);
insert into public.vehicles (driver_id, registration, make, model, colour) values
  ('d1000000-0000-0000-0000-00000000000c', 'CA 555-111', 'Toyota', 'Avanza', 'Silver');
insert into public.driver_documents (driver_id, type, file_path, status, expires_on)
select d.id, r.type, d.id || '/' || r.type || '/1.jpg', 'approved', current_date + 365
from public.document_requirements r,
     (values ('d1000000-0000-0000-0000-00000000000a'::uuid), ('d1000000-0000-0000-0000-00000000000b'),
             ('d1000000-0000-0000-0000-00000000000c')) as d(id);

-- ---------------------------------------------------------------- fares
-- Two neighbouring zones, roughly Mitchells Plain (west) and Khayelitsha (east).
select test.as_user('d1000000-0000-0000-0000-00000000000a');
select test.fails($$select public.admin_save_zone(null, 'West', '{"type":"Polygon","coordinates":[[[18.56,-34.06],[18.64,-34.06],[18.64,-34.02],[18.56,-34.02],[18.56,-34.06]]]}')$$,
                  'only admins', 'drivers cannot change fare zones');
select test.fails($$select public.admin_save_fare_settings('{"base_fare_cents":1}')$$,
                  'only admins', 'drivers cannot change pricing');
select test.fails($$select * from public.fare_settings$$, 'permission denied', 'apps cannot read pricing directly');

select test.as_user('a2000000-0000-0000-0000-000000000001');
select test.fails($$select public.admin_save_zone(null, 'Bad', '{"type":"Point","coordinates":[18.6,-34.0]}')$$,
                  'has to be an area', 'a zone must be a polygon');
select test.fails($$select public.admin_save_zone(null, 'Bad', '{"nope":1}')$$,
                  'couldn''t be read', 'nonsense GeoJSON is refused');
select test.fails($$select public.admin_save_zone(null, 'Bowtie', '{"type":"Polygon","coordinates":[[[18.5,-34],[18.6,-34.1],[18.6,-34],[18.5,-34.1],[18.5,-34]]]}')$$,
                  'crosses over itself', 'a self-crossing outline is refused');
select test.fails($$select public.admin_save_zone(null, 'X', '{"type":"Polygon","coordinates":[[[18.5,-34],[18.6,-34.1],[18.6,-34],[18.5,-34]]]}')$$,
                  '2 to 60', 'a zone needs a name');
select public.admin_save_zone(null, 'West',
  '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{},"geometry":{"type":"Polygon","coordinates":[[[18.56,-34.06],[18.64,-34.06],[18.64,-34.02],[18.56,-34.02],[18.56,-34.06]]]}}]}');
select public.admin_save_zone(null, 'East',
  '{"type":"Polygon","coordinates":[[[18.64,-34.06],[18.72,-34.06],[18.72,-34.02],[18.64,-34.02],[18.64,-34.06]]]}');
-- Fixed pricing for the tests: R10 plus R5 a km, at least R15, R10 an extra
-- passenger, and no night or peak band, so the time the tests run doesn't matter.
select test.fails($$select public.admin_save_fare_settings('{"base_fare_cents":1000}')$$,
                  'every pricing field', 'all pricing fields are needed');
select test.fails($$select public.admin_save_fare_settings('{"base_fare_cents":1000,"per_km_cents":500,"min_fare_cents":50,"extra_passenger_cents":1000,"night_multiplier":1,"night_start_hour":20,"night_end_hour":5,"peak_multiplier":1}')$$,
                  'minimum fare must be', 'a minimum under R1 is refused');
select test.fails($$select public.admin_save_fare_settings('{"base_fare_cents":"lots"}')$$,
                  'isn''t a number', 'nonsense pricing is refused');
select public.admin_save_fare_settings('{"base_fare_cents":1000,"per_km_cents":500,"min_fare_cents":1500,"extra_passenger_cents":1000,"night_multiplier":"1.00","night_start_hour":20,"night_end_hour":5,"peak_multiplier":1}');
select test.eq((public.admin_fare_settings() ->> 'per_km_cents')::int, 500, 'admin reads pricing');
-- West has its own rate and minimum; East uses the default.
select public.admin_set_zone_pricing((select id from public.fare_zones where name = 'West'), null, 400, 3000);
select test.eq((select z ->> 'per_km_cents' from jsonb_array_elements(public.admin_zones()) z where z ->> 'name' = 'West'),
               '400', 'admin sees a zone''s own pricing');
select test.eq(jsonb_array_length(public.admin_zones()), 2, 'admin lists zones');
select test.fails($$select public.admin_save_zone(null, 'west', '{"type":"Polygon","coordinates":[[[18.5,-34],[18.6,-34.1],[18.6,-34],[18.5,-34]]]}')$$,
                  'already a zone called', 'zone names are unique, ignoring case');
select public.admin_save_zone(null, 'Spare', '{"type":"Polygon","coordinates":[[[19.5,-34],[19.6,-34.1],[19.6,-34],[19.5,-34]]]}');
select public.admin_delete_zone((select id from public.fare_zones where name = 'Spare'));
select test.eq((select count(*) from public.fare_zones where name = 'Spare'), 0::bigint, 'an unused zone can be deleted');
select test.eq((public.admin_zones() -> 0 ->> 'area_km2')::numeric > 10, true, 'zone area is worked out');

-- ---------------------------------------------------------------- quotes
select test.as_user('e1000000-0000-0000-0000-000000000001');
-- The app's own road distance isn't believed: a rider could send a short one
-- and pay less. Without the server's figure the fare is estimated.
select test.eq(public.quote_fare(-34.04, 18.68, -34.04, 18.60, 7500) ->> 'distance_source', 'estimate',
               'the app cannot lower the fare with its own road distance');
-- Road distances the server worked out (/api/road-distance).
select test.road(-34.04, 18.68, -34.04, 18.60, 9000);
select test.road(-34.04, 18.60, -34.04, 18.68, 9000);
select test.road(-34.04, 18.60, -34.04, 18.61, 1200);
select test.eq(public.quote_fare(-34.04, 18.68, -34.04, 18.60, 7500) ->> 'distance_m', '9000',
               'the server''s road distance is used, whatever the app sends');
select test.eq(public.quote_fare(-34.040001, 18.680002, -34.04, 18.60) ->> 'distance_m', '9000',
               'the server''s figure is found for points a few metres apart');
-- East to West on a 9 km road: R10 + 9 × R5 = R55, the default pricing.
select test.eq(public.quote_fare(-34.04, 18.68, -34.04, 18.60, 9000),
               '{"from_zone":"East","to_zone":"West","distance_m":9000,"distance_source":"road","passengers":1,"time_band":null,"multiplier":1,"fare_cents":5500,"outside_area":false,"return_cents":0}'::jsonb,
               'quote from the road distance');
select test.eq((public.quote_fare(-34.04, 18.60, -34.04, 18.68, 9000) ->> 'fare_cents')::int, 4600,
               'the pickup zone''s own rate applies: R10 + 9 × R4');
select test.road(-34.04, 18.68, -34.04, 18.60, 9050);
select test.eq((public.quote_fare(-34.04, 18.68, -34.04, 18.60, 9050) ->> 'fare_cents')::int, 5500,
               'fares are rounded to the nearest rand');
select test.road(-34.04, 18.68, -34.04, 18.60, 9000);
select test.eq((public.quote_fare(-34.04, 18.68, -34.04, 18.60, 9000, 3) ->> 'fare_cents')::int, 7500,
               'each extra passenger adds R10');
select test.fails($$select public.quote_fare(-34.04, 18.68, -34.04, 18.60, 9000, 8)$$, '1 to 7 passengers',
                  'at most 7 passengers');
select test.eq((public.quote_fare(-34.04, 18.60, -34.04, 18.61, 1200) ->> 'fare_cents')::int, 3000,
               'a short trip pays the zone minimum');
select test.eq(public.quote_fare(-34.04, 18.70, -34.04, 18.62) ->> 'distance_source', 'estimate',
               'without a road distance the fare is estimated');
select test.eq((public.quote_fare(-34.04, 18.70, -34.04, 18.62) ->> 'distance_m')::int between 9500 and 9800, true,
               'the estimate is the straight line (7.4 km) times 1.3');
select test.eq(public.quote_fare(-34.04, 18.70, -34.04, 18.62, 1000) ->> 'distance_source', 'estimate',
               'a road shorter than the straight line is not believed');
select test.eq(public.quote_fare(-34.04, 18.70, -34.04, 18.62, 500000) ->> 'distance_source', 'estimate',
               'an absurdly long road is not believed');

-- Night and peak, checked at fixed times (Cape Town is UTC+2).
select test.as_postgres();
create temp table band_settings as select * from public.fare_settings;
update band_settings set night_multiplier = 1.2, night_start_hour = 20, night_end_hour = 5, peak_multiplier = 1.1;
select test.eq((select band from public.time_band('2026-12-02 21:30+02', (select jsonb_populate_record(null::public.fare_settings, to_jsonb(b)) from band_settings b))), 'night',
               'half past nine at night is night');
select test.eq((select band from public.time_band('2026-12-03 04:59+02', (select jsonb_populate_record(null::public.fare_settings, to_jsonb(b)) from band_settings b))), 'night',
               'night runs past midnight');
select test.eq((select band from public.time_band('2026-12-03 07:15+02', (select jsonb_populate_record(null::public.fare_settings, to_jsonb(b)) from band_settings b))), 'peak',
               'a weekday morning is peak');
select test.eq((select band from public.time_band('2026-12-05 07:15+02', (select jsonb_populate_record(null::public.fare_settings, to_jsonb(b)) from band_settings b))), null::text,
               'Saturday morning is not peak');
select test.eq((select band from public.time_band('2026-12-03 12:00+02', (select jsonb_populate_record(null::public.fare_settings, to_jsonb(b)) from band_settings b))), null::text,
               'midday has no band');
update band_settings set night_multiplier = 1;
select test.eq((select band from public.time_band('2026-12-02 21:30+02', (select jsonb_populate_record(null::public.fare_settings, to_jsonb(b)) from band_settings b))), null::text,
               'a multiplier of 1 turns the night band off');
select test.eq(public.fare_for_distance(9000, 1000, 500, 1500, 1.2, 1000, 1), 6600, 'night adds 20%: R55 × 1.2');
select test.eq(public.fare_for_distance(1000, 1000, 500, 2000, 1.2, 1000, 2), 3000,
               'the minimum applies before extra passengers: R20 + R10');
select test.as_user('e1000000-0000-0000-0000-000000000001');
select test.fails($$select public.quote_fare(-33.92, 18.42, -34.04, 18.68)$$, 'pick up there',
                  'pickup outside every zone is refused');
select test.eq((public.quote_fare(-34.04, 18.60, -33.92, 18.42) ->> 'outside_area')::boolean, true,
               'a drop-off outside every zone can be quoted');
select test.fails($$select public.quote_fare(-134, 18, -34, 18)$$, 'Invalid location',
                  'impossible coordinates are refused');

-- ---------------------------------------------------------------- drivers go online
select test.as_user('d1000000-0000-0000-0000-00000000000a');
select test.fails($$select public.update_driver_location(-34.035, 18.60)$$, 'Go online',
                  'offline drivers do not share their location');
select public.set_driver_online(true);
select public.update_driver_location(-34.035, 18.60);   -- about 0.5 km from the pickup
select test.as_user('d1000000-0000-0000-0000-00000000000b');
select public.set_driver_online(true);
select public.update_driver_location(-34.04, 18.63);    -- about 2.8 km
select test.as_user('d1000000-0000-0000-0000-00000000000c');
select public.set_driver_online(true);
select public.update_driver_location(-34.04, 18.65);    -- about 4.6 km

select test.eq((select count(*) from public.driver_locations), 1::bigint, 'drivers see only their own position');

-- ---------------------------------------------------------------- booking
select test.as_user('e1000000-0000-0000-0000-000000000001');
select test.fails($$select public.request_trip(-34.04, 18.60, -34.0401, 18.6001)$$, 'too close',
                  'pickup and drop-off must be apart');
select test.fails($$select public.request_trip(-34.04, 18.60, -34.04, 18.68, null, null, false, 9000, 4000)$$,
                  'fare is now R46', 'a booking at an out-of-date price is refused');
select test.eq((public.request_trip(-34.04, 18.60, -34.04, 18.68, 'Outside the Spar', null, false, 9000, 5600, 2)
                - array['id', 'requested_at', 'search_started_at', 'driver', 'driver_location', 'pickup', 'dropoff',
                        'accepted_at', 'arrived_at', 'started_at', 'completed_at', 'cancelled_at', 'cancel_reason',
                        'cancelled_by_rider', 'paid_by', 'dropoff_note', 'needs_card', 'pickup_note']),
               '{"status":"searching","fare_cents":5600,"distance_m":9000,"passengers":2,"time_band":null,"from_zone":"West","to_zone":"East","outside_area":false,"return_cents":null}'::jsonb,
               'rider books at the quoted price, which is kept on the trip');
select test.fails($$select public.request_trip(-34.04, 18.60, -34.04, 18.68)$$, 'already have a trip',
                  'one active trip per rider');
select test.eq((select count(*) from public.trip_offers), 0::bigint, 'riders cannot see offers');
select test.eq((select count(*) from public.driver_locations), 0::bigint, 'riders cannot read driver positions');

create temp table t1 as select id from public.trips;   -- runs as the rider: their trip only
grant select on t1 to authenticated;
select test.eq((select count(*) from t1), 1::bigint, 'rider sees their trip');

select test.as_user('d1000000-0000-0000-0000-00000000000a');
select test.eq((public.driver_current() -> 'offer' -> 'trip' ->> 'pickup_note'), 'Outside the Spar',
               'nearest driver gets the offer');
select test.eq((public.driver_current() -> 'offer' -> 'trip' -> 'rider' ->> 'first_name'), 'Rider',
               'driver sees the rider''s first name');
select test.eq((public.driver_current() -> 'offer' -> 'trip' -> 'rider') ? 'phone', false,
               'driver does not see the rider''s number');
select test.eq((select count(*) from public.trips), 0::bigint, 'an offer alone does not show the trip');

select test.as_user('d1000000-0000-0000-0000-00000000000b');
select test.eq(public.driver_current() -> 'offer', 'null'::jsonb, 'only one driver is offered at a time');

select test.as_postgres();
select test.eq((select count(*) from realtime.messages
                where topic = 'driver:d1000000-0000-0000-0000-00000000000a' and event = 'offer'), 1::bigint,
               'the offer is broadcast to the driver');
select test.eq((select count(*) from realtime.messages
                where topic = 'trip:' || (select id from t1) and event = 'status'), 1::bigint,
               'the new trip is broadcast on its channel');

-- A declines; B is next.
select test.as_user('d1000000-0000-0000-0000-00000000000a');
select public.respond_to_offer((select id from public.trip_offers where status = 'pending'), false);
select test.as_user('d1000000-0000-0000-0000-00000000000b');
select test.eq((public.driver_current() -> 'offer' -> 'trip' ->> 'id')::uuid, (select id from t1),
               'a decline passes the trip to the next nearest driver');

-- B lets it time out; the rider's next check passes it to C.
select test.as_postgres();
update public.trip_offers set expires_at = now() - interval '1 second' where status = 'pending';
select test.as_user('d1000000-0000-0000-0000-00000000000b');
select test.eq((public.respond_to_offer((select id from public.trip_offers
                                         where driver_id = 'd1000000-0000-0000-0000-00000000000b'), true)
                ->> 'offer_gone')::boolean, true, 'a timed-out offer cannot be accepted');
select test.as_user('d1000000-0000-0000-0000-00000000000c');
select test.eq((public.driver_current() -> 'offer' ->> 'distance_m')::int between 4000 and 5000, true,
               'after a timeout the next driver gets it, with the distance to the pickup');

-- C accepts.
select test.eq((public.respond_to_offer((select id from public.trip_offers where status = 'pending'), true)
                -> 'trip' ->> 'status'), 'accepted', 'driver accepts');
select test.fails($$select public.set_driver_online(false)$$, 'Finish or cancel',
                  'a driver with a trip cannot go offline');

select test.as_user('e1000000-0000-0000-0000-000000000001');
select test.eq(public.get_trip((select id from t1)) -> 'driver' -> 'vehicle' ->> 'registration', 'CA 555-111',
               'rider sees the car');
select test.eq(public.get_trip((select id from t1)) -> 'driver' ->> 'first_name', 'Chantal',
               'rider sees the driver''s first name');
select test.eq((public.get_trip((select id from t1)) -> 'driver_location' ->> 'lng')::numeric, 18.65,
               'rider sees where the driver is');

select test.as_user('e1000000-0000-0000-0000-000000000002');
select test.fails(format('select public.get_trip(%L)', (select id from t1)), 'not found',
                  'another rider cannot see the trip');

-- ---------------------------------------------------------------- Realtime channels
select test.as_postgres();
create function test.join(p_topic text) returns bigint language plpgsql as $$
begin
  perform set_config('realtime.topic', p_topic, false);
  return (select count(*) from realtime.messages where topic = p_topic);
end;
$$;
create function test.send(p_topic text) returns void language plpgsql as $$
begin
  perform set_config('realtime.topic', p_topic, false);
  insert into realtime.messages (topic, extension, event, payload)
  values (p_topic, 'broadcast', 'location', '{"lat":-34,"lng":18.6}');
end;
$$;
grant execute on all functions in schema test to authenticated;

select test.as_user('e1000000-0000-0000-0000-000000000001');
select test.eq(test.join('trip:' || (select id from t1)) > 0, true, 'rider can join their trip channel');
select test.fails(format('select test.send(%L)', 'trip:' || (select id from t1)), 'row-level security',
                  'rider cannot broadcast on the trip channel');
select test.eq(test.join('driver:d1000000-0000-0000-0000-00000000000c'), 0::bigint,
               'rider cannot join a driver''s offer channel');

select test.as_user('d1000000-0000-0000-0000-00000000000a');
select test.eq(test.join('trip:' || (select id from t1)), 0::bigint,
               'a driver who declined cannot join the trip channel');
select test.eq(test.join('driver:d1000000-0000-0000-0000-00000000000a') > 0, true,
               'a driver can join their own offer channel');
select test.fails(format('select test.send(%L)', 'trip:' || (select id from t1)), 'row-level security',
                  'another driver cannot broadcast on the trip channel');

select test.as_user('d1000000-0000-0000-0000-00000000000c');
select test.send('trip:' || (select id from t1));
select test.eq(test.join('trip:' || (select id from t1)) > 0, true, 'the trip''s driver can broadcast its position');
select test.fails($$select test.send('trip:not-a-uuid')$$, 'row-level security', 'odd topic names are refused');

-- ---------------------------------------------------------------- the trip
select public.update_driver_location(-34.039, 18.61);
select public.update_driver_location(-34.0395, 18.605);
select test.as_postgres();
select test.eq((select count(*) from public.trip_locations), 1::bigint, 'trail points are spaced out');
select test.as_user('d1000000-0000-0000-0000-00000000000c');
select test.fails(format('select public.advance_trip(%L, %L)', (select id from t1), 'completed'), 'Can''t go',
                  'a trip cannot skip steps');
select test.eq(public.advance_trip((select id from t1), 'arrived') ->> 'status', 'arrived', 'driver arrives');
select test.eq(public.advance_trip((select id from t1), 'arrived') ->> 'status', 'arrived',
               'repeating a step after a dropped connection is harmless');
select test.eq(public.advance_trip((select id from t1), 'in_progress') ->> 'status', 'in_progress', 'trip starts');

select test.as_user('e1000000-0000-0000-0000-000000000001');
select test.fails(format('select public.cancel_trip(%L)', (select id from t1)), 'no longer be cancelled',
                  'rider cannot cancel once in the car');

select test.as_user('d1000000-0000-0000-0000-00000000000c');
select test.fails(format('select public.advance_trip(%L, %L)', (select id from t1), 'completed'), 'how the rider paid',
                  'completing needs the payment method');
select test.eq(public.advance_trip((select id from t1), 'completed', 'card') ->> 'paid_by', 'card',
               'driver completes the trip and records card payment');
select test.eq(test.join('trip:' || (select id from t1)), 0::bigint, 'the channel closes when the trip ends');

select test.as_user('e1000000-0000-0000-0000-000000000001');
select test.eq(public.my_current_trip() ->> 'status', 'completed', 'rider still sees the finished trip for the fare');
select test.eq(public.my_current_trip() -> 'driver_location', 'null'::jsonb,
               'the driver''s position is hidden after the trip');

-- ---------------------------------------------------------------- card-only trip, driver withdraws
select test.as_user('e1000000-0000-0000-0000-000000000002');
select public.request_trip(-34.04, 18.60, -34.04, 18.68, null, null, true);
create temp table t2 as select id from public.trips;
grant select on t2 to authenticated;

select test.as_user('d1000000-0000-0000-0000-00000000000a');
select test.eq(public.driver_current() -> 'offer', 'null'::jsonb, 'a card trip skips drivers who only take cash');
select test.as_user('d1000000-0000-0000-0000-00000000000c');
select public.respond_to_offer((public.driver_current() -> 'offer' ->> 'id')::uuid, true);
select test.eq(public.cancel_trip((select id from t2), 'Flat tyre') ->> 'status', 'searching',
               'a driver who cancels before pickup hands the trip back');
select test.eq(public.driver_current() -> 'offer', 'null'::jsonb, 'and is not offered it again');

select test.as_postgres();
update public.trips set search_started_at = now() - interval '6 minutes' where id = (select id from t2);
select test.as_user('e1000000-0000-0000-0000-000000000002');
select test.eq(public.get_trip((select id from t2)) ->> 'status', 'no_drivers',
               'the search gives up after five minutes');

-- ---------------------------------------------------------------- rider no-show, rider cancels
-- C drives back east, so A is nearest again.
select test.as_user('d1000000-0000-0000-0000-00000000000c');
select public.update_driver_location(-34.04, 18.65);
select test.as_user('e1000000-0000-0000-0000-000000000002');
select public.request_trip(-34.04, 18.60, -34.04, 18.68);
create temp table t3 as select id from public.trips where status = 'searching';
grant select on t3 to authenticated;
select test.as_user('d1000000-0000-0000-0000-00000000000a');
select public.respond_to_offer((public.driver_current() -> 'offer' ->> 'id')::uuid, true);
select public.advance_trip((select id from t3), 'arrived');
select test.eq(public.cancel_trip((select id from t3)) ->> 'cancel_reason', 'Rider did not arrive',
               'a driver who waited can cancel for a no-show');

select test.as_user('e1000000-0000-0000-0000-000000000002');
select public.request_trip(-34.04, 18.60, -34.04, 18.68);
select test.as_user('d1000000-0000-0000-0000-00000000000a');
select test.eq(public.driver_current() -> 'offer' is not null, true, 'next trip is offered');
select test.as_user('e1000000-0000-0000-0000-000000000002');
select public.cancel_trip((select id from public.trips where status = 'searching'), 'Changed my mind');
select test.as_postgres();
select test.eq((select count(*) from realtime.messages
                where topic = 'driver:d1000000-0000-0000-0000-00000000000a' and event = 'offer_closed'), 1::bigint,
               'the driver is told when the rider cancels during an offer');
select test.eq((select count(*) from public.trip_offers where status = 'pending'), 0::bigint,
               'no offers are left open');

-- ---------------------------------------------------------------- eligibility
-- A driver whose document lapsed overnight is skipped and taken offline.
alter table public.driver_documents disable trigger driver_documents_refresh;
update public.driver_documents set expires_on = current_date - 1
 where driver_id = 'd1000000-0000-0000-0000-00000000000a' and type = 'prdp';
alter table public.driver_documents enable trigger driver_documents_refresh;
select test.as_user('e1000000-0000-0000-0000-000000000001');
select public.request_trip(-34.04, 18.60, -34.04, 18.68);
select test.as_postgres();
select test.eq((select driver_id from public.trip_offers where status = 'pending'),
               'd1000000-0000-0000-0000-00000000000b'::uuid, 'a lapsed driver is skipped');
select test.eq((select is_online from public.drivers where user_id = 'd1000000-0000-0000-0000-00000000000a'),
               false, 'and taken offline');

-- A stale position means the app is closed; that driver isn't offered trips.
update public.driver_locations set updated_at = now() - interval '10 minutes'
 where driver_id = 'd1000000-0000-0000-0000-00000000000c';
select test.as_user('d1000000-0000-0000-0000-00000000000b');
select public.respond_to_offer((public.driver_current() -> 'offer' ->> 'id')::uuid, false);
select test.as_postgres();
select test.eq((select count(*) from public.trip_offers where status = 'pending'), 0::bigint,
               'drivers with a stale position are not offered trips');

-- ---------------------------------------------------------------- admin and server
select test.as_user('a2000000-0000-0000-0000-000000000001');
select test.eq(jsonb_array_length(public.admin_trips()) >= 4, true, 'admin lists trips');
select test.eq((public.admin_trips() -> -1 -> 'rider' ->> 'phone'), '+27840000001', 'admin sees phone numbers');
select test.fails($$select public.admin_delete_zone((select id from public.fare_zones where name = 'West'))$$,
                  'Pause it instead', 'a zone with trips cannot be deleted');
select test.as_user('e1000000-0000-0000-0000-000000000001');
select test.fails($$select public.admin_delete_zone((select id from public.fare_zones where name = 'West'))$$,
                  'only admins', 'riders cannot delete zones');
select test.fails($$select public.admin_trips()$$, 'only admins', 'riders cannot list all trips');
select test.fails($$select public.close_stale_trips()$$, 'permission denied', 'apps cannot run the cleanup job');
select test.fails($$select public.dispatch_trip(gen_random_uuid())$$, 'permission denied',
                  'apps cannot call dispatch directly');

select test.as_postgres();
update public.trips set search_started_at = now() - interval '1 hour' where status = 'searching';
select test.eq((public.close_stale_trips() ->> 'trips_closed')::int, 1, 'daily job closes abandoned searches');
