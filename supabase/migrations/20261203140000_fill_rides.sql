-- Filling rides: a driver waiting at a hotspot fills their car, like a taxi
-- at a rank.
--
-- A driver who is online and parked inside an active hotspot taps "Fill my
-- car" and says how many seats they have free. Riders whose pickup is near
-- the car (inside the hotspot and within fill_setting('walk_metres')) see
-- "Ride filling up at Shoprite · 2 of 4 seats left · leaves when full or by
-- 13:20" with their share, and can book a slot. Before booking they see only
-- the hotspot, the seats and the time: no names, no car. Once booked they see
-- the driver, the car and where it's parked, and the other riders' first names.
--
-- The car leaves as soon as every seat is booked, or fill_wait_minutes after
-- the first booking with whoever is in, or when the driver taps "Leave now".
-- Leaving puts every rider's trip straight to "arrived": the car is already
-- there. A car nobody books within fill_empty_minutes stops filling and the
-- driver gets normal offers again. While filling, the driver gets no offers.
--
-- A rider books at the ride-alone price as usual, and is then asked: wait
-- for others and pay at most R X? X is share_cap_pct (80%) of riding alone,
-- from the first slot, even if nobody else books. As others book, everyone's
-- price follows the shared split (shared_rides migration) on the hotspot's
-- discounted base, and only ever goes down. A slot is only offered if every
-- rider stays under the cap. Riding alone next to a filling car can cost
-- fill_alone_pct extra (0 to start with).
--
-- The rider's trip is 'searching' while the car fills, so the apps treat it
-- as an active booking; the ride itself is 'matched' (its driver is known),
-- so dispatch never offers it to anyone else.

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------

alter table public.fare_settings
  add column fill_enabled boolean not null default true,
  add column fill_wait_minutes smallint not null default 15 check (fill_wait_minutes between 1 and 60),
  add column fill_empty_minutes smallint not null default 30 check (fill_empty_minutes between 5 and 180),
  add column fill_alone_pct smallint not null default 0 check (fill_alone_pct between 0 and 100);

-- Fixed rules, mirrored in packages/shared/src/trips.ts.
create function public.fill_setting(p_name text) returns integer
language sql immutable as $$
  select case p_name
    when 'walk_metres' then 1000  -- furthest a rider is shown a car from their pickup
    when 'max_seats' then 7       -- most slots a driver can open
  end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

alter table public.shared_rides drop constraint shared_rides_kind_check;
alter table public.shared_rides add constraint shared_rides_kind_check check (kind in ('group', 'open', 'fill'));

alter table public.shared_rides
  -- The driver filling their car, and the hotspot they're at.
  add column driver_id uuid references public.drivers (user_id) on delete cascade,
  add column hotspot_id uuid references public.hotspots (id) on delete set null,
  -- Slots the driver opened.
  add column seats smallint check (seats between 1 and 7),
  -- The first booking starts the clock to leave.
  add column first_booked_at timestamptz,
  -- When an empty car stops filling.
  add column fill_until timestamptz,
  -- When the car left; null while it fills.
  add column left_at timestamptz,
  add constraint shared_rides_fill_fields check (
    (kind = 'fill') = (driver_id is not null and seats is not null and fill_until is not null));

-- A driver fills one car at a time.
create unique index shared_rides_one_fill_per_driver on public.shared_rides (driver_id)
  where kind = 'fill' and left_at is null and status <> 'closed';
create index shared_rides_filling_pickup on public.shared_rides using gist (pickup)
  where kind = 'fill' and left_at is null and status <> 'closed';

-- ---------------------------------------------------------------------------
-- The filling car
-- ---------------------------------------------------------------------------

-- When a filling car leaves if it doesn't fill first: fill_wait_minutes after
-- the first booking. Null before anyone books.
create function public.fill_leave_by(p_ride public.shared_rides) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select p_ride.first_booked_at + make_interval(mins => (select fill_wait_minutes from public.fare_settings));
$$;

-- Is this car still filling?
create function public.fill_open(p_ride public.shared_rides) returns boolean
language sql immutable as $$
  select p_ride.kind = 'fill' and p_ride.left_at is null and p_ride.status <> 'closed';
$$;

-- The car leaves now with whoever booked: their trips go straight to
-- "arrived", since the car is already at the pickup.
create function public.fill_leave(p_ride_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ride public.shared_rides;
begin
  select * into v_ride from public.shared_rides where id = p_ride_id for update;
  if not found or not public.fill_open(v_ride) then
    return;
  end if;
  update public.shared_rides set left_at = now() where id = v_ride.id;
  update public.trips
     set status = 'arrived', driver_id = v_ride.driver_id, accepted_at = now(), arrived_at = now()
   where shared_ride_id = v_ride.id and status = 'searching';
  perform public.send_broadcast('driver:' || v_ride.driver_id, 'fill', jsonb_build_object('ride_id', v_ride.id));
end;
$$;

-- Moves a filling car along: it leaves when full or when its wait is up, and
-- stops filling when nobody booked in time. Called by the apps' checks and
-- by the fill-rides job.
create function public.fill_check(p_ride_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ride public.shared_rides;
  v_used integer;
begin
  select * into v_ride from public.shared_rides where id = p_ride_id for update;
  if not found or not public.fill_open(v_ride) then
    return;
  end if;
  v_used := public.share_seats_used(v_ride.id);
  if v_used > 0 and (v_used >= v_ride.seats or public.fill_leave_by(v_ride) <= now()) then
    perform public.fill_leave(v_ride.id);
  elsif v_used = 0 and v_ride.fill_until <= now() then
    update public.shared_rides set status = 'closed' where id = v_ride.id;
    perform public.send_broadcast('driver:' || v_ride.driver_id, 'fill', jsonb_build_object('ride_id', v_ride.id));
  end if;
end;
$$;

-- The most a rider who waits in a filling car pays: share_cap_pct of riding
-- alone, rounded down to the rand. They pay this even if nobody else books,
-- and less as others do.
create function public.fill_most(p_solo_cents integer) returns integer
language sql stable security definer set search_path = '' as $$
  select (floor(p_solo_cents * (select share_cap_pct from public.fare_settings) / 10000.0) * 100)::integer;
$$;

-- The best filling car for a rider at this pickup going to this drop-off:
-- the nearest whose riders all stay under the cap with them in. Null when
-- there's none. Prices use the straight-line distance from the car, since the
-- rider doesn't know exactly where it is until they book.
create function public.fill_offer(
  p_pickup extensions.geography, p_dropoff extensions.geography, p_passengers integer, p_rider uuid
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.fare_settings;
  v_ride public.shared_rides;
  v record;
  v_used integer;
  v_ok boolean;
  v_share integer;
begin
  select * into s from public.fare_settings;
  if not s.share_enabled or not s.fill_enabled then
    return null;
  end if;
  for v_ride in
    select r.* from public.shared_rides r
      left join public.hotspots h on h.id = r.hotspot_id
     where r.kind = 'fill' and r.left_at is null and r.status <> 'closed'
       and r.driver_id is distinct from p_rider
       and extensions.st_dwithin(r.pickup, p_pickup,
                                 least(coalesce(h.radius_m, public.fill_setting('walk_metres')),
                                       public.fill_setting('walk_metres')))
     order by r.pickup operator(extensions.<->) p_pickup
     limit 10
  loop
    continue when extensions.st_dwithin(v_ride.pickup, p_dropoff, 200);
    v_used := public.share_seats_used(v_ride.id);
    continue when v_used + coalesce(p_passengers, 1) > v_ride.seats;
    begin
      select * into v from public.price_trip(v_ride.pickup, p_dropoff, null, p_passengers);
    exception when others then
      continue;
    end;
    select bool_and(p.ok), min(p.share_cents) filter (where p.trip_id is null) into v_ok, v_share
      from public.share_ride_plan(v_ride, p_dropoff, v.distance_m, v.passengers, v.fare_cents) p;
    continue when not v_ok;
    -- Waiting is worth it from the first slot: never more than the cap.
    v_share := least(v_share, public.fill_most(v.fare_cents));
    return jsonb_build_object(
      'ride_id', v_ride.id,
      'hotspot', v_ride.pickup_note,
      'seats', v_ride.seats,
      'seats_left', v_ride.seats - v_used,
      -- If this rider books now and nobody else does.
      'leave_by', coalesce(public.fill_leave_by(v_ride),
                           now() + make_interval(mins => s.fill_wait_minutes)),
      'fare_cents', v_share,
      'solo_cents', v.fare_cents,
      'distance_m', v.distance_m,
      -- How far the car is, to the nearest 50 m.
      'away_m', (ceil(extensions.st_distance(v_ride.pickup, p_pickup) / 50) * 50)::integer);
  end loop;
  return null;
end;
$$;

-- The extra a rider pays to ride alone now when a car is filling at their
-- pickup: fill_alone_pct of the fare, to the nearest rand. 0 when there's no
-- filling car or it's off.
create function public.fill_alone_extra(p_pickup extensions.geography, p_fare_cents integer, p_rider uuid)
returns integer
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.fare_settings;
begin
  select * into s from public.fare_settings;
  if s.fill_alone_pct = 0 or not s.share_enabled or not s.fill_enabled then
    return 0;
  end if;
  if not exists (select 1 from public.shared_rides r left join public.hotspots h on h.id = r.hotspot_id
                  where r.kind = 'fill' and r.left_at is null and r.status <> 'closed'
                    and r.driver_id is distinct from p_rider
                    and public.share_seats_used(r.id) < r.seats
                    and extensions.st_dwithin(r.pickup, p_pickup,
                                              least(coalesce(h.radius_m, public.fill_setting('walk_metres')),
                                                    public.fill_setting('walk_metres')))) then
    return 0;
  end if;
  return (round(p_fare_cents * s.fill_alone_pct / 10000.0) * 100)::integer;
end;
$$;

-- What the driver sees of the car they're filling.
create function public.fill_driver_json(p_ride public.shared_rides) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'ride_id', p_ride.id,
    'hotspot', p_ride.pickup_note,
    'seats', p_ride.seats,
    'seats_used', public.share_seats_used(p_ride.id),
    'leave_by', public.fill_leave_by(p_ride),
    'fill_until', p_ride.fill_until,
    'total_cents', (select coalesce(sum(m.fare_cents), 0) from public.share_members(p_ride.id) m),
    'riders', (select coalesce(jsonb_agg(jsonb_build_object(
                  'first_name', public.first_name_of(m.rider_id), 'passengers', m.passengers,
                  'fare_cents', m.fare_cents, 'needs_card', m.needs_card,
                  'to_zone', public.place_name(m.to_zone, m.dropoff_note)) order by m.requested_at, m.id), '[]'::jsonb)
               from public.share_members(p_ride.id) m));
$$;

-- ---------------------------------------------------------------------------
-- Driver actions
-- ---------------------------------------------------------------------------

-- Opens p_seats slots in the driver's car where they're parked. They must be
-- online, free, and inside an active hotspot.
create function public.start_fill(p_seats integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.fare_settings;
  v_loc public.driver_locations;
  v_zone public.fare_zones;
  v_hot record;
  v_band record;
  v_max integer;
begin
  select * into s from public.fare_settings;
  if not s.share_enabled or not s.fill_enabled then
    raise exception 'Filling your car is switched off right now' using errcode = 'P0001', hint = 'fill_off';
  end if;
  if not exists (select 1 from public.drivers where user_id = auth.uid() and is_online) then
    raise exception 'Go online to share your location' using errcode = 'P0001', hint = 'offline';
  end if;
  if exists (select 1 from public.trips where driver_id = auth.uid() and status in ('accepted', 'arrived', 'in_progress'))
     or exists (select 1 from public.trip_offers where driver_id = auth.uid() and status = 'pending' and expires_at > now()) then
    raise exception 'Finish your trip first' using errcode = 'P0001', hint = 'fill_busy';
  end if;
  if exists (select 1 from public.shared_rides r where r.driver_id = auth.uid() and public.fill_open(r)) then
    return public.driver_current();
  end if;
  select * into v_loc from public.driver_locations
   where driver_id = auth.uid()
     and updated_at > now() - make_interval(secs => public.dispatch_setting('location_fresh_seconds'));
  if not found then
    raise exception 'We can''t see where you are. Check your location is on.' using errcode = 'P0001', hint = 'fill_location';
  end if;
  v_zone := public.zone_at(v_loc.location);
  if v_zone.id is null then
    raise exception 'You can fill your car only at a hotspot while it''s on' using errcode = 'P0001', hint = 'fill_not_hotspot';
  end if;
  select * into v_hot from public.hotspot_at(v_loc.location, now(), coalesce(v_zone.base_fare_cents, s.base_fare_cents));
  if not found then
    raise exception 'You can fill your car only at a hotspot while it''s on' using errcode = 'P0001', hint = 'fill_not_hotspot';
  end if;
  select least(coalesce(v.seats, 4), public.fill_setting('max_seats')) into v_max
    from public.drivers d left join public.vehicles v on v.driver_id = d.user_id where d.user_id = auth.uid();
  if p_seats is null or p_seats < 1 or p_seats > v_max then
    raise exception 'Choose 1 to % seats', v_max using errcode = '22023', hint = 'fill_seats';
  end if;
  select * into v_band from public.time_band(now(), s);

  insert into public.shared_rides (kind, code, status, pickup, pickup_note, from_zone, dispatch_at, time_band,
                                   multiplier, created_by, driver_id, hotspot_id, seats, fill_until)
  values ('fill', public.new_share_code(), 'matched', v_loc.location, v_hot.name, v_zone.id, now(), v_band.band,
          v_band.multiplier, auth.uid(), auth.uid(), v_hot.id, p_seats,
          now() + make_interval(mins => s.fill_empty_minutes));
  return public.driver_current();
end;
$$;

-- Leave now with whoever has booked.
create function public.fill_leave_now() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ride public.shared_rides;
begin
  select * into v_ride from public.shared_rides r where r.driver_id = auth.uid() and public.fill_open(r);
  if not found then
    raise exception 'You''re not filling your car' using errcode = 'P0001', hint = 'fill_gone';
  end if;
  if public.share_seats_used(v_ride.id) = 0 then
    raise exception 'Nobody has booked yet. Stop filling instead.' using errcode = 'P0001', hint = 'fill_empty';
  end if;
  perform public.fill_leave(v_ride.id);
  return public.driver_current();
end;
$$;

-- Stop filling. Only while nobody has booked: riders who did are waiting.
create function public.stop_fill() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ride public.shared_rides;
begin
  select * into v_ride from public.shared_rides r where r.driver_id = auth.uid() and public.fill_open(r) for update;
  if found then
    if public.share_seats_used(v_ride.id) > 0 then
      raise exception 'Riders have booked. Tap Leave now to take them.' using errcode = 'P0001', hint = 'fill_booked';
    end if;
    update public.shared_rides set status = 'closed' where id = v_ride.id;
  end if;
  return public.driver_current();
end;
$$;

-- ---------------------------------------------------------------------------
-- Rider actions
-- ---------------------------------------------------------------------------

-- Cars filling near a point, for "Ride filling up near you" before the rider
-- has said where they're going: the hotspot, seats and time only.
create function public.fill_rides_near(p_lat double precision, p_lng double precision) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.fare_settings;
  v_at extensions.geography := public.make_point(p_lat, p_lng);
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  select * into s from public.fare_settings;
  if not s.share_enabled or not s.fill_enabled then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(x.j order by x.d)
    from (
      select jsonb_build_object(
               'ride_id', r.id,
               'hotspot', r.pickup_note,
               'seats', r.seats,
               'seats_left', r.seats - public.share_seats_used(r.id),
               'leave_by', coalesce(public.fill_leave_by(r), now() + make_interval(mins => s.fill_wait_minutes)),
               'away_m', (ceil(extensions.st_distance(r.pickup, v_at) / 50) * 50)::integer) as j,
             extensions.st_distance(r.pickup, v_at) as d
        from public.shared_rides r
        left join public.hotspots h on h.id = r.hotspot_id
       where r.kind = 'fill' and r.left_at is null and r.status <> 'closed'
         and r.driver_id is distinct from auth.uid()
         and public.share_seats_used(r.id) < r.seats
         and extensions.st_dwithin(r.pickup, v_at,
                                   least(coalesce(h.radius_m, public.fill_setting('walk_metres')),
                                         public.fill_setting('walk_metres')))
       order by 2
       limit 5) x), '[]'::jsonb);
end;
$$;

-- Books a slot in a filling car. p_quoted_fare_cents is the share the rider
-- was shown; booking fails with fare_changed if it would be more.
create function public.book_fill_slot(
  p_ride_id uuid,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_dropoff_note text,
  p_needs_card boolean,
  p_quoted_fare_cents integer,
  p_passengers integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.fare_settings;
  v_ride public.shared_rides;
  v_dropoff extensions.geography := public.make_point(p_dropoff_lat, p_dropoff_lng);
  v record;
  v_ok boolean;
  v_share integer;
  v_trip public.trips;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  select * into s from public.fare_settings;
  if not s.share_enabled or not s.fill_enabled then
    raise exception 'Shared rides are switched off right now' using errcode = 'P0001', hint = 'share_off';
  end if;
  if exists (select 1 from public.trips where rider_id = auth.uid()
              and status in ('searching', 'accepted', 'arrived', 'in_progress')) then
    raise exception 'You already have a trip booked' using errcode = 'P0001', hint = 'active_trip';
  end if;
  select * into v_ride from public.shared_rides where id = p_ride_id for update;
  if not found or not public.fill_open(v_ride) or v_ride.driver_id = auth.uid() then
    raise exception 'That car has already left' using errcode = 'P0001', hint = 'share_gone';
  end if;
  if extensions.st_dwithin(v_ride.pickup, v_dropoff, 200) then
    raise exception 'Pickup and drop-off are too close together' using errcode = '22023';
  end if;
  select * into v from public.price_trip(v_ride.pickup, v_dropoff, null, p_passengers);
  if public.share_seats_used(v_ride.id) + v.passengers > v_ride.seats then
    raise exception 'That car is full' using errcode = 'P0001', hint = 'share_full';
  end if;
  select bool_and(p.ok), min(p.share_cents) filter (where p.trip_id is null) into v_ok, v_share
    from public.share_ride_plan(v_ride, v_dropoff, v.distance_m, v.passengers, v.fare_cents) p;
  if not v_ok then
    raise exception 'Your stop is too far off this ride''s route to share. Book your own ride.'
      using errcode = 'P0001', hint = 'share_too_far';
  end if;
  v_share := least(v_share, public.fill_most(v.fare_cents));
  if p_quoted_fare_cents is not null and v_share > p_quoted_fare_cents then
    raise exception 'Your share is now R%. Check it and book again.', v_share / 100
      using errcode = 'P0001', hint = 'fare_changed';
  end if;

  update public.shared_rides set first_booked_at = coalesce(first_booked_at, now())
   where id = v_ride.id returning * into v_ride;
  insert into public.trips (rider_id, pickup, pickup_note, dropoff, dropoff_note, from_zone, to_zone,
                            fare_cents, distance_m, distance_source, passengers, time_band, needs_card,
                            shared_ride_id, solo_fare_cents, search_started_at, return_m, return_cents)
  values (auth.uid(), v_ride.pickup, v_ride.pickup_note, v_dropoff, nullif(trim(p_dropoff_note), ''),
          v.from_zone, v.to_zone, v_share, v.distance_m, v.distance_source, v.passengers, v.time_band,
          coalesce(p_needs_card, false), v_ride.id, v.fare_cents,
          -- Keeps the daily clean-up off it until well after it should have left.
          public.fill_leave_by(v_ride), v.return_m, nullif(v.return_cents, 0))
  returning * into v_trip;
  update public.shared_rides set lead_trip_id = coalesce(lead_trip_id, v_trip.id) where id = v_ride.id;
  perform public.share_apply(v_ride.id);
  perform public.share_notify(v_ride.id);
  perform public.send_broadcast('driver:' || v_ride.driver_id, 'fill', jsonb_build_object('ride_id', v_ride.id));
  perform public.fill_check(v_ride.id);

  select * into v_trip from public.trips where id = v_trip.id;
  return public.trip_json(v_trip, false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Keeping things together
-- ---------------------------------------------------------------------------

-- As in the shared_rides migration, except that a filling car whose riders
-- all leave keeps filling (and its clock to leave starts again) instead of
-- closing.
create or replace function public.on_shared_trip_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_ride public.shared_rides;
begin
  if pg_trigger_depth() > 1 or new.status is not distinct from old.status then
    return null;
  end if;
  select * into v_ride from public.shared_rides where id = new.shared_ride_id for update;

  if old.status = 'searching' and new.status = 'accepted' then
    update public.trips
       set status = 'accepted', driver_id = new.driver_id, accepted_at = new.accepted_at
     where shared_ride_id = v_ride.id and id <> new.id and status = 'searching';
    update public.shared_rides set status = 'matched' where id = v_ride.id;
  elsif old.status = 'accepted' and new.status = 'searching' then
    -- The driver dropped out before pickup: everyone goes back to searching.
    update public.trips
       set status = 'searching', driver_id = null, accepted_at = null, search_started_at = new.search_started_at
     where shared_ride_id = v_ride.id and id <> new.id and status = 'accepted';
    update public.shared_rides set status = 'dispatching' where id = v_ride.id;
  elsif old.status = 'accepted' and new.status = 'arrived' then
    update public.trips set status = 'arrived', arrived_at = new.arrived_at
     where shared_ride_id = v_ride.id and id <> new.id and status = 'accepted';
  elsif old.status = 'arrived' and new.status = 'in_progress' then
    update public.trips set status = 'in_progress', started_at = new.started_at
     where shared_ride_id = v_ride.id and id <> new.id and status = 'arrived';
  elsif old.status = 'searching' and new.status = 'no_drivers' then
    update public.trips set status = 'no_drivers', cancelled_at = coalesce(new.cancelled_at, now())
     where shared_ride_id = v_ride.id and id <> new.id and status = 'searching';
  elsif new.status = 'cancelled' and old.status in ('searching', 'accepted', 'arrived') then
    if v_ride.lead_trip_id = new.id then
      update public.shared_rides
         set lead_trip_id = (select m.id from public.share_members(v_ride.id) m limit 1)
       where id = v_ride.id;
    end if;
    perform public.share_apply(v_ride.id);
    perform public.share_notify(v_ride.id);
    if public.fill_open(v_ride) then
      perform public.send_broadcast('driver:' || v_ride.driver_id, 'fill', jsonb_build_object('ride_id', v_ride.id));
    end if;
  end if;

  if not exists (select 1 from public.share_members(v_ride.id)) then
    if public.fill_open(v_ride) then
      update public.shared_rides set first_booked_at = null, lead_trip_id = null,
             fill_until = greatest(fill_until, now() + interval '5 minutes')
       where id = v_ride.id;
    else
      update public.shared_rides set status = 'closed' where id = v_ride.id and status <> 'closed';
    end if;
  end if;
  return null;
end;
$$;

-- As in the shared_rides migration, plus: a filling car's trips are moved on
-- by fill_check, never offered to other drivers, and a driver filling their
-- car gets no offers.
create or replace function public.dispatch_trip(p_trip_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.trips;
  v_ride public.shared_rides;
  v_needs_card boolean;
  v_max integer;
  v_driver uuid;
  v_distance double precision;
  v_offer public.trip_offers;
begin
  -- A shared ride: lock the ride before any trip, then work on its lead.
  select * into v_trip from public.trips where id = p_trip_id;
  if not found or v_trip.status <> 'searching' then
    return;
  end if;
  if v_trip.shared_ride_id is not null then
    select * into v_ride from public.shared_rides where id = v_trip.shared_ride_id;
    if v_ride.kind = 'fill' then
      perform public.fill_check(v_ride.id);
      return;
    end if;
    select * into v_ride from public.shared_rides where id = v_trip.shared_ride_id for update;
    if v_ride.lead_trip_id is null or v_ride.status not in ('gathering', 'dispatching') then
      return;
    end if;
    p_trip_id := v_ride.lead_trip_id;
    select share_max_seats into v_max from public.fare_settings;
    if v_ride.status = 'gathering' then
      if v_ride.dispatch_at > now() and public.share_seats_used(v_ride.id) < v_max then
        return; -- still waiting for riders to join
      end if;
      update public.shared_rides set status = 'dispatching' where id = v_ride.id;
      update public.trips set search_started_at = now()
       where shared_ride_id = v_ride.id and status = 'searching';
    end if;
  end if;

  select * into v_trip from public.trips where id = p_trip_id for update;
  if not found or v_trip.status <> 'searching' then
    return;
  end if;
  v_needs_card := v_trip.needs_card;
  if v_trip.shared_ride_id is not null then
    select bool_or(needs_card) into v_needs_card from public.share_members(v_trip.shared_ride_id);
  end if;

  perform public.expire_offers();

  if exists (select 1 from public.trip_offers where trip_id = p_trip_id and status = 'pending') then
    return;
  end if;

  if v_trip.search_started_at < now() - make_interval(mins => public.dispatch_setting('search_minutes')) then
    update public.trips set status = 'no_drivers', cancelled_at = now() where id = p_trip_id;
    return;
  end if;

  loop
    select d.user_id, extensions.st_distance(l.location, v_trip.pickup)
      into v_driver, v_distance
      from public.drivers d
      join public.driver_locations l on l.driver_id = d.user_id
     where d.is_online
       and d.compliance_status = 'approved'
       and d.user_id <> v_trip.rider_id
       and (v_trip.shared_ride_id is null
            or not exists (select 1 from public.trips m where m.shared_ride_id = v_trip.shared_ride_id
                            and m.rider_id = d.user_id))
       and (not v_needs_card or d.accepts_card)
       and l.updated_at > now() - make_interval(secs => public.dispatch_setting('location_fresh_seconds'))
       and extensions.st_dwithin(l.location, v_trip.pickup, public.dispatch_setting('max_pickup_metres'))
       and not exists (select 1 from public.trips t where t.driver_id = d.user_id
                        and t.status in ('accepted', 'arrived', 'in_progress'))
       and not exists (select 1 from public.trip_offers o where o.driver_id = d.user_id and o.status = 'pending')
       and not exists (select 1 from public.trip_offers o where o.driver_id = d.user_id and o.trip_id = p_trip_id)
       and not exists (select 1 from public.shared_rides f where f.driver_id = d.user_id and f.kind = 'fill'
                        and f.left_at is null and f.status <> 'closed')
     order by l.location operator(extensions.<->) v_trip.pickup
     limit 1
     for update of d skip locked;

    exit when v_driver is null;

    -- The stored status is refreshed daily; check today's documents too.
    if public.compute_driver_compliance(v_driver) <> 'approved' then
      perform public.refresh_driver_compliance(v_driver);
      v_driver := null;
      continue;
    end if;

    begin
      insert into public.trip_offers (trip_id, driver_id, distance_m, expires_at)
      values (p_trip_id, v_driver, round(v_distance)::integer,
              now() + make_interval(secs => public.dispatch_setting('offer_seconds')))
      returning * into v_offer;
    exception when unique_violation then
      -- Another trip grabbed this driver at the same moment; try the next one.
      v_driver := null;
      continue;
    end;

    perform public.send_broadcast('driver:' || v_driver, 'offer',
                          jsonb_build_object('offer_id', v_offer.id, 'trip_id', p_trip_id,
                                             'expires_at', v_offer.expires_at));
    return;
  end loop;
end;
$$;

-- As in the shared_rides migration, plus the car the driver is filling
-- (moved along first, so it leaves on time while the app is open), and the
-- hotspot they're parked in, if any, so the app can offer to fill the car.
create or replace function public.driver_current() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_offer public.trip_offers;
  v_trip public.trips;
  v_offer_trip public.trips;
  v_fill public.shared_rides;
  v_hotspot jsonb;
  v_loc public.driver_locations;
  v_zone public.fare_zones;
  v_hot record;
  v_seats integer;
begin
  perform public.expire_offers();
  select * into v_fill from public.shared_rides r where r.driver_id = auth.uid() and public.fill_open(r);
  if found then
    perform public.fill_check(v_fill.id);
    select * into v_fill from public.shared_rides r where r.driver_id = auth.uid() and public.fill_open(r);
  end if;
  select * into v_offer from public.trip_offers
   where driver_id = auth.uid() and status = 'pending' limit 1;
  select * into v_trip from public.trips
   where driver_id = auth.uid() and status in ('accepted', 'arrived', 'in_progress')
   order by share_stop nulls first, requested_at limit 1;
  if v_offer.id is not null then
    select * into v_offer_trip from public.trips where id = v_offer.trip_id;
  end if;
  if v_fill.id is null and v_trip.id is null and v_offer.id is null then
    select * into v_loc from public.driver_locations where driver_id = auth.uid();
    if found and exists (select 1 from public.fare_settings where share_enabled and fill_enabled) then
      v_zone := public.zone_at(v_loc.location);
      if v_zone.id is not null then
        select * into v_hot from public.hotspot_at(v_loc.location, now(),
          coalesce(v_zone.base_fare_cents, (select base_fare_cents from public.fare_settings)));
        if found then
          select least(coalesce(v.seats, 4), public.fill_setting('max_seats')) into v_seats
            from public.vehicles v where v.driver_id = auth.uid();
          v_hotspot := jsonb_build_object('name', v_hot.name, 'max_seats', coalesce(v_seats, 4),
            'default_seats', least(coalesce(v_seats, 4), (select share_max_seats from public.fare_settings)));
        end if;
      end if;
    end if;
  end if;
  return jsonb_build_object(
    'offer', case when v_offer.id is null then null else jsonb_build_object(
      'id', v_offer.id,
      'expires_at', v_offer.expires_at,
      'distance_m', v_offer.distance_m,
      'trip', public.trip_json(v_offer_trip, true)) end,
    'trip', case when v_trip.id is null then null else public.trip_json(v_trip, true) end,
    'fill', case when v_fill.id is null then null else public.fill_driver_json(v_fill) end,
    'hotspot', v_hotspot
  );
end;
$$;

-- As in the dropoff_anywhere migration, plus, for a filling car, its hotspot,
-- slots and time to leave, and, once booked, the driver and car.
create or replace function public.shared_json(p_trip public.trips, p_for_driver boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ride public.shared_rides;
  v_max integer;
  v_fill jsonb;
begin
  if p_trip.shared_ride_id is null then
    return null;
  end if;
  select * into v_ride from public.shared_rides where id = p_trip.shared_ride_id;
  select share_max_seats into v_max from public.fare_settings;
  if v_ride.kind = 'fill' then
    v_max := v_ride.seats;
    v_fill := jsonb_build_object(
      'hotspot', v_ride.pickup_note,
      'seats', v_ride.seats,
      'leave_by', public.fill_leave_by(v_ride),
      'left_at', v_ride.left_at);
    if not p_for_driver then
      v_fill := v_fill || jsonb_build_object(
        'driver', (select jsonb_build_object(
                     'first_name', split_part(coalesce(p.full_name, 'Your driver'), ' ', 1),
                     'vehicle', (select jsonb_build_object('make', v.make, 'model', v.model,
                                                           'colour', v.colour, 'registration', v.registration)
                                 from public.vehicles v where v.driver_id = v_ride.driver_id))
                   from public.profiles p where p.id = v_ride.driver_id));
    end if;
  end if;
  if p_for_driver then
    return jsonb_build_object(
      'ride_id', v_ride.id,
      'kind', v_ride.kind,
      'total_cents', (select coalesce(sum(fare_cents), 0) from public.trips
                       where shared_ride_id = v_ride.id and status not in ('cancelled', 'no_drivers')),
      'riders', (select coalesce(jsonb_agg(jsonb_build_object(
                    'trip_id', t.id, 'first_name', public.first_name_of(t.rider_id), 'status', t.status,
                    'passengers', t.passengers, 'fare_cents', t.fare_cents, 'needs_card', t.needs_card,
                    'paid_by', t.paid_by, 'dropoff', public.point_json(t.dropoff), 'dropoff_note', t.dropoff_note,
                    'pickup_note', t.pickup_note,
                    'to_zone', public.place_name(t.to_zone, t.dropoff_note), 'outside_area', t.to_zone is null,
                    'stop', t.share_stop)
                    order by t.share_stop nulls last, t.requested_at), '[]'::jsonb)
                  from public.trips t
                  where t.shared_ride_id = v_ride.id and t.status not in ('no_drivers')
                    and not (t.status = 'cancelled' and t.accepted_at is null)))
      || case when v_fill is null then '{}'::jsonb else jsonb_build_object('fill', v_fill) end;
  end if;
  return jsonb_build_object(
    'ride_id', v_ride.id,
    'kind', v_ride.kind,
    'code', v_ride.code,
    'status', v_ride.status,
    'dispatch_at', v_ride.dispatch_at,
    'is_lead', v_ride.lead_trip_id = p_trip.id,
    'solo_fare_cents', p_trip.solo_fare_cents,
    'stop', p_trip.share_stop,
    'max_seats', v_max,
    'seats_left', greatest(v_max - public.share_seats_used(v_ride.id), 0),
    'riders', (select coalesce(jsonb_agg(jsonb_build_object(
                  'first_name', public.first_name_of(m.rider_id), 'passengers', m.passengers,
                  'me', m.id = p_trip.id) order by m.requested_at, m.id), '[]'::jsonb)
               from public.share_members(v_ride.id) m),
    -- Everyone dropped off or still to be, for "drop-off 2 of 3".
    'stops', (select count(*) from public.trips
               where shared_ride_id = v_ride.id and status not in ('cancelled', 'no_drivers')))
    || case when v_fill is null then '{}'::jsonb else jsonb_build_object('fill', v_fill) end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Quotes: a filling car at the pickup, and the price to ride alone now.
-- ---------------------------------------------------------------------------

-- As in the hotspots migration, plus "fill" (a car filling at this pickup
-- that this rider can book a slot in) and the extra for riding alone now.
create or replace function public.quote_fare(
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_road_distance_m integer default null,
  p_passengers integer default 1
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v record;
  v_pickup extensions.geography := public.make_point(p_pickup_lat, p_pickup_lng);
  v_dropoff extensions.geography := public.make_point(p_dropoff_lat, p_dropoff_lng);
  v_extra integer;
begin
  select * into v from public.price_trip(v_pickup, v_dropoff, p_road_distance_m, p_passengers);
  v_extra := public.fill_alone_extra(v_pickup, v.fare_cents, auth.uid());
  return jsonb_build_object('from_zone', v.from_name, 'to_zone', v.to_name, 'distance_m', v.distance_m,
                            'distance_source', v.distance_source, 'passengers', v.passengers,
                            'time_band', v.time_band, 'multiplier', v.multiplier,
                            'fare_cents', v.fare_cents + v_extra,
                            'outside_area', v.to_zone is null, 'return_cents', v.return_cents)
         || public.hotspot_json(v.hotspot_name, v.hotspot_off_cents)
         || case when v_extra > 0 then jsonb_build_object('alone_extra_cents', v_extra) else '{}'::jsonb end
         || coalesce((select jsonb_build_object('fill', o)
                      from public.fill_offer(v_pickup, v_dropoff, v.passengers, auth.uid()) o
                      where o is not null), '{}'::jsonb);
end;
$$;

-- As in the hotspots migration, plus "fill", and the solo price includes the
-- extra for riding alone now. Shares are still worked out from the plain solo
-- price.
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
  v_extra integer := 0;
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
  if p_ride_id is null then
    v_extra := public.fill_alone_extra(v_pickup, v.fare_cents, auth.uid());
  end if;
  v_solo := jsonb_build_object('from_zone', v.from_name, 'to_zone', v.to_name, 'distance_m', v.distance_m,
                               'distance_source', v.distance_source, 'passengers', v.passengers,
                               'time_band', v.time_band, 'multiplier', v.multiplier,
                               'fare_cents', v.fare_cents + v_extra,
                               'outside_area', v.to_zone is null, 'return_cents', v.return_cents)
            || public.hotspot_json(v.hotspot_name, v.hotspot_off_cents)
            || case when v_extra > 0 then jsonb_build_object('alone_extra_cents', v_extra) else '{}'::jsonb end;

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
    'fill', case when p_ride_id is null then public.fill_offer(v_pickup, v_dropoff, v.passengers, auth.uid()) end,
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

-- As in the dropoff_anywhere migration, plus the extra for riding alone now
-- when a car is filling at the pickup.
create or replace function public.request_trip(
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
  v_fare integer;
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
  v_fare := v.fare_cents + public.fill_alone_extra(v_pickup, v.fare_cents, auth.uid());
  if p_quoted_fare_cents is not null and p_quoted_fare_cents <> v_fare then
    raise exception 'The fare is now R%. Check it and book again.',
      case when v_fare % 100 = 0 then (v_fare / 100)::text else to_char(v_fare / 100.0, 'FM999990.00') end
      using errcode = 'P0001', hint = 'fare_changed';
  end if;

  insert into public.trips (rider_id, pickup, pickup_note, dropoff, dropoff_note,
                            from_zone, to_zone, fare_cents, distance_m, distance_source, passengers, time_band,
                            needs_card, return_m, return_cents)
  values (auth.uid(), v_pickup, nullif(trim(p_pickup_note), ''), v_dropoff, nullif(trim(p_dropoff_note), ''),
          v.from_zone, v.to_zone, v_fare, v.distance_m, v.distance_source, v.passengers, v.time_band,
          coalesce(p_needs_card, false), v.return_m, nullif(v.return_cents, 0))
  returning * into v_trip;

  perform public.dispatch_trip(v_trip.id);
  select * into v_trip from public.trips where id = v_trip.id;
  return public.trip_json(v_trip, false);
end;
$$;

-- ---------------------------------------------------------------------------
-- The fill-rides job: leaves on time when nobody has an app open.
-- ---------------------------------------------------------------------------

create function public.fill_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  for v_id in select id from public.shared_rides where kind = 'fill' and left_at is null and status <> 'closed' loop
    perform public.fill_check(v_id);
  end loop;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('fill-rides', '15 seconds', 'select public.fill_tick()');
  end if;
exception when others then
  raise warning 'Fill-rides timer not set up (%). See "Filling rides" in the README.', sqlerrm;
end;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard
-- ---------------------------------------------------------------------------

-- The filling settings: fill_enabled, fill_wait_minutes, fill_empty_minutes,
-- fill_alone_pct. Fields left out keep their values.
create function public.admin_save_fill_settings(p jsonb) returns void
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
    raise exception 'Some of the settings aren''t numbers' using errcode = '22023';
  end;
  select coalesce(v.fill_enabled, s.fill_enabled), coalesce(v.fill_wait_minutes, s.fill_wait_minutes),
         coalesce(v.fill_empty_minutes, s.fill_empty_minutes), coalesce(v.fill_alone_pct, s.fill_alone_pct)
    into v.fill_enabled, v.fill_wait_minutes, v.fill_empty_minutes, v.fill_alone_pct
    from public.fare_settings s;
  if v.fill_wait_minutes not between 1 and 60 then
    raise exception 'The wait after the first booking must be 1 to 60 minutes' using errcode = '22023';
  end if;
  if v.fill_empty_minutes not between 5 and 180 then
    raise exception 'How long an empty car fills must be 5 to 180 minutes' using errcode = '22023';
  end if;
  if v.fill_alone_pct not between 0 and 100 then
    raise exception 'The extra for riding alone must be 0%% to 100%%' using errcode = '22023';
  end if;
  update public.fare_settings
     set fill_enabled = v.fill_enabled, fill_wait_minutes = v.fill_wait_minutes,
         fill_empty_minutes = v.fill_empty_minutes, fill_alone_pct = v.fill_alone_pct
   where id;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (auth.uid(), 'fare.fill_set', 'fare_settings', 'default',
          jsonb_build_object('fill_enabled', v.fill_enabled, 'fill_wait_minutes', v.fill_wait_minutes,
                             'fill_empty_minutes', v.fill_empty_minutes, 'fill_alone_pct', v.fill_alone_pct));
end;
$$;

-- Cars filling right now, for the Trips page.
create function public.admin_fill_rides() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see trips' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'ride_id', r.id,
             'hotspot', r.pickup_note,
             'driver', jsonb_build_object('name', p.full_name, 'phone', p.phone),
             'seats', r.seats,
             'seats_used', public.share_seats_used(r.id),
             'riders', (select coalesce(jsonb_agg(jsonb_build_object(
                           'name', rp.full_name, 'passengers', m.passengers, 'fare_cents', m.fare_cents,
                           'to_zone', public.place_name(m.to_zone, m.dropoff_note)) order by m.requested_at), '[]'::jsonb)
                        from public.share_members(r.id) m join public.profiles rp on rp.id = m.rider_id),
             'started_at', r.created_at,
             'leave_by', public.fill_leave_by(r),
             'fill_until', r.fill_until) order by r.created_at)
    from public.shared_rides r
    join public.profiles p on p.id = r.driver_id
    where r.kind = 'fill' and r.left_at is null and r.status <> 'closed'), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- WhatsApp: the same, as the rider
-- ---------------------------------------------------------------------------

create function public.wa_fill_rides_near(p_rider uuid, p_lat double precision, p_lng double precision)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.act_as_rider(p_rider);
  return public.fill_rides_near(p_lat, p_lng);
end;
$$;

-- A slot's price for a WhatsApp rider who picked a car from RIDES.
create function public.wa_fill_offer(
  p_rider uuid, p_ride_id uuid, p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_passengers integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ride public.shared_rides;
begin
  perform public.act_as_rider(p_rider);
  select * into v_ride from public.shared_rides where id = p_ride_id;
  if not found or not public.fill_open(v_ride) then
    raise exception 'That car has already left' using errcode = 'P0001', hint = 'share_gone';
  end if;
  -- The car's own spot as the pickup, so this car is the one found.
  return (select o from public.fill_offer(v_ride.pickup, public.make_point(p_dropoff_lat, p_dropoff_lng),
                                          p_passengers, p_rider) o
          where o ->> 'ride_id' = p_ride_id::text);
end;
$$;

create function public.wa_book_fill_slot(
  p_rider uuid,
  p_ride_id uuid,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_dropoff_note text,
  p_needs_card boolean,
  p_quoted_fare_cents integer,
  p_passengers integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  perform public.act_as_rider(p_rider);
  v := public.book_fill_slot(p_ride_id, p_dropoff_lat, p_dropoff_lng, left(p_dropoff_note, 200), p_needs_card,
                             p_quoted_fare_cents, p_passengers);
  update public.trips set booked_via = 'whatsapp' where id = (v ->> 'id')::uuid;
  return public.trip_json((select t from public.trips t where t.id = (v ->> 'id')::uuid), false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

revoke all on function public.fill_setting(text) from public, anon, authenticated;
revoke all on function public.fill_leave_by(public.shared_rides) from public, anon, authenticated;
revoke all on function public.fill_most(integer) from public, anon, authenticated;
revoke all on function public.fill_open(public.shared_rides) from public, anon, authenticated;
revoke all on function public.fill_leave(uuid) from public, anon, authenticated;
revoke all on function public.fill_check(uuid) from public, anon, authenticated;
revoke all on function public.fill_offer(extensions.geography, extensions.geography, integer, uuid)
  from public, anon, authenticated;
revoke all on function public.fill_alone_extra(extensions.geography, integer, uuid) from public, anon, authenticated;
revoke all on function public.fill_driver_json(public.shared_rides) from public, anon, authenticated;
revoke all on function public.fill_tick() from public, anon, authenticated;
revoke all on function public.start_fill(integer) from public, anon;
revoke all on function public.fill_leave_now() from public, anon;
revoke all on function public.stop_fill() from public, anon;
revoke all on function public.fill_rides_near(double precision, double precision) from public, anon;
revoke all on function public.book_fill_slot(uuid, double precision, double precision, text, boolean, integer, integer)
  from public, anon;
revoke all on function public.admin_save_fill_settings(jsonb) from public, anon;
revoke all on function public.admin_fill_rides() from public, anon;
revoke all on function public.wa_fill_rides_near(uuid, double precision, double precision)
  from public, anon, authenticated;
revoke all on function public.wa_fill_offer(uuid, uuid, double precision, double precision, integer)
  from public, anon, authenticated;
revoke all on function public.wa_book_fill_slot(uuid, uuid, double precision, double precision, text, boolean,
  integer, integer) from public, anon, authenticated;

grant execute on function public.start_fill(integer) to authenticated;
grant execute on function public.fill_leave_now() to authenticated;
grant execute on function public.stop_fill() to authenticated;
grant execute on function public.fill_rides_near(double precision, double precision) to authenticated;
grant execute on function public.book_fill_slot(uuid, double precision, double precision, text, boolean, integer,
  integer) to authenticated;
grant execute on function public.admin_save_fill_settings(jsonb) to authenticated;
grant execute on function public.admin_fill_rides() to authenticated;
grant execute on function public.fill_tick() to service_role;
grant execute on function public.wa_fill_rides_near(uuid, double precision, double precision) to service_role;
grant execute on function public.wa_fill_offer(uuid, uuid, double precision, double precision, integer)
  to service_role;
grant execute on function public.wa_book_fill_slot(uuid, uuid, double precision, double precision, text, boolean,
  integer, integer) to service_role;
