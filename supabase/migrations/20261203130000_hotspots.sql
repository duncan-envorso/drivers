-- Hotspots: places and times where drivers already wait, like Shoprite around
-- 1pm on a Saturday, where pickups cost less.
--
-- An admin adds them on the dashboard: a point, a radius, weekly time windows
-- (Africa/Johannesburg) and a discount, either a percent of the base fare or
-- a rand amount off it. A pickup inside an active hotspot during one of its
-- windows gets the discount. It comes off the base fare only (the driver is
-- already close, so the empty drive to the pickup is short), never takes the
-- base below zero, and the minimum fare still applies, so drivers keep the
-- per-km rate and never earn less than the minimum. Where hotspots overlap,
-- the biggest discount wins.
--
-- It's applied in price_trip, so the app, WhatsApp and shared rides all get
-- it. Quotes say which hotspot and how much it saved. Hotspots are only what
-- an admin adds; nothing is found or learned automatically.
--
-- Mirrored in packages/shared/src/hotspots.ts.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.hotspots (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 60),
  center extensions.geography(Point, 4326) not null,
  radius_m integer not null check (radius_m between 50 and 3000),
  -- Exactly one of these: a percent of the base fare, or cents off it.
  discount_pct smallint check (discount_pct between 1 and 100),
  discount_cents integer check (discount_cents between 100 and 100000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((discount_pct is null) <> (discount_cents is null))
);
create index hotspots_center on public.hotspots using gist (center) where active;
create trigger hotspots_touch before update on public.hotspots
  for each row execute function public.touch_updated_at();

-- When a hotspot is on, each week, in Cape Town time. A window that runs past
-- midnight is two windows.
create table public.hotspot_windows (
  id uuid primary key default gen_random_uuid(),
  hotspot_id uuid not null references public.hotspots (id) on delete cascade,
  -- 1 is Monday, 7 is Sunday (ISO).
  day smallint not null check (day between 1 and 7),
  start_time time not null,
  end_time time not null check (end_time <= '24:00'),
  check (start_time < end_time)
);
create index hotspot_windows_hotspot on public.hotspot_windows (hotspot_id);

-- Only the database functions below read or change them.
alter table public.hotspots enable row level security;
alter table public.hotspot_windows enable row level security;

-- A shared ride keeps the hotspot discount on its base fare from when it was
-- started, like its night or busy-time multiplier. Left out of an insert, the
-- shared_rides_hotspot trigger below works it out for now; a booking for later
-- can set it for its own pickup time.
alter table public.shared_rides
  add column base_off_cents integer not null default 0 check (base_off_cents >= 0);
alter table public.shared_rides alter column base_off_cents drop default;

-- ---------------------------------------------------------------------------
-- Pricing
-- ---------------------------------------------------------------------------

-- How much a hotspot takes off a base fare: a percent of it, or a rand
-- amount, never more than the base itself.
create function public.hotspot_off(p_base integer, p_pct integer, p_cents integer) returns integer
language sql immutable set search_path = '' as $$
  select greatest(0, least(coalesce(p_base, 0),
                           case when p_pct is not null then round(coalesce(p_base, 0) * p_pct / 100.0)::integer
                                else coalesce(p_cents, 0) end));
$$;

-- The hotspot a pickup is in at a moment, and what it takes off the base
-- fare. No row when there's none. The biggest discount wins, then the smaller
-- hotspot.
create function public.hotspot_at(p_point extensions.geography, p_at timestamptz, p_base integer)
returns table (id uuid, name text, base_off_cents integer)
language sql stable security definer set search_path = '' as $$
  select h.id, h.name, public.hotspot_off(p_base, h.discount_pct, h.discount_cents)
  from public.hotspots h
  where h.active
    and extensions.st_dwithin(h.center, p_point, h.radius_m)
    and exists (
      select 1 from public.hotspot_windows w
      where w.hotspot_id = h.id
        and w.day = extract(isodow from p_at at time zone 'Africa/Johannesburg')
        and (p_at at time zone 'Africa/Johannesburg')::time >= w.start_time
        and (p_at at time zone 'Africa/Johannesburg')::time < w.end_time)
  order by 3 desc, h.radius_m, h.id
  limit 1;
$$;

-- As before, with the hotspot discount on the base fare. hotspot_off_cents is
-- what the rider actually saves (0 when the minimum fare swallows it).
drop function public.price_trip(extensions.geography, extensions.geography, integer, integer, timestamptz);
create function public.price_trip(
  p_pickup extensions.geography, p_dropoff extensions.geography, p_road_distance_m integer,
  p_passengers integer, p_at timestamptz default now()
)
returns table (from_zone uuid, from_name text, to_zone uuid, to_name text, distance_m integer,
               distance_source text, passengers integer, time_band text, multiplier numeric, fare_cents integer,
               return_m integer, return_cents integer,
               hotspot_id uuid, hotspot_name text, hotspot_off_cents integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from public.fare_zones := public.zone_at(p_pickup);
  v_to public.fare_zones := public.zone_at(p_dropoff);
  v_default public.fare_settings;
  v_dist record;
  v_band record;
  v_hot record;
  v_passengers integer := coalesce(p_passengers, 1);
  v_base integer;
  v_per_km integer;
  v_min integer;
  v_full integer;
  v_fare integer;
  v_return_m integer := 0;
  v_return_cents integer := 0;
begin
  if v_passengers < 1 or v_passengers > 7 then
    raise exception 'A ride takes 1 to 7 passengers' using errcode = '22023', hint = 'passengers';
  end if;
  if v_from.id is null then
    raise exception 'We don''t pick up there yet' using errcode = 'P0001', hint = 'outside_area_pickup';
  end if;
  select * into v_default from public.fare_settings;
  select * into v_dist from public.trip_distance(p_pickup, p_dropoff, p_road_distance_m);
  if v_dist.distance_m > v_default.max_trip_km * 1000 then
    raise exception 'That''s further than we go. Trips can be up to % km.', v_default.max_trip_km
      using errcode = 'P0001', hint = 'trip_too_long';
  end if;
  select * into v_band from public.time_band(p_at, v_default);
  v_base := coalesce(v_from.base_fare_cents, v_default.base_fare_cents);
  v_per_km := coalesce(v_from.per_km_cents, v_default.per_km_cents);
  v_min := coalesce(v_from.min_fare_cents, v_default.min_fare_cents);
  if v_to.id is null then
    v_return_m := public.return_distance(p_dropoff);
    v_return_cents := public.return_charge(v_return_m, v_per_km, v_default.return_pct);
  end if;
  select * into v_hot from public.hotspot_at(p_pickup, p_at, v_base);
  v_full := public.fare_for_distance(v_dist.distance_m, v_base, v_per_km, v_min, v_band.multiplier,
                                     v_default.extra_passenger_cents, v_passengers);
  v_fare := public.fare_for_distance(v_dist.distance_m, v_base - coalesce(v_hot.base_off_cents, 0), v_per_km, v_min,
                                     v_band.multiplier, v_default.extra_passenger_cents, v_passengers);
  return query select v_from.id, v_from.name, v_to.id, coalesce(v_to.name, 'Outside our area'),
    v_dist.distance_m, v_dist.distance_source, v_passengers, v_band.band, v_band.multiplier,
    v_fare + v_return_cents, v_return_m, v_return_cents,
    case when v_full > v_fare then v_hot.id end, case when v_full > v_fare then v_hot.name end, v_full - v_fare;
end;
$$;

-- {hotspot: {name, off_cents}} for a quote, when the hotspot saved the rider
-- something; nothing otherwise, so other quotes look as they always did.
create function public.hotspot_json(p_name text, p_off_cents integer) returns jsonb
language sql immutable set search_path = '' as $$
  select case when coalesce(p_off_cents, 0) > 0
              then jsonb_build_object('hotspot', jsonb_build_object('name', p_name, 'off_cents', p_off_cents))
              else '{}'::jsonb end;
$$;

create or replace function public.quote_fare(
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
                            'time_band', v.time_band, 'multiplier', v.multiplier, 'fare_cents', v.fare_cents,
                            'outside_area', v.to_zone is null, 'return_cents', v.return_cents)
         || public.hotspot_json(v.hotspot_name, v.hotspot_off_cents);
end;
$$;

-- ---------------------------------------------------------------------------
-- Shared rides: the hotspot discount comes off the shared base fare too.
-- ---------------------------------------------------------------------------

-- Set when the ride is started, from its pickup and zone, unless the insert
-- gave it.
create function public.shared_ride_hotspot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_base integer;
begin
  if new.base_off_cents is not null then
    return new;
  end if;
  select coalesce(z.base_fare_cents, s.base_fare_cents) into v_base
    from public.fare_settings s left join public.fare_zones z on z.id = new.from_zone;
  new.base_off_cents := coalesce((select h.base_off_cents from public.hotspot_at(new.pickup, now(), v_base) h), 0);
  return new;
end;
$$;
create trigger shared_rides_hotspot before insert on public.shared_rides
  for each row execute function public.shared_ride_hotspot();

-- As in the dropoff_anywhere migration, with the ride's base fare less its
-- hotspot discount.
create or replace function public.share_ride_plan(
  p_ride public.shared_rides,
  p_new_dropoff extensions.geography default null,
  p_new_distance_m integer default null,
  p_new_passengers integer default null,
  p_new_solo_cents integer default null
) returns table (trip_id uuid, stop integer, share_cents integer, current_cents integer, solo_cents integer,
                 route_m integer, total_cents integer, ok boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.fare_settings;
  z public.fare_zones;
  ids uuid[];
  drops extensions.geography[];
  dists integer[];
  pax integer[];
  cur integer[];
  solo integer[];
  backs integer[];
  n integer;
  v_per_km integer;
begin
  select * into s from public.fare_settings;
  select * into z from public.fare_zones where id = p_ride.from_zone;
  select coalesce(array_agg(m.id order by m.requested_at, m.id), '{}'),
         coalesce(array_agg(m.dropoff order by m.requested_at, m.id), '{}'),
         coalesce(array_agg(m.distance_m order by m.requested_at, m.id), '{}'),
         coalesce(array_agg(m.passengers::integer order by m.requested_at, m.id), '{}'),
         coalesce(array_agg(m.fare_cents order by m.requested_at, m.id), '{}'),
         coalesce(array_agg(coalesce(m.solo_fare_cents, m.fare_cents) order by m.requested_at, m.id), '{}'),
         coalesce(array_agg(coalesce(m.return_m, 0) order by m.requested_at, m.id), '{}')
    into ids, drops, dists, pax, cur, solo, backs
    from public.share_members(p_ride.id) m
   where m.status <> 'in_progress';
  if p_new_dropoff is not null then
    ids := ids || null::uuid;
    drops := drops || p_new_dropoff;
    dists := dists || p_new_distance_m;
    pax := pax || p_new_passengers;
    cur := cur || null::integer;
    solo := solo || p_new_solo_cents;
    backs := backs || case when (public.zone_at(p_new_dropoff)).id is null
                           then public.return_distance(p_new_dropoff) else 0 end;
  end if;
  n := coalesce(array_length(ids, 1), 0);
  if n = 0 then
    return;
  end if;
  v_per_km := coalesce(z.per_km_cents, s.per_km_cents);
  return query
    select ids[p.idx], p.stop, p.share_cents, cur[p.idx], solo[p.idx], p.route_m, p.total_cents,
           (n = 1 or p.share_cents * 100 <= solo[p.idx] * s.share_cap_pct)
           and (cur[p.idx] is null or p.share_cents <= cur[p.idx])
    from public.share_plan(drops, dists, pax, solo,
                           greatest(coalesce(z.base_fare_cents, s.base_fare_cents)
                                    - coalesce(p_ride.base_off_cents, 0), 0),
                           v_per_km,
                           coalesce(z.min_fare_cents, s.min_fare_cents),
                           p_ride.multiplier, s.share_stop_cents, s.share_min_cents, s.extra_passenger_cents,
                           backs, v_per_km * s.return_pct / 100.0) p;
end;
$$;

-- As in the dropoff_anywhere migration, with the hotspot in the solo price.
create or replace function public.quote_shared_ride(
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_road_distance_m integer default null,
  p_passengers integer default 1,
  p_ride_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.fare_settings;
  v_ride public.shared_rides;
  v_pickup extensions.geography;
  v_dropoff extensions.geography := public.make_point(p_dropoff_lat, p_dropoff_lng);
  v record;
  v_found record;
  v_ok boolean;
  v_share integer;
  v_reason text;
  v_solo jsonb;
begin
  select * into s from public.fare_settings;
  if p_ride_id is not null then
    select * into v_ride from public.shared_rides where id = p_ride_id;
    if not found or v_ride.status not in ('gathering', 'dispatching') then
      raise exception 'That shared ride has already left' using errcode = 'P0001', hint = 'share_gone';
    end if;
    v_pickup := v_ride.pickup;
  else
    v_pickup := public.make_point(p_pickup_lat, p_pickup_lng);
  end if;

  select * into v from public.price_trip(v_pickup, v_dropoff, p_road_distance_m, p_passengers);
  v_solo := jsonb_build_object('from_zone', v.from_name, 'to_zone', v.to_name, 'distance_m', v.distance_m,
                               'distance_source', v.distance_source, 'passengers', v.passengers,
                               'time_band', v.time_band, 'multiplier', v.multiplier, 'fare_cents', v.fare_cents,
                               'outside_area', v.to_zone is null, 'return_cents', v.return_cents)
            || public.hotspot_json(v.hotspot_name, v.hotspot_off_cents);

  if not s.share_enabled then
    v_reason := 'off';
  elsif p_ride_id is not null then
    if exists (select 1 from public.trips where shared_ride_id = v_ride.id and rider_id = auth.uid()
                and status in ('searching', 'accepted', 'arrived', 'in_progress')) then
      v_reason := 'already_in';
    elsif public.share_seats_used(v_ride.id) + v.passengers > s.share_max_seats then
      v_reason := 'full';
    else
      select bool_and(p.ok), min(p.share_cents) filter (where p.trip_id is null) into v_ok, v_share
        from public.share_ride_plan(v_ride, v_dropoff, v.distance_m, v.passengers, v.fare_cents) p;
      if not v_ok then
        v_reason := 'too_far';
      end if;
    end if;
  elsif v.passengers >= s.share_max_seats then
    v_reason := 'full';
  else
    select * into v_found from public.share_find_open(v_pickup, v_dropoff, v.distance_m, v.passengers,
                                                       v.fare_cents, auth.uid());
    if v_found.ride_id is not null then
      select * into v_ride from public.shared_rides where id = v_found.ride_id;
      v_share := v_found.share_cents;
    else
      v_reason := 'none';
    end if;
  end if;

  return jsonb_build_object(
    'solo', v_solo,
    'wait_seconds', s.share_wait_seconds,
    'max_seats', s.share_max_seats,
    'reason', v_reason,
    'share', case when v_reason is null then jsonb_build_object(
      'ride_id', v_ride.id,
      'kind', v_ride.kind,
      'fare_cents', v_share,
      'pickup', public.point_json(v_ride.pickup),
      'pickup_note', v_ride.pickup_note,
      'riders', (select coalesce(jsonb_agg(jsonb_build_object('first_name', public.first_name_of(m.rider_id),
                                                              'passengers', m.passengers)
                                           order by m.requested_at, m.id), '[]'::jsonb)
                 from public.share_members(v_ride.id) m),
      'seats_left', greatest(s.share_max_seats - public.share_seats_used(v_ride.id) - v.passengers, 0)) end);
end;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard
-- ---------------------------------------------------------------------------

create function public.hotspot_row_json(h public.hotspots) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', h.id, 'name', h.name, 'active', h.active,
    'lat', extensions.st_y(h.center::extensions.geometry), 'lng', extensions.st_x(h.center::extensions.geometry),
    'radius_m', h.radius_m, 'discount_pct', h.discount_pct, 'discount_cents', h.discount_cents,
    'windows', (select coalesce(jsonb_agg(jsonb_build_object('day', w.day,
                                                             'start', to_char(w.start_time, 'HH24:MI'),
                                                             'end', case when w.end_time = '24:00' then '24:00'
                                                                         else to_char(w.end_time, 'HH24:MI') end)
                                          order by w.day, w.start_time), '[]'::jsonb)
                from public.hotspot_windows w where w.hotspot_id = h.id));
$$;

create function public.admin_hotspots() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see hotspots' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(public.hotspot_row_json(h) order by h.name) from public.hotspots h), '[]'::jsonb);
end;
$$;

-- Adds or changes a hotspot and replaces its windows. p: {id?, name, lat, lng,
-- radius_m, discount_pct | discount_cents, active, windows: [{day, start, end}]}.
create function public.admin_save_hotspot(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_name text := trim(coalesce(p ->> 'name', ''));
  v_lat double precision;
  v_lng double precision;
  v_radius integer;
  v_pct integer;
  v_cents integer;
  v_windows jsonb := coalesce(p -> 'windows', '[]'::jsonb);
  w jsonb;
  v_day integer;
  v_start time;
  v_end time;
begin
  if not public.is_admin() then
    raise exception 'Only admins can change hotspots' using errcode = '42501';
  end if;
  if length(v_name) not between 2 and 60 then
    raise exception 'Give the hotspot a name of 2 to 60 letters' using errcode = '22023';
  end if;
  begin
    v_lat := (p ->> 'lat')::double precision;
    v_lng := (p ->> 'lng')::double precision;
    v_radius := (p ->> 'radius_m')::integer;
    v_pct := nullif(p ->> 'discount_pct', '')::integer;
    v_cents := nullif(p ->> 'discount_cents', '')::integer;
  exception when others then
    raise exception 'Some of the hotspot isn''t a number' using errcode = '22023';
  end;
  if v_lat is null or v_lng is null or v_lat not between -90 and 90 or v_lng not between -180 and 180 then
    raise exception 'Put the hotspot on the map' using errcode = '22023';
  end if;
  if v_radius is null or v_radius not between 50 and 3000 then
    raise exception 'The hotspot''s size must be 50 to 3 000 m across from the middle' using errcode = '22023';
  end if;
  if (v_pct is null) = (v_cents is null) then
    raise exception 'Give the discount as a percent or a rand amount' using errcode = '22023';
  end if;
  if v_pct is not null and v_pct not between 1 and 100 then
    raise exception 'A percent discount must be 1 to 100%%' using errcode = '22023';
  end if;
  if v_cents is not null and v_cents not between 100 and 100000 then
    raise exception 'A rand discount must be R1 to R1 000' using errcode = '22023';
  end if;
  if jsonb_typeof(v_windows) <> 'array' or jsonb_array_length(v_windows) = 0 then
    raise exception 'Add at least one time when the hotspot is on' using errcode = '22023';
  end if;
  if jsonb_array_length(v_windows) > 50 then
    raise exception 'A hotspot can have at most 50 times' using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.hotspots (name, center, radius_m, discount_pct, discount_cents, active)
    values (v_name, public.make_point(v_lat, v_lng), v_radius, v_pct, v_cents, coalesce((p ->> 'active')::boolean, true))
    returning id into v_id;
  else
    update public.hotspots
       set name = v_name, center = public.make_point(v_lat, v_lng), radius_m = v_radius,
           discount_pct = v_pct, discount_cents = v_cents, active = coalesce((p ->> 'active')::boolean, true)
     where id = v_id;
    if not found then
      raise exception 'That hotspot has been deleted' using errcode = 'P0002';
    end if;
    delete from public.hotspot_windows where hotspot_id = v_id;
  end if;

  for w in select * from jsonb_array_elements(v_windows) loop
    begin
      v_day := (w ->> 'day')::integer;
      v_start := (w ->> 'start')::time;
      v_end := (w ->> 'end')::time;
    exception when others then
      raise exception 'A time isn''t right: use hours like 12:00 to 14:30' using errcode = '22023';
    end;
    if v_day is null or v_day not between 1 and 7 then
      raise exception 'Choose a day for each time' using errcode = '22023';
    end if;
    if v_start is null or v_end is null or v_end > '24:00' or v_start >= v_end then
      raise exception 'Each time must end after it starts, on the same day (split ones past midnight in two)'
        using errcode = '22023';
    end if;
    insert into public.hotspot_windows (hotspot_id, day, start_time, end_time) values (v_id, v_day, v_start, v_end);
  end loop;

  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  select auth.uid(), 'hotspot.saved', 'hotspot', v_id::text, public.hotspot_row_json(h)
    from public.hotspots h where h.id = v_id;
  return v_id;
end;
$$;

create function public.admin_delete_hotspot(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change hotspots' using errcode = '42501';
  end if;
  delete from public.hotspots where id = p_id;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (auth.uid(), 'hotspot.deleted', 'hotspot', p_id::text, '{}'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

revoke all on table public.hotspots, public.hotspot_windows from anon, authenticated;
revoke all on function public.hotspot_off(integer, integer, integer) from public, anon, authenticated;
revoke all on function public.hotspot_at(extensions.geography, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.price_trip(extensions.geography, extensions.geography, integer, integer, timestamptz)
  from public, anon, authenticated;
revoke all on function public.hotspot_json(text, integer) from public, anon, authenticated;
revoke all on function public.shared_ride_hotspot() from public, anon, authenticated;
revoke all on function public.hotspot_row_json(public.hotspots) from public, anon, authenticated;
revoke all on function public.admin_hotspots() from public, anon;
revoke all on function public.admin_save_hotspot(jsonb) from public, anon;
revoke all on function public.admin_delete_hotspot(uuid) from public, anon;
grant execute on function public.admin_hotspots() to authenticated;
grant execute on function public.admin_save_hotspot(jsonb) to authenticated;
grant execute on function public.admin_delete_hotspot(uuid) to authenticated;
