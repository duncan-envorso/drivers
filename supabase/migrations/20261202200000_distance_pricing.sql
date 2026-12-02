-- Fares by distance instead of by zone pair.
--
-- A trip costs a base fare plus a rate per kilometre, times the night or peak
-- multiplier when one applies, never less than a minimum, plus a charge for
-- each extra passenger, rounded to the nearest rand. The distance is the road distance the
-- rider app gets from free OpenStreetMap routing; when that isn't available,
-- or looks wrong, the straight line times ROAD_FACTOR stands in. The price is
-- fixed when the trip is booked.
--
-- Zones now only mark where we operate: pickup and drop-off must both be in an
-- active zone. The pickup zone may have its own base fare, rate and minimum;
-- anything it leaves blank comes from the default pricing.

-- ---------------------------------------------------------------------------
-- Pricing
-- ---------------------------------------------------------------------------

-- One row: the default pricing.
create table public.fare_settings (
  id boolean primary key default true check (id),
  base_fare_cents integer not null check (base_fare_cents between 0 and 1000000),
  per_km_cents integer not null check (per_km_cents between 0 and 100000),
  min_fare_cents integer not null check (min_fare_cents between 100 and 1000000),
  -- Each passenger after the first.
  extra_passenger_cents integer not null check (extra_passenger_cents between 0 and 100000),
  -- Night runs from night_start_hour to night_end_hour, Cape Town time, and may
  -- cross midnight. Peak is weekdays 06:00 to 09:00 and 16:00 to 19:00.
  -- A multiplier of 1 turns the band off.
  night_multiplier numeric(3, 2) not null check (night_multiplier between 1 and 3),
  night_start_hour smallint not null check (night_start_hour between 0 and 23),
  night_end_hour smallint not null check (night_end_hour between 0 and 23),
  peak_multiplier numeric(3, 2) not null check (peak_multiplier between 1 and 3),
  updated_at timestamptz not null default now()
);
-- Starting prices, in line with what Atlantis pays today (a short ride is
-- R30 to R100 a person): R20 plus R6 a km, at least R30, R10 for each extra
-- passenger, 20% more from 20:00 to 05:00, and no peak surcharge yet.
insert into public.fare_settings (base_fare_cents, per_km_cents, min_fare_cents, extra_passenger_cents,
                                  night_multiplier, night_start_hour, night_end_hour, peak_multiplier)
values (2000, 600, 3000, 1000, 1.20, 20, 5, 1.00);

create trigger fare_settings_touch before update on public.fare_settings
  for each row execute function public.touch_updated_at();

-- Blank means "use the default".
alter table public.fare_zones
  add column base_fare_cents integer check (base_fare_cents between 0 and 1000000),
  add column per_km_cents integer check (per_km_cents between 0 and 100000),
  add column min_fare_cents integer check (min_fare_cents between 100 and 1000000);

-- What the fare was worked out from. Empty for trips booked at zone fares.
alter table public.trips
  add column distance_m integer check (distance_m > 0),
  add column distance_source text check (distance_source in ('road', 'estimate')),
  add column passengers smallint not null default 1 check (passengers between 1 and 7),
  add column time_band text check (time_band in ('night', 'peak'));

-- ---------------------------------------------------------------------------
-- Retire the zone-pair fares. They are kept in the audit log for the record.
-- ---------------------------------------------------------------------------

insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
select null, 'fare.retired', 'fare_rule', r.from_zone || ':' || r.to_zone,
       jsonb_build_object('from', f.name, 'to', t.name, 'price_cents', r.price_cents)
from public.fare_rules r
join public.fare_zones f on f.id = r.from_zone
join public.fare_zones t on t.id = r.to_zone;

drop function public.quote_fare(double precision, double precision, double precision, double precision);
drop function public.request_trip(double precision, double precision, double precision, double precision,
                                  text, text, boolean);
drop function public.fare_between(extensions.geography, extensions.geography);
drop function public.check_fare(uuid, uuid, text, text, integer);
drop function public.admin_set_fare(uuid, uuid, integer);
drop table public.fare_rules;

-- ---------------------------------------------------------------------------
-- Working out a fare. Mirrored in packages/shared/src/pricing.ts.
-- ---------------------------------------------------------------------------

-- Roads wind: a trip is about this much longer than the straight line.
create function public.road_factor() returns numeric
language sql immutable set search_path = '' as $$ select 1.3 $$;

-- The smallest active zone a point is in, so a town inside a bigger area wins.
create function public.zone_at(p_point extensions.geography) returns public.fare_zones
language sql stable security definer set search_path = '' as $$
  select z.* from public.fare_zones z
  where z.active and extensions.st_covers(z.area, p_point)
  order by extensions.st_area(z.area) limit 1;
$$;

-- (base + rate × km) × multiplier, at least the minimum, plus extra
-- passengers, to the nearest rand.
create function public.fare_for_distance(
  p_distance_m integer, p_base integer, p_per_km integer, p_min integer,
  p_multiplier numeric, p_extra_passenger integer, p_passengers integer
) returns integer
language sql immutable set search_path = '' as $$
  select (round((greatest(p_min, (p_base + p_per_km * p_distance_m / 1000.0) * p_multiplier)
                 + p_extra_passenger * (p_passengers - 1)) / 100.0) * 100)::integer;
$$;

-- Whether a moment falls in the night or peak band, and its multiplier.
-- Night wins where the two overlap.
create function public.time_band(p_at timestamptz, p_settings public.fare_settings,
                                 out band text, out multiplier numeric)
language plpgsql stable set search_path = '' as $$
declare
  v_local timestamp := p_at at time zone 'Africa/Johannesburg';
  v_hour integer := extract(hour from v_local);
  v_weekday boolean := extract(isodow from v_local) <= 5;
  v_night boolean;
begin
  -- The night may wrap past midnight, e.g. 20 to 5.
  if p_settings.night_start_hour < p_settings.night_end_hour then
    v_night := v_hour >= p_settings.night_start_hour and v_hour < p_settings.night_end_hour;
  else
    v_night := v_hour >= p_settings.night_start_hour or v_hour < p_settings.night_end_hour;
  end if;
  if p_settings.night_multiplier > 1 and p_settings.night_start_hour <> p_settings.night_end_hour and v_night then
    band := 'night';
    multiplier := p_settings.night_multiplier;
  elsif p_settings.peak_multiplier > 1 and v_weekday and (v_hour between 6 and 8 or v_hour between 16 and 18) then
    band := 'peak';
    multiplier := p_settings.peak_multiplier;
  else
    band := null;
    multiplier := 1;
  end if;
end;
$$;

-- The distance a trip is charged on. A road distance from the app is used when
-- it is plausible: at least the straight line, and not absurdly longer. Anything
-- else (none sent, a routing error, a tampered app) gets the estimate.
create function public.trip_distance(
  p_pickup extensions.geography, p_dropoff extensions.geography, p_road_distance_m integer,
  out distance_m integer, out distance_source text
)
language plpgsql stable set search_path = '' as $$
declare
  v_straight double precision := extensions.st_distance(p_pickup, p_dropoff);
begin
  if p_road_distance_m is not null and p_road_distance_m >= v_straight
     and p_road_distance_m <= v_straight * 4 + 2000 then
    distance_m := p_road_distance_m;
    distance_source := 'road';
  else
    distance_m := greatest(1, round(v_straight * public.road_factor()))::integer;
    distance_source := 'estimate';
  end if;
end;
$$;

create function public.price_trip(
  p_pickup extensions.geography, p_dropoff extensions.geography, p_road_distance_m integer,
  p_passengers integer, p_at timestamptz default now()
)
returns table (from_zone uuid, from_name text, to_zone uuid, to_name text, distance_m integer,
               distance_source text, passengers integer, time_band text, multiplier numeric, fare_cents integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from public.fare_zones := public.zone_at(p_pickup);
  v_to public.fare_zones := public.zone_at(p_dropoff);
  v_default public.fare_settings;
  v_dist record;
  v_band record;
  v_passengers integer := coalesce(p_passengers, 1);
begin
  if v_passengers < 1 or v_passengers > 7 then
    raise exception 'A ride takes 1 to 7 passengers' using errcode = '22023', hint = 'passengers';
  end if;
  if v_from.id is null then
    raise exception 'We don''t pick up there yet' using errcode = 'P0001', hint = 'outside_area_pickup';
  end if;
  if v_to.id is null then
    raise exception 'We don''t drop off there yet' using errcode = 'P0001', hint = 'outside_area_dropoff';
  end if;
  select * into v_default from public.fare_settings;
  select * into v_dist from public.trip_distance(p_pickup, p_dropoff, p_road_distance_m);
  select * into v_band from public.time_band(p_at, v_default);
  return query select v_from.id, v_from.name, v_to.id, v_to.name, v_dist.distance_m, v_dist.distance_source,
    v_passengers, v_band.band, v_band.multiplier,
    public.fare_for_distance(v_dist.distance_m,
                             coalesce(v_from.base_fare_cents, v_default.base_fare_cents),
                             coalesce(v_from.per_km_cents, v_default.per_km_cents),
                             coalesce(v_from.min_fare_cents, v_default.min_fare_cents),
                             v_band.multiplier, v_default.extra_passenger_cents, v_passengers);
end;
$$;

-- ---------------------------------------------------------------------------
-- Quoting and booking
-- ---------------------------------------------------------------------------

create function public.quote_fare(
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_road_distance_m integer default null,
  p_passengers integer default 1
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v record;
begin
  select * into v from public.price_trip(public.make_point(p_pickup_lat, p_pickup_lng),
                                         public.make_point(p_dropoff_lat, p_dropoff_lng), p_road_distance_m,
                                         p_passengers);
  return jsonb_build_object('from_zone', v.from_name, 'to_zone', v.to_name, 'distance_m', v.distance_m,
                            'distance_source', v.distance_source, 'passengers', v.passengers,
                            'time_band', v.time_band, 'multiplier', v.multiplier, 'fare_cents', v.fare_cents);
end;
$$;

-- p_quoted_fare_cents is the price the rider was shown. If pricing changed in
-- between, the booking is refused so they never pay more than they agreed to.
create function public.request_trip(
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_pickup_note text default null,
  p_dropoff_note text default null,
  p_needs_card boolean default false,
  p_road_distance_m integer default null,
  p_quoted_fare_cents integer default null,
  p_passengers integer default 1
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pickup extensions.geography := public.make_point(p_pickup_lat, p_pickup_lng);
  v_dropoff extensions.geography := public.make_point(p_dropoff_lat, p_dropoff_lng);
  v record;
  v_trip public.trips;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if exists (select 1 from public.trips where rider_id = auth.uid()
              and status in ('searching', 'accepted', 'arrived', 'in_progress')) then
    raise exception 'You already have a trip booked' using errcode = 'P0001', hint = 'active_trip';
  end if;
  if extensions.st_dwithin(v_pickup, v_dropoff, 200) then
    raise exception 'Pickup and drop-off are too close together' using errcode = '22023';
  end if;

  select * into v from public.price_trip(v_pickup, v_dropoff, p_road_distance_m, p_passengers);
  if p_quoted_fare_cents is not null and p_quoted_fare_cents <> v.fare_cents then
    raise exception 'The fare is now R%. Check it and book again.',
      case when v.fare_cents % 100 = 0 then (v.fare_cents / 100)::text else to_char(v.fare_cents / 100.0, 'FM999990.00') end
      using errcode = 'P0001', hint = 'fare_changed';
  end if;

  insert into public.trips (rider_id, pickup, pickup_note, dropoff, dropoff_note,
                            from_zone, to_zone, fare_cents, distance_m, distance_source, passengers, time_band,
                            needs_card)
  values (auth.uid(), v_pickup, nullif(trim(p_pickup_note), ''), v_dropoff, nullif(trim(p_dropoff_note), ''),
          v.from_zone, v.to_zone, v.fare_cents, v.distance_m, v.distance_source, v.passengers, v.time_band,
          coalesce(p_needs_card, false))
  returning * into v_trip;

  perform public.dispatch_trip(v_trip.id);
  select * into v_trip from public.trips where id = v_trip.id;
  return public.trip_json(v_trip, false);
end;
$$;

-- trip_json gains the distance.
create or replace function public.trip_json(p_trip public.trips, p_for_driver boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p_trip.id,
    'status', p_trip.status,
    'fare_cents', p_trip.fare_cents,
    'distance_m', p_trip.distance_m,
    'passengers', p_trip.passengers,
    'time_band', p_trip.time_band,
    'needs_card', p_trip.needs_card,
    'paid_by', p_trip.paid_by,
    'pickup', public.point_json(p_trip.pickup),
    'pickup_note', p_trip.pickup_note,
    'dropoff', public.point_json(p_trip.dropoff),
    'dropoff_note', p_trip.dropoff_note,
    'from_zone', (select name from public.fare_zones where id = p_trip.from_zone),
    'to_zone', (select name from public.fare_zones where id = p_trip.to_zone),
    'cancel_reason', p_trip.cancel_reason,
    'cancelled_by_rider', p_trip.cancelled_by = p_trip.rider_id,
    'requested_at', p_trip.requested_at,
    'search_started_at', p_trip.search_started_at,
    'accepted_at', p_trip.accepted_at,
    'arrived_at', p_trip.arrived_at,
    'started_at', p_trip.started_at,
    'completed_at', p_trip.completed_at,
    'cancelled_at', p_trip.cancelled_at
  )
  || case when p_for_driver then jsonb_build_object(
       'rider', (select jsonb_build_object('first_name', split_part(coalesce(p.full_name, 'Rider'), ' ', 1))
                 from public.profiles p where p.id = p_trip.rider_id))
     else jsonb_build_object(
       'driver', (select jsonb_build_object(
                    'first_name', split_part(coalesce(p.full_name, 'Your driver'), ' ', 1),
                    'accepts_card', d.accepts_card,
                    'vehicle', (select jsonb_build_object('make', v.make, 'model', v.model,
                                                          'colour', v.colour, 'registration', v.registration)
                                from public.vehicles v where v.driver_id = d.user_id))
                  from public.drivers d join public.profiles p on p.id = d.user_id
                  where d.user_id = p_trip.driver_id),
       -- The fallback when Realtime isn't connected: the last stored position.
       'driver_location', case when p_trip.status in ('accepted', 'arrived', 'in_progress') then
                  (select jsonb_build_object('lat', extensions.st_y(l.location::extensions.geometry),
                                             'lng', extensions.st_x(l.location::extensions.geometry),
                                             'heading', l.heading, 'at', l.updated_at)
                   from public.driver_locations l where l.driver_id = p_trip.driver_id) end)
     end;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard
-- ---------------------------------------------------------------------------

create or replace function public.admin_zones() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see fare zones' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', z.id, 'name', z.name, 'active', z.active,
      'area_km2', round((extensions.st_area(z.area) / 1e6)::numeric, 1),
      'base_fare_cents', z.base_fare_cents, 'per_km_cents', z.per_km_cents, 'min_fare_cents', z.min_fare_cents,
      'geojson', extensions.st_asgeojson(z.area, 5)::jsonb) order by z.name)
    from public.fare_zones z), '[]'::jsonb);
end;
$$;

create function public.admin_fare_settings() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see pricing' using errcode = '42501';
  end if;
  return (select to_jsonb(s) - 'id' from public.fare_settings s);
end;
$$;

create function public.check_pricing(p_base integer, p_per_km integer, p_min integer) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_base is not null and (p_base < 0 or p_base > 1000000) then
    raise exception 'The base fare must be between R0 and R10 000' using errcode = '22023';
  end if;
  if p_per_km is not null and (p_per_km < 0 or p_per_km > 100000) then
    raise exception 'The rate per km must be between R0 and R1 000' using errcode = '22023';
  end if;
  if p_min is not null and (p_min < 100 or p_min > 1000000) then
    raise exception 'The minimum fare must be between R1 and R10 000' using errcode = '22023';
  end if;
end;
$$;

-- Takes the same fields admin_fare_settings returns.
create function public.admin_save_fare_settings(p jsonb) returns void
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
         peak_multiplier = v.peak_multiplier;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (auth.uid(), 'fare.default_set', 'fare_settings', 'default', to_jsonb(v) - 'id' - 'updated_at');
end;
$$;

-- A zone's own pricing. A null value means the zone uses the default.
create function public.admin_set_zone_pricing(p_zone_id uuid, p_base_fare_cents integer, p_per_km_cents integer,
                                              p_min_fare_cents integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change fares' using errcode = '42501';
  end if;
  perform public.check_pricing(p_base_fare_cents, p_per_km_cents, p_min_fare_cents);
  update public.fare_zones
     set base_fare_cents = p_base_fare_cents, per_km_cents = p_per_km_cents, min_fare_cents = p_min_fare_cents
   where id = p_zone_id;
  if not found then
    raise exception 'That zone no longer exists' using errcode = 'P0002';
  end if;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (auth.uid(), 'fare.zone_set', 'fare_zone', p_zone_id::text,
          jsonb_build_object('base_fare_cents', p_base_fare_cents, 'per_km_cents', p_per_km_cents,
                             'min_fare_cents', p_min_fare_cents));
end;
$$;

-- The trips page shows the distance too.
create or replace function public.admin_trips(p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see trips' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(s.r order by (s.r ->> 'requested_at') desc)
    from (
      select jsonb_build_object(
        'id', t.id, 'status', t.status, 'fare_cents', t.fare_cents, 'distance_m', t.distance_m,
        'passengers', t.passengers, 'paid_by', t.paid_by, 'needs_card', t.needs_card,
        'from_zone', fz.name, 'to_zone', tz.name, 'pickup_note', t.pickup_note,
        'rider', jsonb_build_object('name', rp.full_name, 'phone', rp.phone),
        'driver', case when t.driver_id is null then null
                       else jsonb_build_object('name', dp.full_name, 'phone', dp.phone) end,
        'offers', (select count(*) from public.trip_offers o where o.trip_id = t.id),
        'cancel_reason', t.cancel_reason,
        'requested_at', t.requested_at, 'accepted_at', t.accepted_at,
        'completed_at', t.completed_at, 'cancelled_at', t.cancelled_at) as r
      from public.trips t
      join public.fare_zones fz on fz.id = t.from_zone
      join public.fare_zones tz on tz.id = t.to_zone
      join public.profiles rp on rp.id = t.rider_id
      left join public.profiles dp on dp.id = t.driver_id
      order by t.requested_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 500)
    ) s), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

alter table public.fare_settings enable row level security;
revoke all on public.fare_settings from anon, authenticated;

revoke all on function public.road_factor() from public, anon, authenticated;
revoke all on function public.fare_for_distance(integer, integer, integer, integer, numeric, integer, integer)
  from public, anon, authenticated;
revoke all on function public.time_band(timestamptz, public.fare_settings) from public, anon, authenticated;
revoke all on function public.check_pricing(integer, integer, integer) from public, anon, authenticated;
revoke all on function public.zone_at(extensions.geography) from public, anon, authenticated;
revoke all on function public.trip_distance(extensions.geography, extensions.geography, integer)
  from public, anon, authenticated;
revoke all on function public.price_trip(extensions.geography, extensions.geography, integer, integer, timestamptz)
  from public, anon, authenticated;
revoke all on function public.quote_fare(double precision, double precision, double precision, double precision,
  integer, integer) from public, anon;
revoke all on function public.request_trip(double precision, double precision, double precision, double precision,
  text, text, boolean, integer, integer, integer) from public, anon;
revoke all on function public.admin_fare_settings() from public, anon;
revoke all on function public.admin_save_fare_settings(jsonb) from public, anon;
revoke all on function public.admin_set_zone_pricing(uuid, integer, integer, integer) from public, anon;

grant execute on function public.quote_fare(double precision, double precision, double precision, double precision,
  integer, integer) to authenticated;
grant execute on function public.request_trip(double precision, double precision, double precision, double precision,
  text, text, boolean, integer, integer, integer) to authenticated;
grant execute on function public.admin_fare_settings() to authenticated;
grant execute on function public.admin_save_fare_settings(jsonb) to authenticated;
grant execute on function public.admin_set_zone_pricing(uuid, integer, integer, integer) to authenticated;
