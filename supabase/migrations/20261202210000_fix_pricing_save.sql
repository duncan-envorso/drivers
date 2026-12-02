-- Saving the default pricing failed in production with "UPDATE requires a
-- WHERE clause": Supabase runs API requests with pg-safeupdate, which refuses
-- an UPDATE without WHERE even on a one-row table. Same function, with one.

-- Takes the same fields admin_fare_settings returns.
create or replace function public.admin_save_fare_settings(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.fare_settings;
begin
  if not public.is_admin() then
    raise exception 'Only admins can change fares' using errcode = '42501';
  end if;
  begin
    v := jsonb_populate_record(null::public.fare_settings, p);
  exception when others then
    raise exception 'Some of the pricing isn''t a number' using errcode = '22023';
  end;
  if v.base_fare_cents is null or v.per_km_cents is null or v.min_fare_cents is null
     or v.extra_passenger_cents is null or v.night_multiplier is null or v.night_start_hour is null
     or v.night_end_hour is null or v.peak_multiplier is null then
    raise exception 'Fill in every pricing field' using errcode = '22023';
  end if;
  perform public.check_pricing(v.base_fare_cents, v.per_km_cents, v.min_fare_cents);
  if v.extra_passenger_cents < 0 or v.extra_passenger_cents > 100000 then
    raise exception 'The extra passenger charge must be between R0 and R1 000' using errcode = '22023';
  end if;
  if v.night_multiplier < 1 or v.night_multiplier > 3 or v.peak_multiplier < 1 or v.peak_multiplier > 3 then
    raise exception 'Night and peak multipliers must be between 1 and 3' using errcode = '22023';
  end if;
  if v.night_start_hour not between 0 and 23 or v.night_end_hour not between 0 and 23 then
    raise exception 'Night hours must be between 0 and 23' using errcode = '22023';
  end if;
  update public.fare_settings
     set base_fare_cents = v.base_fare_cents, per_km_cents = v.per_km_cents, min_fare_cents = v.min_fare_cents,
         extra_passenger_cents = v.extra_passenger_cents, night_multiplier = v.night_multiplier,
         night_start_hour = v.night_start_hour, night_end_hour = v.night_end_hour,
         peak_multiplier = v.peak_multiplier
   where id;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (auth.uid(), 'fare.default_set', 'fare_settings', 'default', to_jsonb(v) - 'id' - 'updated_at');
end;
$$;
