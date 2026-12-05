-- Shared rides: the split, matching strangers, group codes, dispatch and the
-- trip together. Runs in its own zone, far from the other tests' drivers.
\set QUIET on
\set ON_ERROR_STOP 1
set client_min_messages = notice;
grant usage on schema test to service_role;
grant execute on all functions in schema test to service_role;

insert into auth.users (id, phone, raw_user_meta_data) values
  ('51000000-0000-0000-0000-00000000000a', '27860000001', '{"full_name":"Thandi Mokoena"}'),
  ('51000000-0000-0000-0000-00000000000b', '27860000002', '{"full_name":"Sam"}'),
  ('51000000-0000-0000-0000-00000000000c', '27860000003', '{"full_name":"Carmen"}'),
  ('51000000-0000-0000-0000-00000000000d', '27860000004', '{"full_name":"Dylan"}'),
  ('51000000-0000-0000-0000-00000000000e', '27860000005', '{"full_name":"Esther"}'),
  ('52000000-0000-0000-0000-000000000001', '27860000009', '{"full_name":"Gym Driver"}');
insert into public.drivers (user_id, accepts_card) values ('52000000-0000-0000-0000-000000000001', true);
insert into public.vehicles (driver_id, registration, make, model, colour) values
  ('52000000-0000-0000-0000-000000000001', 'CA 777-000', 'Toyota', 'Avanza', 'White');
insert into public.driver_documents (driver_id, type, file_path, status, expires_on)
select '52000000-0000-0000-0000-000000000001', r.type,
       '52000000-0000-0000-0000-000000000001/' || r.type || '/1.jpg', 'approved', current_date + 365
from public.document_requirements r;

-- A zone around a gym at (-33.0, 18.0), with the starting prices: R20 + R6 a
-- km, at least R30, R10 an extra passenger. Sharing: R10 a stop, R20 the
-- smallest share, at most 80% of riding alone, 4 seats, 2 minutes to match.
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_zone(null, 'Gym Town',
  '{"type":"Polygon","coordinates":[[[17.95,-33.05],[18.15,-33.05],[18.15,-32.95],[17.95,-32.95],[17.95,-33.05]]]}');
select public.admin_set_zone_pricing((select id from public.fare_zones where name = 'Gym Town'), 2000, 600, 3000);
select test.fails($$select public.admin_save_fare_settings(public.admin_fare_settings() || '{"share_cap_pct":5}')$$,
                  'between 10% and 100%', 'the share cap is checked');
select public.admin_save_fare_settings(public.admin_fare_settings()
  || '{"share_enabled":true,"share_stop_cents":1000,"share_min_cents":2000,"share_cap_pct":80,"share_max_seats":4,"share_wait_seconds":120}');
select test.eq((public.admin_fare_settings() ->> 'share_max_seats')::int, 4, 'admin reads the sharing settings');
select test.eq((public.admin_fare_settings() ->> 'base_fare_cents')::int, 1000, 'saving sharing keeps the default pricing');

select test.as_user('52000000-0000-0000-0000-000000000001');
select public.set_driver_online(true);
select public.update_driver_location(-33.005, 18.0);

-- ---------------------------------------------------------------- the split on its own
select test.as_postgres();
-- Four drop-offs in a line east of the pickup, given in a muddled order.
create temp table plan as
select * from public.share_plan(
  array[public.make_point(-33.0, 18.06), public.make_point(-33.0, 18.02), public.make_point(-33.0, 18.09),
        public.make_point(-33.0, 18.04)],
  array[6000, 2000, 9000, 4000], array[1, 1, 1, 1], array[5600, 3200, 7400, 4400],
  2000, 600, 3000, 1, 1000, 2000, 1000);
select test.eq((select array_agg(idx order by stop) from plan), array[2, 4, 1, 3], 'drop-offs go nearest first');
select test.eq((select max(route_m) from plan) between 10000 and 11000, true,
               'the route is the first leg plus the legs between stops');
select test.eq((select bool_and(share_cents * 100 <= s * 80) from plan p
                join unnest(array[5600, 3200, 7400, 4400]) with ordinality u(s, i) on u.i = p.idx), true,
               'four riders each pay under 80% of riding alone');
select test.eq((select bool_and(share_cents >= 2000) from plan), true, 'nobody pays under the smallest share');
select test.eq((select count(*) from plan where share_cents = 2000), 1::bigint,
               'only the rider under the smallest share is raised to it');
select test.eq((select max(total_cents) = sum(share_cents) from plan), true, 'the driver gets every share');
select test.eq((select share_cents from public.share_plan(array[public.make_point(-33.0, 18.02)], array[2000],
                  array[2], array[4200], 2000, 600, 3000, 1, 1000, 2000, 1000)), 4200,
               'one rider alone pays the solo price');

-- ---------------------------------------------------------------- strangers
-- Road distances the server worked out (/api/road-distance).
select test.road(-33.0, 18.0, -33.0, 18.04, 4000);
select test.road(-33.0005, 18.0003, -33.0, 18.06, 6000);
select test.road(-33.0, 18.0, -33.0, 17.96, 4000);
select test.road(-33.0, 18.0, -33.0, 18.05, 5000);
select test.road(-33.0, 18.0, -33.0, 18.09, 9000);
select test.as_user('51000000-0000-0000-0000-00000000000a');
select test.eq(public.quote_shared_ride(-33.0, 18.0, -33.0, 18.04, 4000) ->> 'reason', 'none',
               'nobody to share with yet');
select test.eq((public.quote_shared_ride(-33.0, 18.0, -33.0, 18.04, 4000) -> 'solo' ->> 'fare_cents')::int, 4400,
               'the solo price comes with it: R20 + 4 × R6');
select test.fails($$select public.request_shared_trip(-33.0, 18.0, -33.0, 18.04, 'Gym', null, false, 4000, 4000, 1, 'open')$$,
                  'fare is now R44', 'a new shared ride is booked at the solo price');
create temp table thandi as
select (public.request_shared_trip(-33.0, 18.0, -33.0, 18.04, 'Gym', 'Home', false, 4000, 4400, 1, 'open') ->> 'id')::uuid as id;
grant select on thandi to authenticated;
select test.eq(public.get_trip((select id from thandi)) -> 'shared' ->> 'status', 'gathering',
               'an open ride waits for others first');
select test.eq(public.get_trip((select id from thandi)) -> 'shared' ->> 'code' ~ '^[0-9]{4}$', true,
               'and has a code friends can use');
select test.eq((public.get_trip((select id from thandi)) -> 'shared' ->> 'is_lead')::boolean, true,
               'the first rider leads');

select test.as_user('52000000-0000-0000-0000-000000000001');
select test.eq(public.driver_current() -> 'offer', 'null'::jsonb, 'no driver is asked while it gathers');

-- Sam, 60 m away at the same gym, going further the same way.
select test.as_user('51000000-0000-0000-0000-00000000000b');
create temp table q_sam as select public.quote_shared_ride(-33.0005, 18.0003, -33.0, 18.06, 6000) as q;
grant select on q_sam to authenticated;
select test.eq((select q -> 'share' -> 'riders' -> 0 ->> 'first_name' from q_sam), 'Thandi',
               'a stranger sees who they''d ride with, first name only');
select test.eq((select q -> 'share' -> 'riders' -> 0 ? 'phone' from q_sam), false, 'and not their number');
select test.eq((select (q -> 'share' ->> 'fare_cents')::int < (q -> 'solo' ->> 'fare_cents')::int * 0.8 from q_sam),
               true, 'and pays under 80% of riding alone');
create temp table sam as
select (public.request_shared_trip(-33.0005, 18.0003, -33.0, 18.06, null, 'Work', false, 6000,
          (select (q -> 'share' ->> 'fare_cents')::int from q_sam), 1, 'open',
          (select (q -> 'share' ->> 'ride_id')::uuid from q_sam)) ->> 'id')::uuid as id;
grant select on sam to authenticated;
select test.eq((public.get_trip((select id from sam)) ->> 'fare_cents')::int,
               (select (q -> 'share' ->> 'fare_cents')::int from q_sam), 'Sam pays the share they were shown');
select test.eq(public.get_trip((select id from sam)) ->> 'pickup_note', 'Gym', 'the pickup is the ride''s');
select test.eq((public.get_trip((select id from sam)) -> 'shared' ->> 'stop')::int, 2, 'Sam is dropped second');

select test.as_user('51000000-0000-0000-0000-00000000000a');
select test.eq((public.get_trip((select id from thandi)) ->> 'fare_cents')::int < 4400, true,
               'the first rider''s price drops when someone joins');
select test.eq(jsonb_array_length(public.get_trip((select id from thandi)) -> 'shared' -> 'riders'), 2,
               'and they see who joined');

select test.as_postgres();
select test.eq((select count(*) from realtime.messages
                where topic = 'trip:' || (select id from thandi) and event = 'shared'), 1::bigint,
               'riders already in hear about a join');

-- Carmen is going the other way: sharing would cost someone more than 80%.
select test.as_user('51000000-0000-0000-0000-00000000000c');
create temp table q_carmen as select public.quote_shared_ride(-33.0, 18.0, -33.0, 17.96, 4000) as q;
grant select on q_carmen to authenticated;
select test.eq((select q ->> 'reason' from q_carmen), 'none',
               'a rider going the opposite way isn''t matched with them');
select test.fails($$select count(*) from public.shared_rides$$, 'permission denied',
                  'apps cannot read shared rides directly');
select test.as_postgres();
create temp table ride1 as select shared_ride_id as id from public.trips where id = (select id from thandi);
grant select on ride1 to authenticated;
select test.as_user('51000000-0000-0000-0000-00000000000c');
select test.eq(public.quote_shared_ride(-33.0, 18.0, -33.0, 17.96, 4000, 1, (select id from ride1)) ->> 'reason',
               'too_far', 'even with the code, a stop far off the route is refused');
select test.fails(format($$select public.request_shared_trip(-33.0, 18.0, -33.0, 17.96, null, null, false, 4000, null, 1, 'join', %L)$$,
                         (select id from ride1)),
                  'too far off', 'and booking it says so');

-- Dylan, a group of 3, would overfill the 4 seats.
select test.as_user('51000000-0000-0000-0000-00000000000d');
select test.eq(public.quote_shared_ride(-33.0, 18.0, -33.0, 18.05, 5000, 3, (select id from ride1)) ->> 'reason',
               'full', 'a ride can''t take more than 4 people');

-- Gathering ends after the wait: then the nearest driver is asked.
select test.as_postgres();
update public.shared_rides set dispatch_at = now() - interval '1 second' where id = (select id from ride1);
select test.as_user('51000000-0000-0000-0000-00000000000b');
select public.get_trip((select id from sam));
select test.as_user('52000000-0000-0000-0000-000000000001');
select test.eq((public.driver_current() -> 'offer' -> 'trip' ->> 'id')::uuid, (select id from thandi),
               'after the wait the lead''s trip is offered');
select test.eq(jsonb_array_length(public.driver_current() -> 'offer' -> 'trip' -> 'shared' -> 'riders'), 2,
               'the driver sees both stops before accepting');
select test.eq((public.driver_current() -> 'offer' -> 'trip' -> 'shared' ->> 'total_cents')::int,
               (select sum((r ->> 'fare_cents')::int)::int
                  from jsonb_array_elements(public.driver_current() -> 'offer' -> 'trip' -> 'shared' -> 'riders') r),
               'and what they''ll collect in all');

-- Esther joins while the driver is being asked; then it's accepted.
select test.as_user('51000000-0000-0000-0000-00000000000e');
create temp table esther as
select (public.request_shared_trip(-33.0, 18.0, -33.0, 18.09, null, 'Mall', true, 9000, null, 1, 'join',
          (select id from ride1)) ->> 'id')::uuid as id;
grant select on esther to authenticated;
select test.eq((public.get_trip((select id from esther)) -> 'shared' ->> 'stop')::int, 3, 'the furthest is last');

select test.as_user('52000000-0000-0000-0000-000000000001');
select public.respond_to_offer((public.driver_current() -> 'offer' ->> 'id')::uuid, true);
select test.as_postgres();
select test.eq((select array_agg(status::text order by share_stop) from public.trips
                where shared_ride_id = (select id from ride1)), array['accepted', 'accepted', 'accepted'],
               'accepting the lead accepts everyone');
select test.eq((select status from public.shared_rides where id = (select id from ride1)), 'matched',
               'nobody else can join now');
select test.as_user('51000000-0000-0000-0000-00000000000d');
select test.fails(format($$select public.request_shared_trip(-33.0, 18.0, -33.0, 18.05, null, null, false, 5000, null, 1, 'join', %L)$$,
                         (select id from ride1)),
                  'already left', 'a ride with a driver can''t be joined');

-- The driver drops out: everyone goes back to searching, and comes back.
select test.as_user('52000000-0000-0000-0000-000000000001');
select public.cancel_trip((select id from sam));
select test.as_postgres();
select test.eq((select array_agg(distinct status::text) from public.trips where shared_ride_id = (select id from ride1)),
               array['searching'], 'a driver dropping out sends everyone back to searching');
update public.trip_offers set status = 'expired' where status = 'pending';
delete from public.trip_offers where trip_id = (select id from thandi);
select test.as_user('51000000-0000-0000-0000-00000000000a');
select public.get_trip((select id from thandi));
select test.as_user('52000000-0000-0000-0000-000000000001');
select public.respond_to_offer((public.driver_current() -> 'offer' ->> 'id')::uuid, true);

-- Esther cancels before pickup: the others never pay more.
select test.as_postgres();
create temp table before_cancel as select id, fare_cents from public.trips where shared_ride_id = (select id from ride1);
select test.as_user('51000000-0000-0000-0000-00000000000e');
select public.cancel_trip((select id from esther));
select test.as_postgres();
select test.eq((select bool_and(t.fare_cents <= b.fare_cents) from public.trips t join before_cancel b using (id)),
               true, 'when someone leaves, nobody''s price goes up');
select test.eq((select count(*) from public.trips where shared_ride_id = (select id from ride1) and status = 'accepted'),
               2::bigint, 'the others keep their driver');

-- The ride: arrive and start together, drop off one by one.
select test.as_user('52000000-0000-0000-0000-000000000001');
select test.eq((public.driver_current() -> 'trip' ->> 'id')::uuid, (select id from thandi),
               'the driver''s trip is the first drop-off');
select public.advance_trip((select id from thandi), 'arrived');
select public.advance_trip((select id from thandi), 'in_progress');
select test.as_postgres();
select test.eq((select array_agg(status::text order by share_stop) from public.trips
                where shared_ride_id = (select id from ride1) and status <> 'cancelled'),
               array['in_progress', 'in_progress'], 'arriving and starting move everyone');
select test.as_user('52000000-0000-0000-0000-000000000001');
select public.update_driver_location(-33.0, 18.01);
select public.advance_trip((select id from thandi), 'completed', 'cash');
select test.eq((public.driver_current() -> 'trip' ->> 'id')::uuid, (select id from sam),
               'after the first drop-off, the next one is up');
select test.eq(public.driver_current() -> 'trip' ->> 'status', 'in_progress', 'Sam is still in the car');
select public.advance_trip((select id from sam), 'completed', 'card');
select test.eq(public.driver_current() -> 'trip', 'null'::jsonb, 'all dropped off');
select test.as_postgres();
select test.eq((select status from public.shared_rides where id = (select id from ride1)), 'closed',
               'the shared ride closes when the last rider is dropped');
select test.eq((select count(distinct trip_id) from public.trip_locations
                where trip_id in (select id from public.trips where shared_ride_id = (select id from ride1))), 2::bigint,
               'the car''s trail is kept on each rider''s trip');

-- ---------------------------------------------------------------- a group with a code
select test.as_user('51000000-0000-0000-0000-00000000000a');
create temp table g_lead as
select public.request_shared_trip(-33.0, 18.0, -33.0, 18.04, 'Gym', null, false, 4000, 4400, 1, 'group') as t;
grant select on g_lead to authenticated;
select test.as_user('51000000-0000-0000-0000-00000000000b');
select test.eq(public.quote_shared_ride(-33.0005, 18.0003, -33.0, 18.06, 6000) ->> 'reason', 'none',
               'strangers are never matched into a group ride');
select test.fails($$select public.shared_ride_by_code('0000x')$$, 'no ride', 'a wrong code is refused');
select test.eq(public.shared_ride_by_code((select t -> 'shared' ->> 'code' from g_lead)) -> 'riders' -> 0 ->> 'first_name',
               'Thandi', 'a friend with the code sees who started it');
create temp table g_sam as
select public.request_shared_trip(-34.5, 19.0, -33.0, 18.06, null, null, false, 6000, null, 1, 'join',
         (public.shared_ride_by_code((select t -> 'shared' ->> 'code' from g_lead)) ->> 'ride_id')::uuid) as t;
grant select on g_sam to authenticated;
select test.eq((select (t -> 'pickup' ->> 'lat')::numeric from g_sam), -33.0::numeric,
               'friends are picked up where the ride starts');
select test.as_user('52000000-0000-0000-0000-000000000001');
select test.eq(public.driver_current() -> 'offer', 'null'::jsonb, 'a group waits for friends');
select test.as_user('51000000-0000-0000-0000-00000000000b');
select public.start_shared_search((select (t ->> 'id')::uuid from g_sam));
select test.as_user('52000000-0000-0000-0000-000000000001');
select test.eq(public.driver_current() -> 'offer', 'null'::jsonb, 'only the rider who started it can hurry it');
select test.as_user('51000000-0000-0000-0000-00000000000a');
select test.eq(public.start_shared_search((select (t ->> 'id')::uuid from g_lead)) -> 'shared' ->> 'status',
               'dispatching', '"Find a driver now" stops the wait');
select test.as_user('52000000-0000-0000-0000-000000000001');
select test.eq((public.driver_current() -> 'offer' -> 'trip' ->> 'id')::uuid, (select (t ->> 'id')::uuid from g_lead),
               'and a driver is asked');

-- Nobody accepts: everyone hears there were no drivers.
select test.as_postgres();
update public.trips set search_started_at = now() - interval '10 minutes'
 where shared_ride_id = (select (t -> 'shared' ->> 'ride_id')::uuid from g_lead);
update public.trip_offers set status = 'expired' where status = 'pending';
select test.as_user('51000000-0000-0000-0000-00000000000b');
select public.get_trip((select (t ->> 'id')::uuid from g_sam));
select test.as_postgres();
select test.eq((select array_agg(distinct status::text) from public.trips
                where shared_ride_id = (select (t -> 'shared' ->> 'ride_id')::uuid from g_lead)),
               array['no_drivers'], 'no drivers ends it for everyone');

-- ---------------------------------------------------------------- switched off
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_fare_settings(public.admin_fare_settings() || '{"share_enabled":false}');
select test.as_user('51000000-0000-0000-0000-00000000000c');
select test.eq(public.quote_shared_ride(-33.0, 18.0, -33.0, 18.04, 4000) ->> 'reason', 'off',
               'with sharing off, quotes say so');
select test.fails($$select public.request_shared_trip(-33.0, 18.0, -33.0, 18.04, null, null, false, 4000, null, 1, 'open')$$,
                  'switched off', 'and shared bookings are refused');
select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_fare_settings(public.admin_fare_settings() || '{"share_enabled":true}');
select test.eq((public.admin_trips() -> 0 -> 'shared' ->> 'kind'), 'group', 'the trips page shows shared rides');

-- ---------------------------------------------------------------- WhatsApp and access
select test.as_user('51000000-0000-0000-0000-00000000000c');
select test.fails($$select public.wa_quote_shared('51000000-0000-0000-0000-00000000000a', -33.0, 18.0, -33.0, 18.04)$$,
                  'permission denied', 'apps cannot quote a shared ride as someone else');
select test.fails($$select public.share_apply(gen_random_uuid())$$, 'permission denied',
                  'apps cannot re-plan a ride');
select test.as_postgres();
set role service_role;
select test.eq((public.wa_request_shared_trip('51000000-0000-0000-0000-00000000000c', -33.0, 18.0, -33.0, 18.04,
                  'Gym', 'Home', false, 4000, 4400, 1, 'open', null) -> 'shared' ->> 'kind'), 'open',
               'the WhatsApp server books shared rides as the rider');
reset role;
select test.eq((select booked_via from public.trips where rider_id = '51000000-0000-0000-0000-00000000000c'
                 and status = 'searching'), 'whatsapp', 'and marks them as WhatsApp trips');

-- Leave nothing running for the tests after this one.
select test.as_postgres();
update public.trips set status = 'cancelled', cancelled_at = now()
 where status in ('searching', 'accepted', 'arrived', 'in_progress')
   and rider_id::text like '51000000-%';
update public.drivers set is_online = false where user_id = '52000000-0000-0000-0000-000000000001';
delete from public.whatsapp_trip_events
 where trip_id in (select id from public.trips where rider_id::text like '51000000-%');
