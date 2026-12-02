-- Ride booking, dispatch and live tracking.
--
-- A rider requests a trip at a fixed zone-to-zone fare. Dispatch offers it to
-- one driver at a time, nearest first, and only to drivers who are online,
-- approved and have sent their position recently. An offer lasts
-- OFFER_SECONDS; on a decline or timeout the next nearest driver gets it.
--
-- There is no background worker: dispatch moves forward whenever someone
-- looks at the trip (the rider app polls while searching) or a driver
-- responds. That keeps it inside Vercel's and Supabase's free tiers.
--
-- Live tracking uses Supabase Realtime broadcast on private channels:
--   trip:<trip id>    trip status changes (sent by the database) and the
--                     driver's position (sent by the driver app)
--   driver:<user id>  new offers for that driver (sent by the database)
-- Row-level security on realtime.messages decides who may join which channel.

create extension if not exists postgis with schema extensions;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

-- searching:   looking for a driver
-- accepted:    a driver accepted and is on the way to the pickup
-- arrived:     the driver is waiting at the pickup
-- in_progress: the rider is in the car
-- completed:   dropped off; the driver recorded how the rider paid
-- cancelled:   cancelled by the rider, the driver (rider no-show) or an admin
-- no_drivers:  nobody accepted within SEARCH_MINUTES
create type public.trip_status as enum (
  'searching', 'accepted', 'arrived', 'in_progress', 'completed', 'cancelled', 'no_drivers'
);

create type public.offer_status as enum ('pending', 'accepted', 'declined', 'expired', 'withdrawn');

create type public.payment_method as enum ('cash', 'card');

-- ---------------------------------------------------------------------------
-- Dispatch settings. Kept in one place so the SQL and the apps agree; the
-- same numbers live in packages/shared/src/trips.ts.
-- ---------------------------------------------------------------------------

create function public.dispatch_setting(p_name text) returns integer
language sql immutable as $$
  select case p_name
    when 'offer_seconds' then 20          -- how long a driver has to accept
    when 'search_minutes' then 5          -- give up after this long without a driver
    when 'max_pickup_metres' then 15000   -- furthest a driver may be from the pickup
    when 'location_fresh_seconds' then 180 -- waiting drivers report every 60 s
    when 'trail_seconds' then 30          -- gap between stored trail points
    when 'trail_keep_days' then 90        -- trail points older than this are deleted
  end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.fare_zones (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 2 and 60),
  area extensions.geography(MultiPolygon, 4326) not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index fare_zones_area_idx on public.fare_zones using gist (area);

-- Fixed price per zone pair. Admins set both directions at once; a trip
-- inside one zone uses the (zone, zone) row.
create table public.fare_rules (
  from_zone uuid not null references public.fare_zones (id) on delete cascade,
  to_zone uuid not null references public.fare_zones (id) on delete cascade,
  price_cents integer not null check (price_cents > 0 and price_cents <= 1000000),
  updated_at timestamptz not null default now(),
  primary key (from_zone, to_zone)
);

-- The latest position of each driver. Waiting drivers write it every 60 s;
-- drivers on a trip every 10 to 30 s.
create table public.driver_locations (
  driver_id uuid primary key references public.drivers (user_id) on delete cascade,
  location extensions.geography(Point, 4326) not null,
  heading real,
  accuracy_m real,
  updated_at timestamptz not null default now()
);
create index driver_locations_location_idx on public.driver_locations using gist (location);

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null references public.profiles (id) on delete restrict,
  driver_id uuid references public.drivers (user_id) on delete restrict,
  status public.trip_status not null default 'searching',
  pickup extensions.geography(Point, 4326) not null,
  pickup_note text check (length(pickup_note) <= 200),
  dropoff extensions.geography(Point, 4326) not null,
  dropoff_note text check (length(dropoff_note) <= 200),
  from_zone uuid not null references public.fare_zones (id),
  to_zone uuid not null references public.fare_zones (id),
  -- Fixed when the trip is requested; the rider pays this to the driver.
  fare_cents integer not null check (fare_cents > 0),
  -- The rider has no cash, so only drivers who take card are offered the trip.
  needs_card boolean not null default false,
  paid_by public.payment_method,
  cancelled_by uuid references public.profiles (id),
  cancel_reason text check (length(cancel_reason) <= 200),
  requested_at timestamptz not null default now(),
  -- Restarts when a driver cancels before pickup and the trip is offered again.
  search_started_at timestamptz not null default now(),
  accepted_at timestamptz,
  arrived_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint driver_when_matched check (status in ('searching', 'cancelled', 'no_drivers') or driver_id is not null),
  constraint completed_has_payment check (status <> 'completed' or paid_by is not null)
);

-- One active trip per rider and per driver.
create unique index trips_one_active_per_rider on public.trips (rider_id)
  where status in ('searching', 'accepted', 'arrived', 'in_progress');
create unique index trips_one_active_per_driver on public.trips (driver_id)
  where status in ('accepted', 'arrived', 'in_progress');
create index trips_driver_idx on public.trips (driver_id, requested_at desc);
create index trips_rider_idx on public.trips (rider_id, requested_at desc);
create index trips_searching_idx on public.trips (search_started_at) where status = 'searching';

create table public.trip_offers (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  driver_id uuid not null references public.drivers (user_id) on delete cascade,
  status public.offer_status not null default 'pending',
  distance_m integer not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  -- A driver is offered a trip at most once.
  unique (trip_id, driver_id)
);
-- At most one open offer per trip and per driver.
create unique index trip_offers_one_pending_per_trip on public.trip_offers (trip_id) where status = 'pending';
create unique index trip_offers_one_pending_per_driver on public.trip_offers (driver_id) where status = 'pending';
create index trip_offers_pending_expiry on public.trip_offers (expires_at) where status = 'pending';

-- Where the car went, for safety and disputes. One point every
-- trail_seconds while a driver is on a trip.
create table public.trip_locations (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips (id) on delete cascade,
  location extensions.geography(Point, 4326) not null,
  recorded_at timestamptz not null default now()
);
create index trip_locations_trip_idx on public.trip_locations (trip_id, recorded_at);

create trigger fare_zones_touch before update on public.fare_zones
  for each row execute function public.touch_updated_at();
create trigger fare_rules_touch before update on public.fare_rules
  for each row execute function public.touch_updated_at();
create trigger trips_touch before update on public.trips
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function public.make_point(p_lat double precision, p_lng double precision)
returns extensions.geography
language plpgsql immutable set search_path = '' as $$
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Invalid location' using errcode = '22023';
  end if;
  return extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;
end;
$$;

create function public.point_json(p extensions.geography) returns jsonb
language sql immutable set search_path = '' as $$
  select case when p is null then null else jsonb_build_object(
    'lat', extensions.st_y(p::extensions.geometry),
    'lng', extensions.st_x(p::extensions.geometry)
  ) end;
$$;

-- Sends a Realtime broadcast from the database. Never lets a Realtime
-- problem undo the change that caused it.
create function public.send_broadcast(p_topic text, p_event text, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(p_payload, p_event, p_topic, true);
exception when others then
  raise warning 'realtime.send failed for %: %', p_topic, sqlerrm;
end;
$$;

-- The zone each point falls in and the fare between them.
create function public.fare_between(p_pickup extensions.geography, p_dropoff extensions.geography)
returns table (from_zone uuid, from_name text, to_zone uuid, to_name text, fare_cents integer)
language sql stable security definer set search_path = '' as $$
  with f as (
    select z.id, z.name from public.fare_zones z
    where z.active and extensions.st_covers(z.area, p_pickup)
    order by extensions.st_area(z.area) limit 1
  ), t as (
    select z.id, z.name from public.fare_zones z
    where z.active and extensions.st_covers(z.area, p_dropoff)
    order by extensions.st_area(z.area) limit 1
  )
  select f.id, f.name, t.id, t.name,
         (select r.price_cents from public.fare_rules r where r.from_zone = f.id and r.to_zone = t.id)
  from (select 1) one left join f on true left join t on true;
$$;

-- Explains why a trip can't be booked, in words the rider understands.
create function public.check_fare(
  p_from_zone uuid, p_to_zone uuid, p_from_name text, p_to_name text, p_fare_cents integer
) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_from_zone is null then
    raise exception 'We don''t pick up there yet' using errcode = 'P0001', hint = 'outside_area_pickup';
  end if;
  if p_to_zone is null then
    raise exception 'We don''t drop off there yet' using errcode = 'P0001', hint = 'outside_area_dropoff';
  end if;
  if p_fare_cents is null then
    raise exception 'We don''t go from % to % yet', p_from_name, p_to_name
      using errcode = 'P0001', hint = 'no_fare';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- What each side sees of a trip. Riders see the driver's first name and car,
-- drivers see the rider's first name; neither sees the other's number.
-- ---------------------------------------------------------------------------

create function public.trip_json(p_trip public.trips, p_for_driver boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p_trip.id,
    'status', p_trip.status,
    'fare_cents', p_trip.fare_cents,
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
-- Dispatch
-- ---------------------------------------------------------------------------

-- Closes offers whose time ran out. Cheap: uses the partial index.
create function public.expire_offers() returns void
language sql security definer set search_path = '' as $$
  update public.trip_offers set status = 'expired', responded_at = expires_at
   where status = 'pending' and expires_at <= now();
$$;

-- Moves a searching trip forward: closes a timed-out offer and offers the trip
-- to the next nearest eligible driver, or gives up after search_minutes.
create function public.dispatch_trip(p_trip_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.trips;
  v_driver uuid;
  v_distance double precision;
  v_offer public.trip_offers;
begin
  select * into v_trip from public.trips where id = p_trip_id for update;
  if not found or v_trip.status <> 'searching' then
    return;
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
       and (not v_trip.needs_card or d.accepts_card)
       and l.updated_at > now() - make_interval(secs => public.dispatch_setting('location_fresh_seconds'))
       and extensions.st_dwithin(l.location, v_trip.pickup, public.dispatch_setting('max_pickup_metres'))
       and not exists (select 1 from public.trips t where t.driver_id = d.user_id
                        and t.status in ('accepted', 'arrived', 'in_progress'))
       and not exists (select 1 from public.trip_offers o where o.driver_id = d.user_id and o.status = 'pending')
       and not exists (select 1 from public.trip_offers o where o.driver_id = d.user_id and o.trip_id = p_trip_id)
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
  -- Nobody free right now. The trip stays searching; the rider app's next
  -- check tries again, until search_minutes runs out.
end;
$$;

-- Tells both sides when a trip changes state.
create function public.on_trip_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    perform public.send_broadcast('trip:' || new.id, 'status', jsonb_build_object('trip_id', new.id, 'status', new.status));
    -- An offer still open on a trip that's no longer searching is withdrawn.
    if new.status <> 'searching' then
      update public.trip_offers set status = 'withdrawn', responded_at = now()
       where trip_id = new.id and status = 'pending';
    end if;
  end if;
  return null;
end;
$$;

create trigger trips_status_notify after insert or update of status on public.trips
  for each row execute function public.on_trip_status();

create function public.on_offer_closed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'pending' and new.status in ('expired', 'withdrawn') then
    perform public.send_broadcast('driver:' || new.driver_id, 'offer_closed',
                          jsonb_build_object('offer_id', new.id, 'status', new.status));
  end if;
  return null;
end;
$$;

create trigger trip_offers_closed after update of status on public.trip_offers
  for each row execute function public.on_offer_closed();

-- ---------------------------------------------------------------------------
-- Rider actions
-- ---------------------------------------------------------------------------

create function public.quote_fare(
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v record;
begin
  select * into v from public.fare_between(public.make_point(p_pickup_lat, p_pickup_lng),
                                          public.make_point(p_dropoff_lat, p_dropoff_lng));
  perform public.check_fare(v.from_zone, v.to_zone, v.from_name, v.to_name, v.fare_cents);
  return jsonb_build_object('from_zone', v.from_name, 'to_zone', v.to_name, 'fare_cents', v.fare_cents);
end;
$$;

create function public.request_trip(
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_pickup_note text default null,
  p_dropoff_note text default null,
  p_needs_card boolean default false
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

  select * into v from public.fare_between(v_pickup, v_dropoff);
  perform public.check_fare(v.from_zone, v.to_zone, v.from_name, v.to_name, v.fare_cents);

  insert into public.trips (rider_id, pickup, pickup_note, dropoff, dropoff_note,
                            from_zone, to_zone, fare_cents, needs_card)
  values (auth.uid(), v_pickup, nullif(trim(p_pickup_note), ''), v_dropoff, nullif(trim(p_dropoff_note), ''),
          v.from_zone, v.to_zone, v.fare_cents, coalesce(p_needs_card, false))
  returning * into v_trip;

  perform public.dispatch_trip(v_trip.id);
  select * into v_trip from public.trips where id = v_trip.id;
  return public.trip_json(v_trip, false);
end;
$$;

-- The rider app calls this every few seconds while searching (it's what moves
-- dispatch along) and as a fallback when Realtime is down.
create function public.get_trip(p_trip_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.trips;
begin
  select * into v_trip from public.trips where id = p_trip_id;
  if not found or (v_trip.rider_id is distinct from auth.uid()
                   and v_trip.driver_id is distinct from auth.uid()
                   and not public.is_admin()) then
    raise exception 'Trip not found' using errcode = 'P0002';
  end if;
  if v_trip.status = 'searching' then
    perform public.dispatch_trip(p_trip_id);
    select * into v_trip from public.trips where id = p_trip_id;
  end if;
  return public.trip_json(v_trip, v_trip.driver_id = auth.uid() and v_trip.rider_id <> auth.uid());
end;
$$;

-- The rider's active trip, or their most recent one from the last hour so
-- the app can show the fare to pay after a restart.
create function public.my_current_trip() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select id into v_id from public.trips
   where rider_id = auth.uid()
     and (status in ('searching', 'accepted', 'arrived', 'in_progress')
          or coalesce(completed_at, cancelled_at) > now() - interval '1 hour')
   order by requested_at desc limit 1;
  if v_id is null then
    return null;
  end if;
  return public.get_trip(v_id);
end;
$$;

-- Riders may cancel until they are in the car. A driver who cancels before
-- reaching the pickup hands the trip back to dispatch; once they have
-- arrived, a driver cancel means the rider didn't show.
create function public.cancel_trip(p_trip_id uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.trips;
begin
  select * into v_trip from public.trips where id = p_trip_id for update;
  if not found or (v_trip.rider_id is distinct from auth.uid() and v_trip.driver_id is distinct from auth.uid()) then
    raise exception 'Trip not found' using errcode = 'P0002';
  end if;

  if v_trip.rider_id = auth.uid() then
    if v_trip.status not in ('searching', 'accepted', 'arrived') then
      raise exception 'This trip can no longer be cancelled' using errcode = 'P0001';
    end if;
    update public.trips
       set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
           cancel_reason = nullif(trim(p_reason), '')
     where id = p_trip_id returning * into v_trip;
    return public.trip_json(v_trip, false);
  end if;

  -- The driver
  if v_trip.status = 'accepted' then
    update public.trips
       set status = 'searching', driver_id = null, accepted_at = null, search_started_at = now()
     where id = p_trip_id returning * into v_trip;
    insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
    values (auth.uid(), 'trip.driver_withdrew', 'trip', p_trip_id::text,
            jsonb_build_object('reason', nullif(trim(p_reason), '')));
    perform public.dispatch_trip(p_trip_id);
  elsif v_trip.status = 'arrived' then
    update public.trips
       set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
           cancel_reason = coalesce(nullif(trim(p_reason), ''), 'Rider did not arrive')
     where id = p_trip_id returning * into v_trip;
  else
    raise exception 'This trip can no longer be cancelled' using errcode = 'P0001';
  end if;
  select * into v_trip from public.trips where id = p_trip_id;
  return public.trip_json(v_trip, true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Driver actions
-- ---------------------------------------------------------------------------

-- What the driver app needs: an open offer, if any, and the active trip.
create function public.driver_current() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_offer public.trip_offers;
  v_trip public.trips;
  v_offer_trip public.trips;
begin
  perform public.expire_offers();
  select * into v_offer from public.trip_offers
   where driver_id = auth.uid() and status = 'pending' limit 1;
  select * into v_trip from public.trips
   where driver_id = auth.uid() and status in ('accepted', 'arrived', 'in_progress') limit 1;
  if v_offer.id is not null then
    select * into v_offer_trip from public.trips where id = v_offer.trip_id;
  end if;
  return jsonb_build_object(
    'offer', case when v_offer.id is null then null else jsonb_build_object(
      'id', v_offer.id,
      'expires_at', v_offer.expires_at,
      'distance_m', v_offer.distance_m,
      'trip', public.trip_json(v_offer_trip, true)) end,
    'trip', case when v_trip.id is null then null else public.trip_json(v_trip, true) end
  );
end;
$$;

-- Called every 60 s while waiting and every 10 to 30 s on a trip. Returns
-- driver_current() so the app also learns about offers it missed on Realtime.
create function public.update_driver_location(
  p_lat double precision, p_lng double precision,
  p_heading real default null, p_accuracy_m real default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_point extensions.geography := public.make_point(p_lat, p_lng);
  v_trip_id uuid;
begin
  if not exists (select 1 from public.drivers where user_id = auth.uid() and is_online) then
    raise exception 'Go online to share your location' using errcode = 'P0001', hint = 'offline';
  end if;

  insert into public.driver_locations (driver_id, location, heading, accuracy_m, updated_at)
  values (auth.uid(), v_point, p_heading, p_accuracy_m, now())
  on conflict (driver_id) do update
    set location = excluded.location, heading = excluded.heading,
        accuracy_m = excluded.accuracy_m, updated_at = excluded.updated_at;

  select id into v_trip_id from public.trips
   where driver_id = auth.uid() and status in ('accepted', 'arrived', 'in_progress');
  if v_trip_id is not null and not exists (
    select 1 from public.trip_locations
     where trip_id = v_trip_id
       and recorded_at > now() - make_interval(secs => public.dispatch_setting('trail_seconds') - 2)
  ) then
    insert into public.trip_locations (trip_id, location) values (v_trip_id, v_point);
  end if;

  return public.driver_current();
end;
$$;

create function public.respond_to_offer(p_offer_id uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_offer public.trip_offers;
  v_trip public.trips;
begin
  select * into v_offer from public.trip_offers where id = p_offer_id and driver_id = auth.uid();
  if not found then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  -- Lock the trip first, then the offer, the same order dispatch uses.
  select * into v_trip from public.trips where id = v_offer.trip_id for update;
  select * into v_offer from public.trip_offers where id = p_offer_id for update;

  if v_offer.status <> 'pending' or v_offer.expires_at <= now() then
    -- Not an error: the app just shows that the request has gone. Raising
    -- would also undo the dispatch below.
    perform public.dispatch_trip(v_offer.trip_id);
    return public.driver_current() || jsonb_build_object('offer_gone', true);
  end if;

  if not p_accept then
    update public.trip_offers set status = 'declined', responded_at = now() where id = p_offer_id;
    perform public.dispatch_trip(v_offer.trip_id);
    return public.driver_current();
  end if;

  if not exists (select 1 from public.drivers where user_id = auth.uid() and is_online
                  and compliance_status = 'approved') then
    raise exception 'Go online to accept trips' using errcode = 'P0001', hint = 'offline';
  end if;

  update public.trip_offers set status = 'accepted', responded_at = now() where id = p_offer_id;
  update public.trips
     set status = 'accepted', driver_id = auth.uid(), accepted_at = now()
   where id = v_offer.trip_id;
  return public.driver_current();
end;
$$;

create function public.advance_trip(p_trip_id uuid, p_to public.trip_status, p_paid_by public.payment_method default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.trips;
begin
  select * into v_trip from public.trips where id = p_trip_id and driver_id = auth.uid() for update;
  if not found then
    raise exception 'Trip not found' using errcode = 'P0002';
  end if;

  if p_to = 'arrived' and v_trip.status = 'accepted' then
    update public.trips set status = 'arrived', arrived_at = now() where id = p_trip_id;
  elsif p_to = 'in_progress' and v_trip.status = 'arrived' then
    update public.trips set status = 'in_progress', started_at = now() where id = p_trip_id;
  elsif p_to = 'completed' and v_trip.status = 'in_progress' then
    if p_paid_by is null then
      raise exception 'Record how the rider paid' using errcode = '22023';
    end if;
    update public.trips set status = 'completed', completed_at = now(), paid_by = p_paid_by where id = p_trip_id;
  elsif v_trip.status = p_to then
    null; -- a retry after a dropped connection
  else
    raise exception 'Can''t go from % to %', v_trip.status, p_to using errcode = 'P0001';
  end if;

  select * into v_trip from public.trips where id = p_trip_id;
  return public.trip_json(v_trip, true);
end;
$$;

-- Going offline with a trip open would strand the rider.
create or replace function public.set_driver_online(p_online boolean)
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
  if not p_online and exists (select 1 from public.trips where driver_id = auth.uid()
                               and status in ('accepted', 'arrived', 'in_progress')) then
    raise exception 'Finish or cancel your trip before going offline' using errcode = 'P0001', hint = 'active_trip';
  end if;

  if not p_online then
    update public.trip_offers set status = 'withdrawn', responded_at = now()
     where driver_id = auth.uid() and status = 'pending';
  end if;

  update public.drivers
     set is_online = p_online,
         went_online_at = case when p_online then now() else went_online_at end
   where user_id = auth.uid()
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin
-- ---------------------------------------------------------------------------

-- Creates or replaces a zone from GeoJSON (a Polygon or MultiPolygon, as drawn
-- on geojson.io).
create function public.admin_save_zone(p_id uuid, p_name text, p_geojson jsonb, p_active boolean default true)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_geom extensions.geometry;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can change fare zones' using errcode = '42501';
  end if;
  -- Accept a FeatureCollection or Feature from geojson.io as well as a bare geometry.
  if p_geojson ->> 'type' = 'FeatureCollection' then
    p_geojson := p_geojson -> 'features' -> 0 -> 'geometry';
  elsif p_geojson ->> 'type' = 'Feature' then
    p_geojson := p_geojson -> 'geometry';
  end if;
  begin
    v_geom := extensions.st_setsrid(extensions.st_geomfromgeojson(p_geojson::text), 4326);
  exception when others then
    raise exception 'That isn''t valid GeoJSON' using errcode = '22023';
  end;
  if extensions.geometrytype(v_geom) not in ('POLYGON', 'MULTIPOLYGON') or not extensions.st_isvalid(v_geom) then
    raise exception 'Draw the zone as a single closed shape' using errcode = '22023';
  end if;
  v_geom := extensions.st_multi(v_geom);

  if p_id is null then
    insert into public.fare_zones (name, area, active)
    values (trim(p_name), v_geom::extensions.geography, coalesce(p_active, true)) returning id into v_id;
  else
    update public.fare_zones set name = trim(p_name), area = v_geom::extensions.geography,
                                 active = coalesce(p_active, true)
     where id = p_id returning id into v_id;
  end if;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (auth.uid(), 'fare_zone.saved', 'fare_zone', v_id::text, jsonb_build_object('name', trim(p_name)));
  return v_id;
end;
$$;

-- Sets the fare both ways between two zones. A null price removes it.
create function public.admin_set_fare(p_zone_a uuid, p_zone_b uuid, p_price_cents integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change fares' using errcode = '42501';
  end if;
  if p_price_cents is null then
    delete from public.fare_rules
     where (from_zone, to_zone) in ((p_zone_a, p_zone_b), (p_zone_b, p_zone_a));
  else
    insert into public.fare_rules (from_zone, to_zone, price_cents)
    select distinct f, t, p_price_cents from (values (p_zone_a, p_zone_b), (p_zone_b, p_zone_a)) v(f, t)
    on conflict (from_zone, to_zone) do update set price_cents = excluded.price_cents;
  end if;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (auth.uid(), 'fare.set', 'fare_rule', p_zone_a || ':' || p_zone_b,
          jsonb_build_object('price_cents', p_price_cents));
end;
$$;

create function public.admin_zones() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see fare zones' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', z.id, 'name', z.name, 'active', z.active,
      'area_km2', round((extensions.st_area(z.area) / 1e6)::numeric, 1),
      'geojson', extensions.st_asgeojson(z.area, 5)::jsonb) order by z.name)
    from public.fare_zones z), '[]'::jsonb);
end;
$$;

-- For the live trips page.
create function public.admin_trips(p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see trips' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(s.r order by (s.r ->> 'requested_at') desc)
    from (
      select jsonb_build_object(
        'id', t.id, 'status', t.status, 'fare_cents', t.fare_cents, 'paid_by', t.paid_by,
        'needs_card', t.needs_card,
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

-- Daily job: closes trips nobody is looking at and trims old trails.
create function public.close_stale_trips() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_searching integer;
  v_trail integer;
begin
  perform public.expire_offers();
  update public.trips set status = 'no_drivers', cancelled_at = now()
   where status = 'searching'
     and search_started_at < now() - make_interval(mins => public.dispatch_setting('search_minutes'));
  get diagnostics v_searching = row_count;
  delete from public.trip_locations
   where recorded_at < now() - make_interval(days => public.dispatch_setting('trail_keep_days'));
  get diagnostics v_trail = row_count;
  return jsonb_build_object('trips_closed', v_searching, 'trail_points_deleted', v_trail);
end;
$$;

-- ---------------------------------------------------------------------------
-- Realtime channel rules
-- ---------------------------------------------------------------------------

-- May the signed-in user join this channel?
create function public.can_join_channel(p_topic text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_trip_id uuid;
begin
  if auth.uid() is null or p_topic is null then
    return false;
  end if;
  if p_topic = 'driver:' || auth.uid() then
    return true;
  end if;
  if p_topic ~ '^trip:[0-9a-f-]{36}$' then
    v_trip_id := substr(p_topic, 6)::uuid;
    return exists (
      select 1 from public.trips t
       where t.id = v_trip_id
         and (t.rider_id = auth.uid() or t.driver_id = auth.uid())
         and t.status in ('searching', 'accepted', 'arrived', 'in_progress')
    );
  end if;
  return false;
end;
$$;

-- Only the driver of an active trip may broadcast on that trip's channel.
create function public.can_send_on_channel(p_topic text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return auth.uid() is not null
     and p_topic ~ '^trip:[0-9a-f-]{36}$'
     and exists (
       select 1 from public.trips t
        where t.id = substr(p_topic, 6)::uuid
          and t.driver_id = auth.uid()
          and t.status in ('accepted', 'arrived', 'in_progress')
     );
end;
$$;

create policy trip_and_driver_channels_read on realtime.messages for select to authenticated
  using (extension = 'broadcast' and public.can_join_channel(realtime.topic()));

create policy trip_channel_driver_send on realtime.messages for insert to authenticated
  with check (extension = 'broadcast' and public.can_send_on_channel(realtime.topic()));

-- ---------------------------------------------------------------------------
-- Access rules
-- ---------------------------------------------------------------------------

alter table public.fare_zones enable row level security;
alter table public.fare_rules enable row level security;
alter table public.driver_locations enable row level security;
alter table public.trips enable row level security;
alter table public.trip_offers enable row level security;
alter table public.trip_locations enable row level security;

revoke all on public.fare_zones, public.fare_rules, public.driver_locations, public.trips,
  public.trip_offers, public.trip_locations
  from anon, authenticated;

-- Zone names and fares are public information.
grant select (id, name, active) on public.fare_zones to authenticated;
create policy fare_zones_read on public.fare_zones for select to authenticated using (true);
grant select on public.fare_rules to authenticated;
create policy fare_rules_read on public.fare_rules for select to authenticated using (true);

-- Trips and offers are read-only to the apps; every change goes through the
-- functions above.
grant select on public.trips to authenticated;
create policy trips_select on public.trips for select to authenticated
  using (rider_id = auth.uid() or driver_id = auth.uid() or public.is_admin());

grant select on public.trip_offers to authenticated;
create policy trip_offers_select on public.trip_offers for select to authenticated
  using (driver_id = auth.uid() or public.is_admin());

-- Positions are only readable by admins directly; riders get their driver's
-- through get_trip.
grant select on public.driver_locations to authenticated;
create policy driver_locations_select on public.driver_locations for select to authenticated
  using (driver_id = auth.uid() or public.is_admin());

grant select on public.trip_locations to authenticated;
create policy trip_locations_select on public.trip_locations for select to authenticated
  using (public.is_admin());

-- New functions are executable by everyone by default; start again from none.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.become_driver() to authenticated;
grant execute on function public.set_driver_online(boolean) to authenticated;
grant execute on function public.review_document(uuid, boolean, date, text) to authenticated;
grant execute on function public.quote_fare(double precision, double precision, double precision, double precision)
  to authenticated;
grant execute on function public.request_trip(double precision, double precision, double precision,
  double precision, text, text, boolean) to authenticated;
grant execute on function public.get_trip(uuid) to authenticated;
grant execute on function public.my_current_trip() to authenticated;
grant execute on function public.cancel_trip(uuid, text) to authenticated;
grant execute on function public.driver_current() to authenticated;
grant execute on function public.update_driver_location(double precision, double precision, real, real)
  to authenticated;
grant execute on function public.respond_to_offer(uuid, boolean) to authenticated;
grant execute on function public.advance_trip(uuid, public.trip_status, public.payment_method) to authenticated;
grant execute on function public.admin_save_zone(uuid, text, jsonb, boolean) to authenticated;
grant execute on function public.admin_set_fare(uuid, uuid, integer) to authenticated;
grant execute on function public.admin_zones() to authenticated;
grant execute on function public.admin_trips(integer) to authenticated;
-- Used inside the Realtime policies, which run as the connecting user.
grant execute on function public.can_join_channel(text) to authenticated;
grant execute on function public.can_send_on_channel(text) to authenticated;
grant execute on function public.close_stale_trips() to service_role;
grant execute on function public.refresh_all_driver_compliance() to service_role;
grant execute on function public.compute_driver_compliance(uuid, date) to service_role;
grant execute on function public.refresh_driver_compliance(uuid) to service_role;
