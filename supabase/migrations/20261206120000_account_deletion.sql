-- Account deletion. Apple requires that anyone who can make an account in an
-- app can also delete it from inside the app (App Store guideline 5.1.1(v)).
--
-- The server calls delete_account after checking who is asking. It removes
-- the sign-in, profile, driver record, vehicle, documents, location and
-- WhatsApp chat. Finished trips stay, for safety and disputes, but no longer
-- say who the rider or driver was. The server deletes the document files from
-- storage itself, since Supabase doesn't allow that from SQL.

-- Trips, shared rides and review records outlive the people in them.
alter table public.trips alter column rider_id drop not null;
alter table public.shared_rides alter column created_by drop not null;

alter table public.trips
  drop constraint trips_rider_id_fkey,
  add constraint trips_rider_id_fkey foreign key (rider_id) references public.profiles (id) on delete set null,
  drop constraint trips_driver_id_fkey,
  add constraint trips_driver_id_fkey foreign key (driver_id) references public.drivers (user_id) on delete set null,
  drop constraint trips_cancelled_by_fkey,
  add constraint trips_cancelled_by_fkey foreign key (cancelled_by) references public.profiles (id) on delete set null,
  -- A completed trip may have lost its driver to an account deletion.
  drop constraint driver_when_matched,
  add constraint driver_when_matched
    check (status in ('searching', 'cancelled', 'no_drivers', 'completed') or driver_id is not null);

alter table public.shared_rides
  drop constraint shared_rides_created_by_fkey,
  add constraint shared_rides_created_by_fkey foreign key (created_by) references public.profiles (id) on delete set null;

alter table public.driver_documents
  drop constraint driver_documents_reviewed_by_fkey,
  add constraint driver_documents_reviewed_by_fkey foreign key (reviewed_by) references public.profiles (id) on delete set null;

alter table public.audit_log
  drop constraint audit_log_actor_id_fkey,
  add constraint audit_log_actor_id_fkey foreign key (actor_id) references public.profiles (id) on delete set null;

create function public.delete_account(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_profile public.profiles;
begin
  select * into v_profile from public.profiles where id = p_user;
  if not found then
    raise exception 'account_not_found: This account doesn''t exist any more.';
  end if;
  -- Admins sign in to the dashboard; removing one is a decision for another admin.
  if v_profile.is_admin then
    raise exception 'account_admin: Admin accounts can''t be deleted from the app.';
  end if;
  if exists (
    select 1 from public.trips
    where (rider_id = p_user or driver_id = p_user)
      and status in ('searching', 'accepted', 'arrived', 'in_progress')
  ) then
    raise exception 'account_active_trip: Finish or cancel your trip first.';
  end if;

  if v_profile.phone is not null then
    delete from public.phone_verifications where phone = v_profile.phone;
  end if;
  -- Cascades to the profile, driver, vehicle, documents, location, offers and
  -- WhatsApp chat, and clears the person from trips and review records.
  delete from auth.users where id = p_user;
end;
$$;

revoke all on function public.delete_account(uuid) from public, anon, authenticated;
grant execute on function public.delete_account(uuid) to service_role;
