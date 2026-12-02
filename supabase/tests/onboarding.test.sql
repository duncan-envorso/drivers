-- Driver onboarding: access rules, admin review and the go-online gate.
\set QUIET on

create schema test;
create function test.as_user(p_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_id::text, false);
  execute 'set role authenticated';
end;
$$;
create function test.as_postgres() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', false);
end;
$$;
create function test.eq(p_actual anyelement, p_expected anyelement, p_what text) returns void
language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL %: expected %, got %', p_what, p_expected, p_actual;
  end if;
  raise notice 'ok - %', p_what;
end;
$$;
-- Runs a statement and passes only if it fails with a message containing p_like.
create function test.fails(p_sql text, p_like text, p_what text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm ilike '%' || p_like || '%' then
      raise notice 'ok - %', p_what;
      return;
    end if;
    raise exception 'FAIL %: wrong error: %', p_what, sqlerrm;
  end;
  raise exception 'FAIL %: statement succeeded', p_what;
end;
$$;
grant usage on schema test to authenticated;
grant execute on all functions in schema test to authenticated;

\set QUIET off
\set ON_ERROR_STOP 1
set client_min_messages = notice;

insert into auth.users (id, phone, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', '27820000001', '{"full_name":"Driver One"}'),
  ('22222222-2222-2222-2222-222222222222', '27820000002', '{}');
insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'admin@example.org');
update public.profiles set is_admin = true where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

-- Profiles are created from auth users
select test.eq((select phone from public.profiles where id = '11111111-1111-1111-1111-111111111111'),
               '+27820000001', 'profile created with + prefixed phone');
select test.eq((select full_name from public.profiles where id = '11111111-1111-1111-1111-111111111111'),
               'Driver One', 'profile picks up full name');

-- ---------------------------------------------------------------- driver signs up
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.eq((select compliance_status from public.become_driver()), 'incomplete'::public.compliance_status,
               'new driver is incomplete');
select test.eq((select count(*) from public.become_driver()), 1::bigint, 'become_driver is idempotent');
select test.fails($$select public.set_driver_online(true)$$, 'not approved', 'incomplete driver cannot go online');
select test.fails($$update public.drivers set compliance_status = 'approved'$$, 'permission denied',
                  'driver cannot set own compliance status');
select test.fails($$update public.drivers set is_online = true$$, 'permission denied',
                  'driver cannot flip is_online directly');
select test.fails($$update public.profiles set is_admin = true$$, 'permission denied',
                  'driver cannot make themselves admin');
update public.drivers set accepts_card = true;
select test.eq((select accepts_card from public.drivers), true, 'driver can set accepts_card');

insert into public.vehicles (driver_id, registration, make, model, colour)
values ('11111111-1111-1111-1111-111111111111', 'CA 123-456', 'Toyota', 'Avanza', 'White');
select test.fails($$insert into public.vehicles (driver_id, registration, make, model)
                    values ('22222222-2222-2222-2222-222222222222', 'CA 1', 'VW', 'Polo')$$,
                  'row-level security', 'driver cannot add a vehicle for someone else');

-- Uploads
select test.fails($$insert into public.driver_documents (driver_id, type, file_path, status)
                    values ('11111111-1111-1111-1111-111111111111', 'prdp',
                            '11111111-1111-1111-1111-111111111111/prdp/a.jpg', 'approved')$$,
                  'permission denied', 'driver cannot upload an already-approved document');
select test.fails($$insert into public.driver_documents (driver_id, type, file_path)
                    values ('22222222-2222-2222-2222-222222222222', 'prdp',
                            '22222222-2222-2222-2222-222222222222/prdp/a.jpg')$$,
                  'row-level security', 'driver cannot upload for someone else');
select test.fails($$insert into public.driver_documents (driver_id, type, file_path)
                    values ('11111111-1111-1111-1111-111111111111', 'prdp',
                            '22222222-2222-2222-2222-222222222222/prdp/a.jpg')$$,
                  'row-level security', 'driver cannot point at another driver''s file');

insert into public.driver_documents (driver_id, type, file_path, expires_on)
select '11111111-1111-1111-1111-111111111111', r.type,
       '11111111-1111-1111-1111-111111111111/' || r.type || '/1.jpg',
       case when r.expiry_required then current_date + 365 end
from public.document_requirements r;

select test.eq((select compliance_status from public.drivers), 'pending_review'::public.compliance_status,
               'all uploaded means pending review');
select test.fails($$select public.review_document(
                      (select id from public.driver_documents limit 1), true, current_date + 10)$$,
                  'only admins', 'driver cannot review documents');
select test.fails($$update public.driver_documents set status = 'approved'$$, 'permission denied',
                  'driver cannot update documents');

-- Storage
insert into storage.objects (bucket_id, name)
values ('driver-documents', '11111111-1111-1111-1111-111111111111/prdp/1.jpg');
select test.fails($$insert into storage.objects (bucket_id, name)
                    values ('driver-documents', '22222222-2222-2222-2222-222222222222/prdp/1.jpg')$$,
                  'row-level security', 'driver cannot upload into another driver''s folder');

-- ---------------------------------------------------------------- other driver
select test.as_user('22222222-2222-2222-2222-222222222222');
select public.become_driver();
select test.eq((select count(*) from public.driver_documents), 0::bigint, 'other driver sees no documents');
select test.eq((select count(*) from public.drivers), 1::bigint, 'other driver sees only themselves');
select test.eq((select count(*) from public.profiles), 1::bigint, 'other driver sees only own profile');
select test.eq((select count(*) from storage.objects), 0::bigint, 'other driver cannot see stored files');

-- ---------------------------------------------------------------- admin reviews
select test.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select test.eq((select count(*) from public.driver_documents where status = 'pending'), 8::bigint,
               'admin sees the pending queue');
select test.eq((select count(*) from storage.objects), 1::bigint, 'admin can read stored files');

select test.fails($$select public.review_document(
                      (select id from public.driver_documents where type = 'prdp'), true, null)$$,
                  'expiry date is required', 'approval needs an expiry date where required');
select test.fails($$select public.review_document(
                      (select id from public.driver_documents where type = 'prdp'), true, current_date - 1)$$,
                  'already expired', 'cannot approve an expired document');
select test.fails($$select public.review_document(
                      (select id from public.driver_documents where type = 'prdp'), false, null, '  ')$$,
                  'reason', 'rejection needs a reason');

select public.review_document(id, true, expires_on)
from public.driver_documents where type <> 'prdp';
select public.review_document(id, false, null, 'Photo is blurry')
from public.driver_documents where type = 'prdp';

select test.eq((select compliance_status from public.drivers where user_id = '11111111-1111-1111-1111-111111111111'),
               'incomplete'::public.compliance_status, 'a rejected document leaves the driver incomplete');
select test.fails($$select public.review_document(
                      (select id from public.driver_documents where type = 'prdp'), true, current_date + 5)$$,
                  'already been reviewed', 'a document is only reviewed once');
select test.eq((select count(*) from public.audit_log), 8::bigint, 'every decision is audited');

-- ---------------------------------------------------------------- driver fixes it
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.eq((select rejection_reason from public.driver_documents where type = 'prdp'), 'Photo is blurry',
               'driver sees the rejection reason');
select test.eq((select count(*) from public.audit_log), 0::bigint, 'drivers cannot read the audit log');
insert into public.driver_documents (driver_id, type, file_path)
values ('11111111-1111-1111-1111-111111111111', 'prdp', '11111111-1111-1111-1111-111111111111/prdp/2.jpg');
select test.eq((select compliance_status from public.drivers), 'pending_review'::public.compliance_status,
               're-upload goes back to pending review');

select test.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
select public.review_document(id, true, current_date + 700)
from public.driver_documents where type = 'prdp' and status = 'pending';

select test.as_user('11111111-1111-1111-1111-111111111111');
select test.eq((select compliance_status from public.drivers), 'approved'::public.compliance_status,
               'all approved means approved');
select test.eq((select is_online from public.set_driver_online(true)), true, 'approved driver goes online');

-- Uploading a renewal early keeps the driver online
insert into public.driver_documents (driver_id, type, file_path)
values ('11111111-1111-1111-1111-111111111111', 'roadworthy', '11111111-1111-1111-1111-111111111111/roadworthy/2.jpg');
select test.eq((select (compliance_status, is_online)::text from public.drivers), '(approved,t)',
               'early renewal upload keeps the driver approved and online');

-- ---------------------------------------------------------------- expiry
select test.as_postgres();
select test.eq(public.compute_driver_compliance('11111111-1111-1111-1111-111111111111', current_date + 800),
               'expired'::public.compliance_status, 'documents past their date make the driver expired');

-- A document expires overnight; nothing touches the driver row until the daily job runs.
alter table public.driver_documents disable trigger driver_documents_refresh;
update public.driver_documents set expires_on = current_date - 1
 where type = 'drivers_licence' and driver_id = '11111111-1111-1111-1111-111111111111';
alter table public.driver_documents enable trigger driver_documents_refresh;

select test.as_user('11111111-1111-1111-1111-111111111111');
select test.fails($$select public.set_driver_online(true)$$, 'not approved',
                  'going online checks today''s date, not the stored status');

select test.as_postgres();
-- put the driver back online behind the job's back to check the job takes them off
update public.drivers set compliance_status = 'approved', is_online = true
 where user_id = '11111111-1111-1111-1111-111111111111';
select test.eq(public.refresh_all_driver_compliance(), 1, 'daily job finds the lapsed driver');
select test.eq((select (compliance_status, is_online)::text from public.drivers
                where user_id = '11111111-1111-1111-1111-111111111111'),
               '(expired,f)', 'daily job blocks and takes the driver offline');
select test.fails($$update public.drivers set is_online = true
                    where user_id = '11111111-1111-1111-1111-111111111111'$$,
                  'online_only_when_approved', 'the database refuses online drivers who are not approved');

-- ---------------------------------------------------------------- server-only tables
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.fails($$select * from public.phone_verifications$$, 'permission denied',
                  'apps cannot read phone verifications');
select test.fails($$select public.refresh_all_driver_compliance()$$, 'permission denied',
                  'apps cannot run the daily job');
select test.as_postgres();
