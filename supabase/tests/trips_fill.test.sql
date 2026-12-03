-- Filling rides: a driver at a hotspot fills their car and leaves when it's
-- full, when the wait after the first booking is up, or when they choose.
-- Runs in its own zone, far from the other tests, and pauses it at the end.
\set QUIET on
\set ON_ERROR_STOP 1
set client_min_messages = notice;
grant usage on schema test to service_role;
grant execute on all functions in schema test to service_role;

insert into auth.users (id, phone, raw_user_meta_data) values
  ('f7000000-0000-0000-0000-00000000000a', '27890000001', '{"full_name":"Anele Dube"}'),
  ('f7000000-0000-0000-0000-00000000000b', '27890000002', '{"full_name":"Bongi"}'),
  ('f7000000-0000-0000-0000-00000000000c', '27890000003', '{"full_name":"Chris"}'),
  ('f7000000-0000-0000-0000-00000000000d', '27890000004', '{"full_name":"Dawie"}'),
  ('f8000000-0000-0000-0000-000000000001', '27890000009', '{"full_name":"Rank Driver"}');
insert into public.drivers (user_id, accepts_card) values ('f8000000-0000-0000-0000-000000000001', true);
insert into public.vehicles (driver_id, registration, make, model, colour, seats) values
  ('f8000000-0000-0000-0000-000000000001', 'CA 123-456', 'Toyota', 'Avanza', 'White', 6);
insert into public.driver_documents (driver_id, type, file_path, status, expires_on)
select 'f8000000-0000-0000-0000-000000000001', r.type,
       'f8000000-0000-0000-0000-000000000001/' || r.type || '/1.jpg', 'approved', current_date + 365
from public.document_requirements r;

-- Fill Town: 19.4 to 19.6 east, -30.55 to -30.45 south: R20 + R6 a km, at
-- least R30. The Rank in the middle takes a quarter off the base, always.
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_zone(null, 'Fill Town',
  '{"type":"Polygon","coordinates":[[[19.4,-30.55],[19.6,-30.55],[19.6,-30.45],[19.4,-30.45],[19.4,-30.55]]]}');
select public.admin_set_zone_pricing((select id from public.fare_zones where name = 'Fill Town'), 2000, 600, 3000);
select public.admin_save_hotspot(
  '{"name":"The Rank","lat":-30.5,"lng":19.5,"radius_m":400,"discount_pct":25,"windows":[{"day":1,"start":"00:00","end":"24:00"},{"day":2,"start":"00:00","end":"24:00"},{"day":3,"start":"00:00","end":"24:00"},{"day":4,"start":"00:00","end":"24:00"},{"day":5,"start":"00:00","end":"24:00"},{"day":6,"start":"00:00","end":"24:00"},{"day":7,"start":"00:00","end":"24:00"}]}');
select public.admin_save_fare_settings(public.admin_fare_settings()
  || '{"share_enabled":true,"share_stop_cents":1000,"share_min_cents":2000,"share_cap_pct":80,"share_max_seats":4}');

-- ---------------------------------------------------------------- settings
select test.eq((public.admin_fare_settings() ->> 'fill_wait_minutes')::int, 15, 'a car leaves 15 minutes after the first booking');
select test.eq((public.admin_fare_settings() ->> 'fill_empty_minutes')::int, 30, 'an empty car fills for 30 minutes');
select test.eq((public.admin_fare_settings() ->> 'fill_alone_pct')::int, 0, 'riding alone costs no extra to start with');
select test.fails($$select public.admin_save_fill_settings('{"fill_wait_minutes":0}')$$, '1 to 60', 'the wait is checked');
select test.fails($$select public.admin_save_fill_settings('{"fill_alone_pct":101}')$$, '0% to 100%', 'the extra is checked');
select public.admin_save_fill_settings('{"fill_wait_minutes":15}');
select test.eq((public.admin_fare_settings() ->> 'fill_empty_minutes')::int, 30, 'saving one setting keeps the others');
select test.as_user('f7000000-0000-0000-0000-00000000000a');
select test.fails($$select public.admin_save_fill_settings('{"fill_wait_minutes":5}')$$, 'only admins', 'riders cannot change them');

-- ---------------------------------------------------------------- starting to fill
select test.as_user('f8000000-0000-0000-0000-000000000001');
select public.set_driver_online(true);
select public.update_driver_location(-30.52, 19.45);
select test.eq(public.driver_current() -> 'hotspot', 'null'::jsonb, 'away from a hotspot, no offer to fill');
select test.fails($$select public.start_fill(4)$$, 'only at a hotspot', 'a driver fills only at a hotspot');
select public.update_driver_location(-30.5005, 19.5);
select test.eq(public.driver_current() -> 'hotspot' ->> 'name', 'The Rank', 'at the rank, the app offers to fill');
select test.eq((public.driver_current() -> 'hotspot' ->> 'max_seats')::int, 6, 'up to the car''s seats');
select test.eq((public.driver_current() -> 'hotspot' ->> 'default_seats')::int, 4, 'four to start with');
select test.fails($$select public.start_fill(7)$$, 'Choose 1 to 6', 'not more than the car takes');
select test.eq((public.start_fill(3) -> 'fill' ->> 'seats')::int, 3, 'the driver opens 3 slots');
select test.eq((public.driver_current() -> 'fill' ->> 'hotspot'), 'The Rank', 'at the rank');
select test.eq((public.driver_current() -> 'fill' ->> 'leave_by'), null, 'no clock until someone books');
select test.eq(public.driver_current() -> 'hotspot', 'null'::jsonb, 'and isn''t offered to fill again');
select test.fails($$select public.fill_leave_now()$$, 'Nobody has booked', 'an empty car can''t leave');

-- A rider asking for a ride alone right here: the filling driver isn't asked.
select test.as_user('f7000000-0000-0000-0000-00000000000d');
create temp table dawie as
select (public.request_trip(-30.5, 19.5, -30.5, 19.56, null, null, false, 6000, null, 1) ->> 'id')::uuid as id;
grant select on dawie to authenticated;
select test.as_user('f8000000-0000-0000-0000-000000000001');
select test.eq(public.driver_current() -> 'offer', 'null'::jsonb, 'a driver filling their car gets no offers');
select test.as_user('f7000000-0000-0000-0000-00000000000d');
select public.cancel_trip((select id from dawie));

-- ---------------------------------------------------------------- riders see it
select test.as_user('f7000000-0000-0000-0000-00000000000a');
create temp table near_a as select public.fill_rides_near(-30.501, 19.5) as j;
grant select on near_a to authenticated;
select test.eq((select jsonb_array_length(j) from near_a), 1, 'a rider at the rank sees the car filling');
select test.eq((select j -> 0 ->> 'hotspot' from near_a), 'The Rank', 'where it is');
select test.eq((select (j -> 0 ->> 'seats_left')::int from near_a), 3, 'and the seats left');
select test.eq((select (j -> 0 ->> 'away_m')::int from near_a), 100, 'roughly how far, to 50 m');
select test.eq((select j -> 0 ? 'driver' or j -> 0 ? 'pickup' from near_a), false, 'but not who or exactly where');
select test.eq(jsonb_array_length(public.fill_rides_near(-30.52, 19.45)), 0, 'riders away from the rank don''t see it');
select test.fails($$select public.shared_ride_by_code((select code from public.shared_rides where kind = 'fill' limit 1))$$,
                  'permission denied', 'riders cannot read the code');

create temp table q_a as select public.quote_shared_ride(-30.501, 19.5, -30.5, 19.56, 6000) as q;
grant select on q_a to authenticated;
select test.eq((select q -> 'fill' ->> 'hotspot' from q_a), 'The Rank', 'the price screen offers a slot');
-- Alone from the car's spot: R15 base (a quarter off) + 7.5 km (the straight
-- line × the road factor) × R6 = R60.
select test.eq((select (q -> 'fill' ->> 'solo_cents')::int from q_a), 6000, 'the solo price from the car');
select test.eq((select (q -> 'fill' ->> 'fare_cents')::int from q_a), 4800, 'waiting costs at most 80% of riding alone, from the first slot');
select test.eq((select q -> 'fill' ->> 'leave_by' is not null from q_a), true, 'and says when it would leave');

select test.fails($$select public.book_fill_slot((select (q -> 'fill' ->> 'ride_id')::uuid from q_a), -30.5, 19.56, null, false, 4000, 1)$$,
                  'share is now R48', 'a slot is booked at the price shown');
create temp table anele as
select (public.book_fill_slot((select (q -> 'fill' ->> 'ride_id')::uuid from q_a), -30.5, 19.56, 'Home', false, 4800, 1)
        ->> 'id')::uuid as id;
grant select on anele to authenticated;
create temp table anele_trip as select public.get_trip((select id from anele)) as t;
grant select on anele_trip to authenticated;
select test.eq((select t ->> 'status' from anele_trip), 'searching', 'the rider waits for the car to fill');
select test.eq((select t -> 'shared' ->> 'kind' from anele_trip), 'fill', 'in a filling car');
select test.eq((select t -> 'shared' -> 'fill' -> 'driver' -> 'vehicle' ->> 'registration' from anele_trip), 'CA 123-456',
               'once booked, the rider sees the car');
select test.eq((select t -> 'shared' -> 'fill' -> 'driver' ->> 'first_name' from anele_trip), 'Rank', 'and the driver');
select test.eq((select t ->> 'pickup_note' from anele_trip), 'The Rank', 'the pickup is the car''s');
select test.eq((select t -> 'shared' -> 'fill' ->> 'leave_by' is not null from anele_trip), true, 'and when it leaves');
select test.fails($$select public.request_trip(-30.5, 19.5, -30.5, 19.56, null, null, false, 6000, null, 1)$$,
                  'already have a trip', 'a slot is an active booking');

select test.as_user('f8000000-0000-0000-0000-000000000001');
select test.eq((public.driver_current() -> 'fill' ->> 'seats_used')::int, 1, 'the driver sees the booking');
select test.eq(public.driver_current() -> 'fill' -> 'riders' -> 0 ->> 'first_name', 'Anele', 'and who');
select test.eq((public.driver_current() -> 'fill' ->> 'leave_by') is not null, true, 'and the clock has started');
select test.fails($$select public.stop_fill()$$, 'Riders have booked', 'the driver can''t walk away from a booking');
select test.fails($$select public.book_fill_slot((public.driver_current() -> 'fill' ->> 'ride_id')::uuid, -30.5, 19.56, null, false, null, 1)$$,
                  'already left', 'the driver can''t book their own car');

-- ---------------------------------------------------------------- riding alone costs extra
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_fill_settings('{"fill_alone_pct":20}');
select test.as_user('f7000000-0000-0000-0000-00000000000c');
create temp table q_c as select public.quote_fare(-30.5, 19.5, -30.5, 19.56, 6000, 1) as q;
grant select on q_c to authenticated;
select test.eq((select (q ->> 'alone_extra_cents')::int from q_c), 1000, 'with a car filling, riding alone now costs 20% more');
select test.eq((select (q ->> 'fare_cents')::int from q_c), 6100, 'R51 plus R10');
select test.eq((select q -> 'fill' ->> 'hotspot' from q_c), 'The Rank', 'and the quote offers the slot');
select test.eq((public.quote_shared_ride(-30.5, 19.5, -30.5, 19.56, 6000) -> 'solo' ->> 'fare_cents')::int, 6100,
               'the app''s quote shows the same');
select test.fails($$select public.request_trip(-30.5, 19.5, -30.5, 19.56, null, null, false, 6000, 5100, 1)$$,
                  'fare is now R61', 'and riding alone is charged it');
select test.eq((public.quote_fare(-30.52, 19.45, -30.5, 19.56, 6000, 1) ? 'alone_extra_cents'), false,
               'away from the car, no extra');
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_fill_settings('{"fill_alone_pct":0}');

-- ---------------------------------------------------------------- full: it leaves
-- Bongi, two people, going 8 km the same way: 3 seats, so the car is full.
select test.as_user('f7000000-0000-0000-0000-00000000000b');
create temp table q_b as select public.quote_shared_ride(-30.5, 19.5, -30.5, 19.58, 8000, 2) as q;
grant select on q_b to authenticated;
select test.eq((select (q -> 'fill' ->> 'seats_left')::int from q_b), 2, 'two seats left');
select test.eq((select (q -> 'fill' ->> 'fare_cents')::int < (q -> 'fill' ->> 'solo_cents')::int * 0.8 from q_b), true,
               'the second rider pays under 80% of riding alone');
create temp table bongi as
select (public.book_fill_slot((select (q -> 'fill' ->> 'ride_id')::uuid from q_b), -30.5, 19.58, null, true,
          (select (q -> 'fill' ->> 'fare_cents')::int from q_b), 2) ->> 'id')::uuid as id;
grant select on bongi to authenticated;
select test.eq(public.get_trip((select id from bongi)) ->> 'status', 'arrived', 'a full car leaves at once');
select test.as_user('f7000000-0000-0000-0000-00000000000a');
select test.eq(public.get_trip((select id from anele)) ->> 'status', 'arrived', 'with everyone in it');
select test.eq((public.get_trip((select id from anele)) ->> 'fare_cents')::int < 4800, true,
               'and the first rider''s price dropped');
select test.eq(public.get_trip((select id from anele)) -> 'driver' ->> 'first_name', 'Rank', 'the rider''s driver is set');
select test.as_user('f8000000-0000-0000-0000-000000000001');
select test.eq(public.driver_current() -> 'fill', 'null'::jsonb, 'the driver is no longer filling');
select test.eq(public.driver_current() -> 'trip' -> 'shared' ->> 'kind', 'fill', 'and has the shared trip');
select test.eq(jsonb_array_length(public.driver_current() -> 'trip' -> 'shared' -> 'riders'), 2, 'with both riders');
select public.advance_trip((select id from anele), 'in_progress');
select public.advance_trip((select id from anele), 'completed', 'cash');
select public.advance_trip((select id from bongi), 'completed', 'card');
select test.as_postgres();
select test.eq((select count(*) from public.shared_rides where kind = 'fill' and status <> 'closed'), 0::bigint,
               'the ride closes after the last drop-off');

-- ---------------------------------------------------------------- the wait runs out
select test.as_user('f8000000-0000-0000-0000-000000000001');
select public.start_fill(4);
select test.as_user('f7000000-0000-0000-0000-00000000000c');
create temp table q_c2 as select public.quote_shared_ride(-30.5, 19.5, -30.5, 19.56, 6000) as q;
grant select on q_c2 to authenticated;
-- A rider who leaves before the car does: it keeps filling and its clock stops.
create temp table chris1 as
select (public.book_fill_slot((select (q -> 'fill' ->> 'ride_id')::uuid from q_c2), -30.5, 19.56, null, false,
          (select (q -> 'fill' ->> 'fare_cents')::int from q_c2), 1) ->> 'id')::uuid as id;
grant select on chris1 to authenticated;
select public.cancel_trip((select id from chris1));
select test.as_postgres();
select test.eq((select status <> 'closed' and first_booked_at is null from public.shared_rides
                where kind = 'fill' and left_at is null and status <> 'closed'), true,
               'a car whose only rider leaves keeps filling, with its clock reset');
select test.as_user('f7000000-0000-0000-0000-00000000000c');
create temp table chris as
select (public.book_fill_slot((select (q -> 'fill' ->> 'ride_id')::uuid from q_c2), -30.5, 19.56, null, false,
          (select (q -> 'fill' ->> 'fare_cents')::int from q_c2), 1) ->> 'id')::uuid as id;
grant select on chris to authenticated;
select test.as_postgres();
select public.fill_tick();
select test.eq((select status::text from public.trips where id = (select id from chris)), 'searching',
               'the car waits for more riders');
update public.shared_rides set first_booked_at = now() - interval '16 minutes'
 where kind = 'fill' and left_at is null and status <> 'closed';
select public.fill_tick();
select test.eq((select status::text from public.trips where id = (select id from chris)), 'arrived',
               '15 minutes after the first booking it leaves with whoever is in');
select test.eq((select fare_cents from public.trips where id = (select id from chris)), 4800,
               'a rider who waited alone still pays 80% of riding alone');
select test.as_user('f8000000-0000-0000-0000-000000000001');
select public.advance_trip((select id from chris), 'in_progress');
select public.advance_trip((select id from chris), 'completed', 'cash');

-- ---------------------------------------------------------------- nobody comes
select public.start_fill(4);
select test.as_postgres();
update public.shared_rides set fill_until = now() - interval '1 minute'
 where kind = 'fill' and left_at is null and status <> 'closed';
select public.fill_tick();
select test.eq((select count(*) from public.shared_rides where kind = 'fill' and status <> 'closed'), 0::bigint,
               'a car nobody books stops filling');
select test.as_user('f8000000-0000-0000-0000-000000000001');
select public.start_fill(4);
select test.eq(public.stop_fill() -> 'fill', 'null'::jsonb, 'an empty car can stop filling');

-- ---------------------------------------------------------------- WhatsApp and leaving early
select public.start_fill(4);
select test.as_postgres();
select test.eq(jsonb_array_length(public.wa_fill_rides_near('f7000000-0000-0000-0000-00000000000d', -30.5, 19.5)), 1,
               'WhatsApp lists cars filling near a pin');
create temp table wa_q as select public.wa_fill_offer('f7000000-0000-0000-0000-00000000000d',
  (select id from public.shared_rides where kind = 'fill' and left_at is null and status <> 'closed'), -30.5, 19.56, 1) as q;
select test.eq((select (q ->> 'fare_cents')::int from wa_q), 4800, 'with the slot''s price');
create temp table wa_trip as select public.wa_book_fill_slot('f7000000-0000-0000-0000-00000000000d',
  (select (q ->> 'ride_id')::uuid from wa_q), -30.5, 19.56, 'Mall', false, 4800, 1) as t;
select test.eq((select booked_via from public.trips where id = (select (t ->> 'id')::uuid from wa_trip)), 'whatsapp',
               'and books a slot on WhatsApp');
select test.as_user('f8000000-0000-0000-0000-000000000001');
select test.eq(public.fill_leave_now() -> 'trip' ->> 'status', 'arrived', 'the driver can leave early with whoever booked');
select test.as_postgres();
select test.eq((select count(*) from public.whatsapp_trip_events
                where trip_id = (select (t ->> 'id')::uuid from wa_trip) and status = 'arrived'), 1::bigint,
               'the WhatsApp rider hears the car is leaving');

-- ---------------------------------------------------------------- access
select test.eq(has_function_privilege('authenticated', 'public.fill_tick()', 'execute'), false,
               'apps cannot run the job');
select test.eq(has_function_privilege('authenticated', 'public.fill_leave(uuid)', 'execute'), false,
               'or send a car off');
select test.eq(has_function_privilege('authenticated', 'public.wa_book_fill_slot(uuid, uuid, double precision, double precision, text, boolean, integer, integer)', 'execute'),
               false, 'or book as someone else');

-- ---------------------------------------------------------------- tidy up
update public.trips set status = 'cancelled', cancelled_at = now() where status in ('searching', 'accepted', 'arrived')
  and rider_id::text like 'f7000000%';
update public.drivers set is_online = false where user_id = 'f8000000-0000-0000-0000-000000000001';
-- The hotspots test counts hotspots, so this one goes.
delete from public.hotspots where name = 'The Rank';
update public.fare_zones set active = false where name = 'Fill Town';
-- The WhatsApp test counts queued updates from scratch.
delete from public.whatsapp_trip_events where trip_id in (select id from public.trips where rider_id::text like 'f7000000%');
