-- Driver onboarding: profiles, drivers, vehicles, documents, admin review and
-- the rule that a driver can only go online while every required document is
-- approved and in date.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

create type public.document_type as enum (
  'id_or_work_permit',
  'drivers_licence',
  'prdp',
  'police_clearance',
  'operating_licence',
  'vehicle_licence_disc',
  'roadworthy',
  'passenger_insurance'
);

create type public.document_status as enum ('pending', 'approved', 'rejected');

-- incomplete:     a required document is missing or was rejected
-- expired:        an approved document has passed its expiry date
-- pending_review: everything is uploaded, some of it is waiting for an admin
-- approved:       every required document is approved and in date
create type public.compliance_status as enum ('incomplete', 'expired', 'pending_review', 'approved');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- One row per person (the architecture doc's "users" table; named profiles so
-- it doesn't clash with auth.users).
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  phone text unique,
  full_name text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.drivers (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  compliance_status public.compliance_status not null default 'incomplete',
  is_online boolean not null default false,
  accepts_card boolean not null default false,
  went_online_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint online_only_when_approved check (not is_online or compliance_status = 'approved')
);

-- One vehicle per driver for the pilot. Fleet owners can come later.
create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null unique references public.drivers (user_id) on delete cascade,
  registration text not null check (length(trim(registration)) between 2 and 12),
  make text not null,
  model text not null,
  colour text,
  seats smallint not null default 4 check (seats between 1 and 16),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Which documents every driver needs. Kept as data so admins can change the
-- list without a code change.
create table public.document_requirements (
  type public.document_type primary key,
  label text not null,
  required boolean not null default true,
  -- When true an admin must record an expiry date to approve the document.
  expiry_required boolean not null default true,
  sort_order smallint not null
);

insert into public.document_requirements (type, label, expiry_required, sort_order) values
  ('id_or_work_permit',    'SA ID or work permit',         false, 1),
  ('drivers_licence',      'Driver''s licence',            true,  2),
  ('prdp',                 'Professional driving permit',  true,  3),
  ('police_clearance',     'Police clearance certificate', false, 4),
  ('operating_licence',    'Operating licence',            true,  5),
  ('vehicle_licence_disc', 'Vehicle licence disc',         true,  6),
  ('roadworthy',           'Roadworthy certificate',       true,  7),
  ('passenger_insurance',  'Passenger liability insurance', true, 8);

-- Every upload is kept. The newest row per (driver, type) is the current one,
-- but an older approved document stays valid until it expires, so uploading a
-- renewal early never knocks a driver offline.
create table public.driver_documents (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.drivers (user_id) on delete cascade,
  type public.document_type not null,
  file_path text not null,
  status public.document_status not null default 'pending',
  -- The driver may suggest the expiry date; the admin confirms it on approval.
  expires_on date,
  rejection_reason text,
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint rejection_has_reason check (status <> 'rejected' or rejection_reason is not null)
);

create index driver_documents_driver_type_idx
  on public.driver_documents (driver_id, type, created_at desc);
create index driver_documents_pending_idx
  on public.driver_documents (created_at) where status = 'pending';

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id),
  action text not null,
  subject_type text not null,
  subject_id text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- WhatsApp phone verification. Only the server (service role) touches this.
create table public.phone_verifications (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  code text not null,
  secret_hash text not null,
  confirmed_at timestamptz,
  consumed_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index phone_verifications_lookup_idx on public.phone_verifications (phone, code);
create index phone_verifications_created_idx on public.phone_verifications (phone, created_at desc);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();
create trigger drivers_touch before update on public.drivers
  for each row execute function public.touch_updated_at();
create trigger vehicles_touch before update on public.vehicles
  for each row execute function public.touch_updated_at();

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = auth.uid()), false);
$$;

-- A profile for every new auth user. Phone sign-ups carry the number; admins
-- sign in with email and have none.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, phone, full_name)
  values (
    new.id,
    case when new.phone is null or new.phone = '' then null
         when left(new.phone, 1) = '+' then new.phone
         else '+' || new.phone end,
    nullif(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Compliance
-- ---------------------------------------------------------------------------

-- Works out a driver's status from their documents as of a given day.
create function public.compute_driver_compliance(p_driver_id uuid, p_on date default current_date)
returns public.compliance_status
language sql stable security definer set search_path = '' as $$
  with per_type as (
    select
      r.type,
      exists (
        select 1 from public.driver_documents d
        where d.driver_id = p_driver_id and d.type = r.type and d.status = 'approved'
          and (d.expires_on is null or d.expires_on >= p_on)
      ) as valid,
      (
        select d.status from public.driver_documents d
        where d.driver_id = p_driver_id and d.type = r.type
        order by d.created_at desc, d.id desc
        limit 1
      ) as latest
    from public.document_requirements r
    where r.required
  )
  select case
    when exists (select 1 from per_type where not valid and (latest is null or latest = 'rejected'))
      then 'incomplete'
    when exists (select 1 from per_type where not valid and latest = 'approved')
      then 'expired'
    when exists (select 1 from per_type where not valid and latest = 'pending')
      then 'pending_review'
    else 'approved'
  end::public.compliance_status;
$$;

-- Stores the current status and takes the driver offline if they no longer
-- qualify.
create function public.refresh_driver_compliance(p_driver_id uuid)
returns public.compliance_status
language plpgsql security definer set search_path = '' as $$
declare
  v_status public.compliance_status := public.compute_driver_compliance(p_driver_id);
begin
  update public.drivers
     set compliance_status = v_status,
         is_online = case when v_status = 'approved' then is_online else false end
   where user_id = p_driver_id
     and (compliance_status is distinct from v_status
          or (is_online and v_status <> 'approved'));
  return v_status;
end;
$$;

-- Run once a day by the cron job so expired documents block drivers even if
-- nobody touches their record.
create function public.refresh_all_driver_compliance()
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_driver uuid;
  v_changed integer := 0;
  v_before public.compliance_status;
begin
  for v_driver, v_before in select user_id, compliance_status from public.drivers loop
    if public.refresh_driver_compliance(v_driver) is distinct from v_before then
      v_changed := v_changed + 1;
    end if;
  end loop;
  return v_changed;
end;
$$;

create function public.on_document_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.refresh_driver_compliance(new.driver_id);
  return null;
end;
$$;

create trigger driver_documents_refresh after insert or update on public.driver_documents
  for each row execute function public.on_document_change();

-- Driver uploads always start pending, whatever the client sends.
create function public.prepare_document_upload() returns trigger
language plpgsql as $$
begin
  if not public.is_admin() and auth.uid() is not null then
    new.status := 'pending';
    new.rejection_reason := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
  end if;
  return new;
end;
$$;

create trigger driver_documents_prepare before insert on public.driver_documents
  for each row execute function public.prepare_document_upload();

-- ---------------------------------------------------------------------------
-- Actions the apps call
-- ---------------------------------------------------------------------------

-- Called by the driver app after sign-in. Safe to call more than once.
create function public.become_driver()
returns public.drivers
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.drivers;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  insert into public.drivers (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  perform public.refresh_driver_compliance(auth.uid());
  select * into v_row from public.drivers where user_id = auth.uid();
  return v_row;
end;
$$;

-- The only way a driver goes online. Checks documents as of today rather than
-- trusting the stored status, so a document that expired overnight blocks
-- the driver even before the daily job has run.
create function public.set_driver_online(p_online boolean)
returns public.drivers
language plpgsql security definer set search_path = '' as $$
declare
  v_status public.compliance_status;
  v_row public.drivers;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if not exists (select 1 from public.drivers where user_id = auth.uid()) then
    raise exception 'Not registered as a driver' using errcode = 'P0002';
  end if;

  v_status := public.refresh_driver_compliance(auth.uid());

  if p_online and v_status <> 'approved' then
    raise exception 'Documents not approved (%)', v_status
      using errcode = 'P0001', hint = 'compliance_' || v_status::text;
  end if;

  update public.drivers
     set is_online = p_online,
         went_online_at = case when p_online then now() else went_online_at end
   where user_id = auth.uid()
  returning * into v_row;
  return v_row;
end;
$$;

-- Admin decision on one pending document.
create function public.review_document(
  p_document_id uuid,
  p_approve boolean,
  p_expires_on date default null,
  p_reason text default null
)
returns public.driver_documents
language plpgsql security definer set search_path = '' as $$
declare
  v_doc public.driver_documents;
  v_req public.document_requirements;
begin
  if not public.is_admin() then
    raise exception 'Only admins can review documents' using errcode = '42501';
  end if;

  select * into v_doc from public.driver_documents where id = p_document_id for update;
  if not found then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if v_doc.status <> 'pending' then
    raise exception 'Document has already been reviewed' using errcode = 'P0001';
  end if;

  select * into v_req from public.document_requirements where type = v_doc.type;

  if p_approve then
    if v_req.expiry_required and p_expires_on is null then
      raise exception 'An expiry date is required for %', v_req.label using errcode = '22023';
    end if;
    if p_expires_on is not null and p_expires_on < current_date then
      raise exception 'This document has already expired' using errcode = '22023';
    end if;
    update public.driver_documents
       set status = 'approved', expires_on = p_expires_on, rejection_reason = null,
           reviewed_by = auth.uid(), reviewed_at = now()
     where id = p_document_id
    returning * into v_doc;
  else
    if p_reason is null or length(trim(p_reason)) = 0 then
      raise exception 'Give the driver a reason for the rejection' using errcode = '22023';
    end if;
    update public.driver_documents
       set status = 'rejected', rejection_reason = trim(p_reason),
           reviewed_by = auth.uid(), reviewed_at = now()
     where id = p_document_id
    returning * into v_doc;
  end if;

  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (
    auth.uid(),
    case when p_approve then 'document.approved' else 'document.rejected' end,
    'driver_document',
    v_doc.id::text,
    jsonb_build_object('driver_id', v_doc.driver_id, 'type', v_doc.type,
                       'expires_on', v_doc.expires_on, 'reason', v_doc.rejection_reason)
  );

  return v_doc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Access rules
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.drivers enable row level security;
alter table public.vehicles enable row level security;
alter table public.document_requirements enable row level security;
alter table public.driver_documents enable row level security;
alter table public.audit_log enable row level security;
alter table public.phone_verifications enable row level security;

-- Start from nothing and grant only what each role needs.
revoke all on public.profiles, public.drivers, public.vehicles, public.document_requirements,
  public.driver_documents, public.audit_log, public.phone_verifications
  from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

grant select on public.drivers to authenticated;
grant update (accepts_card) on public.drivers to authenticated;
create policy drivers_select on public.drivers for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy drivers_update_own on public.drivers for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select on public.vehicles to authenticated;
grant insert (driver_id, registration, make, model, colour, seats) on public.vehicles to authenticated;
grant update (registration, make, model, colour, seats) on public.vehicles to authenticated;
create policy vehicles_select on public.vehicles for select to authenticated
  using (driver_id = auth.uid() or public.is_admin());
create policy vehicles_insert_own on public.vehicles for insert to authenticated
  with check (driver_id = auth.uid());
create policy vehicles_update_own on public.vehicles for update to authenticated
  using (driver_id = auth.uid()) with check (driver_id = auth.uid());

grant select on public.document_requirements to anon, authenticated;
create policy requirements_read on public.document_requirements for select to anon, authenticated
  using (true);

grant select on public.driver_documents to authenticated;
grant insert (driver_id, type, file_path, expires_on) on public.driver_documents to authenticated;
create policy documents_select on public.driver_documents for select to authenticated
  using (driver_id = auth.uid() or public.is_admin());
create policy documents_insert_own on public.driver_documents for insert to authenticated
  with check (
    driver_id = auth.uid()
    and file_path like auth.uid()::text || '/%'
  );

grant select on public.audit_log to authenticated;
create policy audit_admin_read on public.audit_log for select to authenticated
  using (public.is_admin());

-- phone_verifications: no grants, no policies. Service role only.

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.become_driver() to authenticated;
grant execute on function public.set_driver_online(boolean) to authenticated;
grant execute on function public.review_document(uuid, boolean, date, text) to authenticated;
grant execute on function public.compute_driver_compliance(uuid, date) to service_role;
grant execute on function public.refresh_driver_compliance(uuid) to service_role;
grant execute on function public.refresh_all_driver_compliance() to service_role;

-- ---------------------------------------------------------------------------
-- Document storage
-- ---------------------------------------------------------------------------

-- Private bucket. Files live at <driver user id>/<document type>/<file name>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'driver-documents', 'driver-documents', false, 10485760,
  array['image/jpeg', 'image/png', 'image/heic', 'image/webp', 'application/pdf']
)
on conflict (id) do nothing;

create policy driver_documents_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'driver-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy driver_documents_read on storage.objects for select to authenticated
  using (
    bucket_id = 'driver-documents'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );
