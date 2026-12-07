-- Deleting an account from the app.
\set QUIET on
\set ON_ERROR_STOP 1
set client_min_messages = notice;
grant usage on schema test to service_role;
grant execute on all functions in schema test to service_role;

insert into auth.users (id, phone, raw_user_meta_data) values
  ('f1000000-0000-0000-0000-00000000000d', '27850000001', '{"full_name":"Leaving Driver"}'),
  ('f1000000-0000-0000-0000-000000000001', '27850000002', '{"full_name":"Leaving Rider"}'),
  ('f1000000-0000-0000-0000-000000000002', '27850000003', '{"full_name":"Staying Rider"}');
insert into auth.users (id, email) values ('f2000000-0000-0000-0000-000000000001', 'admin@example.org');
update public.profiles set is_admin = true where id = 'f2000000-0000-0000-0000-000000000001';

insert into public.drivers (user_id) values ('f1000000-0000-0000-0000-00000000000d');
insert into public.vehicles (driver_id, registration, make, model)
  values ('f1000000-0000-0000-0000-00000000000d', 'CA 1', 'Toyota', 'Corolla');
insert into public.driver_documents (driver_id, type, file_path, status, reviewed_by)
select 'f1000000-0000-0000-0000-00000000000d', type, 'f1000000-0000-0000-0000-00000000000d/' || type || '/1.jpg',
       'pending', 'f2000000-0000-0000-0000-000000000001'
from public.document_requirements limit 1;
insert into public.phone_verifications (phone, code, secret_hash, expires_at)
  values ('+27850000002', '1234', 'x', now() + interval '10 minutes');

insert into public.fare_zones (id, name, area) values ('f3000000-0000-0000-0000-000000000001', 'Deletion zone',
  extensions.st_geogfromtext('MULTIPOLYGON(((18.0 -33.0, 18.1 -33.0, 18.1 -33.1, 18.0 -33.1, 18.0 -33.0)))'));
-- A finished trip between the two, and a trip the staying rider is still on.
insert into public.trips (id, rider_id, driver_id, status, pickup, dropoff, from_zone, to_zone, fare_cents, paid_by, cancelled_by)
values ('f4000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000001',
        'f1000000-0000-0000-0000-00000000000d', 'completed',
        extensions.st_geogfromtext('POINT(18.05 -33.05)'), extensions.st_geogfromtext('POINT(18.06 -33.06)'),
        'f3000000-0000-0000-0000-000000000001', 'f3000000-0000-0000-0000-000000000001', 2000, 'cash', null);
insert into public.trips (id, rider_id, status, pickup, dropoff, from_zone, to_zone, fare_cents)
values ('f4000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000002', 'searching',
        extensions.st_geogfromtext('POINT(18.05 -33.05)'), extensions.st_geogfromtext('POINT(18.06 -33.06)'),
        'f3000000-0000-0000-0000-000000000001', 'f3000000-0000-0000-0000-000000000001', 2000);

select test.as_user('f1000000-0000-0000-0000-000000000001');
select test.fails($$select public.delete_account('f1000000-0000-0000-0000-000000000001')$$, 'permission denied',
                  'apps cannot call delete_account directly');
select test.as_postgres();
set role service_role;

select test.fails($$select public.delete_account('f1000000-0000-0000-0000-000000000002')$$, 'account_active_trip',
                  'a rider on a trip has to finish or cancel it first');
select test.fails($$select public.delete_account('f2000000-0000-0000-0000-000000000001')$$, 'account_admin',
                  'admins cannot be deleted from the app');
select test.fails($$select public.delete_account('f9999999-0000-0000-0000-000000000000')$$, 'account_not_found',
                  'an unknown account is reported');

select public.delete_account('f1000000-0000-0000-0000-000000000001');
select public.delete_account('f1000000-0000-0000-0000-00000000000d');
reset role;

select test.eq((select count(*)::int from auth.users where id in
  ('f1000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-00000000000d')), 0, 'both sign-ins are gone');
select test.eq((select count(*)::int from public.profiles where id in
  ('f1000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-00000000000d')), 0, 'both profiles are gone');
select test.eq((select count(*)::int from public.drivers where user_id = 'f1000000-0000-0000-0000-00000000000d'), 0,
               'the driver record is gone');
select test.eq((select count(*)::int from public.vehicles where driver_id = 'f1000000-0000-0000-0000-00000000000d'), 0,
               'the vehicle is gone');
select test.eq((select count(*)::int from public.driver_documents where driver_id = 'f1000000-0000-0000-0000-00000000000d'), 0,
               'the document records are gone');
select test.eq((select count(*)::int from public.phone_verifications where phone = '+27850000002'), 0,
               'sign-in codes for the number are gone');
select test.eq((select row(rider_id, driver_id, status::text, fare_cents)::text from public.trips
                where id = 'f4000000-0000-0000-0000-000000000001'), row(null::uuid, null::uuid, 'completed', 2000)::text,
               'the finished trip stays without who took it');
select test.eq((select count(*)::int from public.profiles where id = 'f2000000-0000-0000-0000-000000000001'), 1,
               'the admin who reviewed the documents is untouched');

-- Leave nothing behind for the other test files.
delete from public.trips where id in ('f4000000-0000-0000-0000-000000000001', 'f4000000-0000-0000-0000-000000000002');
delete from public.fare_zones where id = 'f3000000-0000-0000-0000-000000000001';
delete from auth.users where id in ('f1000000-0000-0000-0000-000000000002', 'f2000000-0000-0000-0000-000000000001');
