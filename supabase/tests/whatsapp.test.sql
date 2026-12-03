-- Booking on WhatsApp: the server's functions, trip updates and the tracking page.
\set QUIET on
\set ON_ERROR_STOP 1
set client_min_messages = notice;
grant usage on schema test to service_role;
grant execute on all functions in schema test to service_role;
-- Supabase gives the service role every table; the stub doesn't.
grant select on all tables in schema public to service_role;

-- A rider who books on WhatsApp, an app rider, and a driver in Atlantis.
insert into auth.users (id, phone, raw_user_meta_data) values
  ('f1000000-0000-0000-0000-000000000001', '27850000001', '{"full_name":"Wanda Rider"}'),
  ('f1000000-0000-0000-0000-000000000002', '27850000002', '{"full_name":"App Rider"}'),
  ('f1000000-0000-0000-0000-00000000000d', '27850000009', '{"full_name":"Dawid Driver"}');
insert into public.drivers (user_id, accepts_card) values ('f1000000-0000-0000-0000-00000000000d', false);
insert into public.vehicles (driver_id, registration, make, model, colour) values
  ('f1000000-0000-0000-0000-00000000000d', 'CA 123-456', 'Toyota', 'Corolla', 'White');
insert into public.driver_documents (driver_id, type, file_path, status, expires_on)
select 'f1000000-0000-0000-0000-00000000000d', r.type,
       'f1000000-0000-0000-0000-00000000000d/' || r.type || '/1.jpg', 'approved', current_date + 365
from public.document_requirements r;

select test.as_user('a2000000-0000-0000-0000-000000000001');
select public.admin_save_zone(null, 'Atlantis',
  '{"type":"Polygon","coordinates":[[[18.40,-33.62],[18.52,-33.62],[18.52,-33.54],[18.40,-33.54],[18.40,-33.62]]]}');

select test.as_user('f1000000-0000-0000-0000-00000000000d');
select public.set_driver_online(true);
select public.update_driver_location(-33.575, 18.48);

-- ---------------------------------------------------------------- access
select test.as_user('f1000000-0000-0000-0000-000000000001');
select test.fails($$select public.wa_quote('f1000000-0000-0000-0000-000000000002', -33.57, 18.49, -33.60, 18.47)$$,
                  'permission denied', 'apps cannot quote as someone else');
select test.fails($$select public.wa_request_trip('f1000000-0000-0000-0000-000000000002', -33.57, 18.49, -33.60, 18.47,
                    null, null, false, null, null, 1)$$, 'permission denied', 'apps cannot book as someone else');
select test.fails($$select public.track_trip(gen_random_uuid())$$, 'permission denied',
                  'apps cannot read the tracking view directly');
select test.fails($$select public.act_as_rider('f1000000-0000-0000-0000-000000000002')$$, 'permission denied',
                  'apps cannot switch user');
select test.fails($$select * from public.whatsapp_conversations$$, 'permission denied',
                  'apps cannot read WhatsApp conversations');
select test.fails($$select * from public.wa_claim_trip_events()$$, 'permission denied',
                  'apps cannot take trip updates');

-- ---------------------------------------------------------------- booking
select test.as_postgres();
set role service_role;
select test.fails($$select public.wa_quote(gen_random_uuid(), -33.57, 18.49, -33.60, 18.47)$$,
                  'Unknown rider', 'quoting needs a real rider');
select test.fails($$select public.wa_quote('f1000000-0000-0000-0000-000000000001', -33.57, 18.49, -33.5705, 18.4905)$$,
                  'too close', 'pickup and drop-off must be apart');
select test.eq(public.wa_quote('f1000000-0000-0000-0000-000000000001', -33.57, 18.49, -33.30, 18.20) ->> 'to_zone',
               'Outside our area', 'a drop-off outside every zone can be quoted on WhatsApp');
select test.fails($$select public.wa_quote('f1000000-0000-0000-0000-000000000001', -33.30, 18.20, -33.57, 18.49)$$,
                  'pick up there', 'a pickup outside every zone is still refused on WhatsApp');
-- 4 km road at the test pricing (R10 + R5 a km, min R15) for 2 people (R10 extra): R40.
select test.eq((public.wa_quote('f1000000-0000-0000-0000-000000000001', -33.57, 18.49, -33.60, 18.47, 4000, 2)
                ->> 'fare_cents')::int, 4000, 'quote for two people on WhatsApp');
select test.fails($$select public.wa_request_trip('f1000000-0000-0000-0000-000000000001', -33.57, 18.49, -33.60, 18.47,
                    'Shoprite', 'Clinic', false, 4000, 3000, 2)$$, 'fare is now R40', 'a changed price is refused');

create temp table wt as
select public.wa_request_trip('f1000000-0000-0000-0000-000000000001', -33.57, 18.49, -33.60, 18.47,
                              'Shoprite Atlantis', 'Day hospital', false, 4000, 4000, 2) as j;
grant select on wt to public;
select test.eq((select j ->> 'status' from wt), 'searching', 'WhatsApp booking creates a trip');
select test.eq((select booked_via from public.trips where id = (select (j ->> 'id')::uuid from wt)), 'whatsapp',
               'trip is marked as booked on WhatsApp');
select test.eq((select rider_id from public.trips where id = (select (j ->> 'id')::uuid from wt)),
               'f1000000-0000-0000-0000-000000000001'::uuid, 'trip belongs to the WhatsApp rider');
select test.eq((select count(*) from public.trip_offers where trip_id = (select (j ->> 'id')::uuid from wt)
                and driver_id = 'f1000000-0000-0000-0000-00000000000d' and status = 'pending'), 1::bigint,
               'the same dispatch offers it to the nearest driver');
select test.fails($$select public.wa_request_trip('f1000000-0000-0000-0000-000000000001', -33.57, 18.49, -33.60, 18.47,
                    null, null, false, 4000, null, 1)$$, 'already have a trip', 'one trip at a time on WhatsApp too');
select test.eq(public.wa_current_trip('f1000000-0000-0000-0000-000000000001') ->> 'id', (select j ->> 'id' from wt),
               'current trip for the WhatsApp rider');
select test.fails(format('select public.wa_get_trip(%L, %L)', 'f1000000-0000-0000-0000-000000000002',
                         (select j ->> 'id' from wt)), 'not found', 'another rider cannot see the trip');
select test.eq(public.track_trip((select (j ->> 'id')::uuid from wt)) ->> 'status', 'searching',
               'tracking shows a search');
select test.eq(public.track_trip((select (j ->> 'id')::uuid from wt)) -> 'driver', 'null'::jsonb,
               'no driver while searching');

-- No updates are queued for the booking itself; the chat answers that.
select test.eq((select count(*) from public.whatsapp_trip_events), 0::bigint, 'no update for the booking itself');

-- ---------------------------------------------------------------- the driver accepts
select test.as_user('f1000000-0000-0000-0000-00000000000d');
select public.respond_to_offer((public.driver_current() -> 'offer' ->> 'id')::uuid, true);
select test.as_postgres();
set role service_role;
select test.eq((select count(*) from public.whatsapp_trip_events where status = 'accepted'), 1::bigint,
               'accepting queues an update for the rider');
select test.eq(public.track_trip((select (j ->> 'id')::uuid from wt)) -> 'driver' -> 'vehicle' ->> 'registration',
               'CA 123-456', 'tracking shows the number plate');
select test.eq(public.track_trip((select (j ->> 'id')::uuid from wt)) -> 'driver_location' ? 'lat', true,
               'tracking shows where the car is');
select test.eq(public.track_trip((select (j ->> 'id')::uuid from wt)) ? 'rider', false,
               'tracking shows nothing about the rider');

-- No conversation yet: the update comes without a phone and is not sent.
create temp table claimed as select * from public.wa_claim_trip_events();
select test.eq((select count(*) from claimed), 1::bigint, 'the server takes the update');
select test.eq((select trip -> 'driver' ->> 'first_name' from claimed), 'Dawid', 'with the driver''s first name');
select test.eq((select count(*) from public.wa_claim_trip_events()), 0::bigint, 'a taken update isn''t handed out twice');
select public.wa_finish_trip_event((select event_id from claimed), false);
select test.eq((select count(*) from public.wa_claim_trip_events()), 1::bigint, 'a failed update can be taken again');
select public.wa_finish_trip_event((select event_id from claimed), true);
select test.eq((select count(*) from public.wa_claim_trip_events()), 0::bigint, 'a sent update is done');

reset role;
insert into public.whatsapp_conversations (phone, rider_id) values ('+27850000001', 'f1000000-0000-0000-0000-000000000001');
select test.as_user('f1000000-0000-0000-0000-00000000000d');
select public.advance_trip((select (j ->> 'id')::uuid from wt), 'arrived');
select test.as_postgres();
set role service_role;
select test.eq((select phone from public.wa_claim_trip_events() where status = 'arrived'), '+27850000001',
               'an update comes with the rider''s WhatsApp number');

-- ---------------------------------------------------------------- the trip ends
select test.as_user('f1000000-0000-0000-0000-00000000000d');
select public.advance_trip((select (j ->> 'id')::uuid from wt), 'in_progress');
select public.advance_trip((select (j ->> 'id')::uuid from wt), 'completed', 'cash');
select test.as_postgres();
set role service_role;
select test.eq(public.track_trip((select (j ->> 'id')::uuid from wt)),
               jsonb_build_object('status', 'completed', 'fare_cents', 4000, 'paid_by', 'cash',
                                  'ended_at', (select completed_at from public.trips where id = (select (j ->> 'id')::uuid from wt))),
               'after the trip, tracking shows only the outcome');
select test.eq((select count(*) from public.wa_claim_trip_events()), 2::bigint, 'start and drop-off updates queued');
reset role;
update public.trips set completed_at = now() - interval '2 hours' where id = (select (j ->> 'id')::uuid from wt);
set role service_role;
select test.eq(public.track_trip((select (j ->> 'id')::uuid from wt)), null::jsonb,
               'the tracking link stops working an hour after the trip');
select test.eq(jsonb_array_length(public.wa_recent_trips('f1000000-0000-0000-0000-000000000001')), 1,
               'My trips lists the trip');

-- ---------------------------------------------------------------- cancelling and no drivers
select public.wa_request_trip('f1000000-0000-0000-0000-000000000001', -33.57, 18.49, -33.60, 18.47,
                              null, null, false, null, null, 1);
select test.eq(public.wa_cancel_trip('f1000000-0000-0000-0000-000000000001',
                 (public.wa_current_trip('f1000000-0000-0000-0000-000000000001') ->> 'id')::uuid) ->> 'status',
               'cancelled', 'the rider cancels on WhatsApp');

select public.wa_request_trip('f1000000-0000-0000-0000-000000000001', -33.57, 18.49, -33.60, 18.47,
                              null, null, false, null, null, 1);
reset role;
update public.trips set search_started_at = now() - interval '10 minutes'
 where rider_id = 'f1000000-0000-0000-0000-000000000001' and status = 'searching';
-- Only WhatsApp trips are moved along by the job; an app trip waits for its app.
select test.as_user('f1000000-0000-0000-0000-000000000002');
select public.request_trip(-33.57, 18.49, -33.60, 18.47);
select test.as_postgres();
update public.trips set search_started_at = now() - interval '10 minutes'
 where rider_id = 'f1000000-0000-0000-0000-000000000002' and status = 'searching';
update public.trip_offers set expires_at = now() - interval '1 second' where status = 'pending';
select public.whatsapp_tick();
select test.eq((select status::text from public.trips where rider_id = 'f1000000-0000-0000-0000-000000000001'
                order by requested_at desc limit 1), 'no_drivers', 'the job ends a WhatsApp search after 5 minutes');
select test.eq((select status::text from public.trips where rider_id = 'f1000000-0000-0000-0000-000000000002'
                order by requested_at desc limit 1), 'searching', 'the job leaves app trips alone');
select test.eq((select count(*) from public.whatsapp_trip_events where status = 'no_drivers'), 1::bigint,
               'the rider hears there were no drivers');
select test.eq((select count(*) from public.whatsapp_trip_events where status = 'cancelled'), 1::bigint,
               'a cancel is queued too (the chat skips ones the rider made)');
