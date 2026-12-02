-- Shared rides: several riders picked up at the same place ride together,
-- each is dropped at their own stop, and each pays less than riding alone.
--
-- Two ways in:
--   group  A rider starts a ride and gets a 4-digit code. Friends join with
--          the code (in the app, or "JOIN 1234" on WhatsApp), each with their
--          own drop-off. Strangers are never matched into a group ride. It
--          waits up to 10 minutes for friends, or until the starter taps
--          "Find a driver now".
--   open   A rider ticks "Share with others going my way". Before they book
--          they see who they'd ride with (first names) and their share. If
--          nobody is going their way yet, a new open ride waits
--          share_wait_seconds for others to join and then goes as a normal
--          solo ride at the solo price if nobody did.
--
-- Each rider keeps their own trip row: their own fare, drop-off, status,
-- tracking link and WhatsApp updates. The trips of one shared ride point at
-- a shared_rides row. Dispatch offers only the first rider's trip (the lead);
-- when a driver accepts, every rider's trip moves with it. Arrive and start
-- move everyone together; each drop-off is completed, and paid, on its own.
--
-- The split (mirrored in packages/shared/src/pricing.ts):
--   route   the shortest order to visit every drop-off from the pickup. The
--           first leg is that rider's own charged distance; legs between
--           drop-offs are the straight line × road_factor.
--   total   (base + rate × route km) × the ride's multiplier, at least the
--           minimum, plus share_stop_cents for every stop after the first.
--           Each booking's extra passengers are added on top.
--   share   the total split in proportion to what each rider would pay
--           alone, so everyone saves the same percentage; nobody pays less
--           than share_min_cents; to the nearest rand.
-- A rider can join only if every rider's share stays at or below
-- share_cap_pct of what they'd pay alone, and nobody already in the ride
-- pays more than they agreed to. When someone leaves before pickup, the
-- others keep the lower of their old and new share: a price never goes up.

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------

alter table public.fare_settings
  add column share_enabled boolean not null default true,
  add column share_stop_cents integer not null default 1000 check (share_stop_cents between 0 and 100000),
  add column share_min_cents integer not null default 2000 check (share_min_cents between 0 and 1000000),
  add column share_cap_pct smallint not null default 80 check (share_cap_pct between 10 and 100),
  add column share_max_seats smallint not null default 4 check (share_max_seats between 2 and 7),
  add column share_wait_seconds integer not null default 120 check (share_wait_seconds between 0 and 900);

-- Fixed rules, mirrored in packages/shared/src/trips.ts.
create function public.share_setting(p_name text) returns integer
language sql immutable as $$
  select case p_name
    when 'pickup_metres' then 250   -- "the same pickup" for strangers
    when 'group_minutes' then 10    -- longest a group ride waits for friends
  end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- gathering:   waiting for riders to join; no driver asked yet
-- dispatching: looking for a driver; riders may still join
-- matched:     a driver accepted; nobody else can join
-- closed:      every rider's trip has ended
create table public.shared_rides (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('group', 'open')),
  code text not null check (code ~ '^[0-9]{4}$'),
  status text not null default 'gathering' check (status in ('gathering', 'dispatching', 'matched', 'closed')),
  pickup extensions.geography(Point, 4326) not null,
  pickup_note text check (length(pickup_note) <= 200),
  from_zone uuid not null references public.fare_zones (id),
  -- The trip dispatch offers to drivers.
  lead_trip_id uuid,
  -- When gathering ends and dispatch starts.
  dispatch_at timestamptz not null,
  -- The night or peak band when the ride was started; applies to the shared total.
  time_band text check (time_band in ('night', 'peak')),
  multiplier numeric(3, 2) not null default 1,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- A code belongs to one ride at a time.
create unique index shared_rides_live_code on public.shared_rides (code) where status <> 'closed';
create index shared_rides_open_pickup on public.shared_rides using gist (pickup)
  where kind = 'open' and status in ('gathering', 'dispatching');
create trigger shared_rides_touch before update on public.shared_rides
  for each row execute function public.touch_updated_at();

alter table public.trips
  add column shared_ride_id uuid references public.shared_rides (id) on delete restrict,
  -- What the rider would have paid alone, for "you save".
  add column solo_fare_cents integer check (solo_fare_cents > 0),
  -- Their place in the drop-off order, from 1.
  add column share_stop smallint check (share_stop between 1 and 7);
create index trips_shared_ride_idx on public.trips (shared_ride_id) where shared_ride_id is not null;

alter table public.shared_rides
  add constraint shared_rides_lead_fk foreign key (lead_trip_id) references public.trips (id) on delete set null;

-- A driver now has several active trips on a shared ride, but still only one
-- ride. A unique index can't say that, so solo trips keep theirs and a
-- trigger checks the rest. (A driver also only ever has one open offer.)
drop index public.trips_one_active_per_driver;
create unique index trips_one_active_solo_per_driver on public.trips (driver_id)
  where status in ('accepted', 'arrived', 'in_progress') and shared_ride_id is null;

create function public.check_driver_one_ride() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.trips t
              where t.driver_id = new.driver_id and t.id <> new.id
                and t.status in ('accepted', 'arrived', 'in_progress')
                and (new.shared_ride_id is null or t.shared_ride_id is distinct from new.shared_ride_id)) then
    raise exception 'This driver is already on a trip' using errcode = '23505';
  end if;
  return new;
end;
$$;
create trigger trips_driver_one_ride before insert or update of driver_id, status on public.trips
  for each row when (new.driver_id is not null and new.status in ('accepted', 'arrived', 'in_progress'))
  execute function public.check_driver_one_ride();

-- ---------------------------------------------------------------------------
-- The split
-- ---------------------------------------------------------------------------

-- The best drop-off order and each rider's share, for riders given as
-- parallel arrays (index i is one booking). Up to 7 bookings: at most 5 040
-- orders, and in practice 4 riders means 24.
create function public.share_plan(
  p_dropoffs extensions.geography[],
  p_distances integer[],
  p_passengers integer[],
  p_solo integer[],
  p_base integer, p_per_km integer, p_min integer, p_multiplier numeric,
  p_stop integer, p_share_min integer, p_extra_passenger integer
) returns table (idx integer, stop integer, share_cents integer, route_m integer, total_cents integer)
language plpgsql immutable set search_path = '' as $$
declare
  n integer := coalesce(array_length(p_dropoffs, 1), 0);
  legs double precision[];
  a integer[];
  c integer[];
  best integer[];
  best_cost double precision;
  cost double precision;
  i integer;
  j integer;
  k integer;
  tmp integer;
  v_total numeric;
  remaining numeric;
  sum_d numeric;
  fixed boolean[];
  under boolean[];
  share numeric[];
  changed boolean;
begin
  if n = 0 then
    return;
  end if;
  if n = 1 then
    return query select 1, 1,
      public.fare_for_distance(p_distances[1], p_base, p_per_km, p_min, p_multiplier, p_extra_passenger,
                               p_passengers[1]),
      p_distances[1],
      public.fare_for_distance(p_distances[1], p_base, p_per_km, p_min, p_multiplier, p_extra_passenger,
                               p_passengers[1]);
    return;
  end if;

  -- legs[(i-1)*n + j]: drop-off i to drop-off j, on roads.
  legs := array_fill(0::double precision, array[n * n]);
  for i in 1..n loop
    for j in 1..n loop
      if i <> j then
        legs[(i - 1) * n + j] := extensions.st_distance(p_dropoffs[i], p_dropoffs[j]) * public.road_factor();
      end if;
    end loop;
  end loop;

  -- Every order (Heap's algorithm), keeping the shortest.
  a := array(select generate_series(1, n));
  c := array_fill(0, array[n]);
  best := a;
  best_cost := p_distances[a[1]];
  for k in 2..n loop
    best_cost := best_cost + legs[(a[k - 1] - 1) * n + a[k]];
  end loop;
  i := 1; -- 0-based position, as in the textbook version
  while i < n loop
    if c[i + 1] < i then
      if i % 2 = 0 then
        tmp := a[1]; a[1] := a[i + 1]; a[i + 1] := tmp;
      else
        tmp := a[c[i + 1] + 1]; a[c[i + 1] + 1] := a[i + 1]; a[i + 1] := tmp;
      end if;
      cost := p_distances[a[1]];
      for k in 2..n loop
        cost := cost + legs[(a[k - 1] - 1) * n + a[k]];
      end loop;
      if cost < best_cost - 0.5 then
        best_cost := cost;
        best := a;
      end if;
      c[i + 1] := c[i + 1] + 1;
      i := 1;
    else
      c[i + 1] := 0;
      i := i + 1;
    end if;
  end loop;

  v_total := greatest(p_min, (p_base + p_per_km * best_cost / 1000.0) * p_multiplier) + p_stop * (n - 1);
  for i in 1..n loop
    v_total := v_total + p_extra_passenger * (p_passengers[i] - 1);
  end loop;

  -- Split in proportion to each solo price; anyone under the minimum share
  -- pays the minimum and the rest is split again among the others.
  fixed := array_fill(false, array[n]);
  share := array_fill(0::numeric, array[n]);
  remaining := v_total;
  loop
    changed := false;
    sum_d := 0;
    for i in 1..n loop
      if not fixed[i] then
        sum_d := sum_d + greatest(p_solo[i], 1);
      end if;
    end loop;
    exit when sum_d = 0;
    -- Everyone under the minimum on this pass, judged on the same split.
    under := array_fill(false, array[n]);
    for i in 1..n loop
      if not fixed[i] and remaining * greatest(p_solo[i], 1) / sum_d < p_share_min then
        under[i] := true;
        changed := true;
      end if;
    end loop;
    exit when not changed;
    for i in 1..n loop
      if under[i] then
        fixed[i] := true;
        share[i] := p_share_min;
        remaining := remaining - p_share_min;
      end if;
    end loop;
  end loop;
  for i in 1..n loop
    if not fixed[i] then
      share[i] := greatest(remaining, 0) * greatest(p_solo[i], 1) / sum_d;
    end if;
  end loop;

  return query
    select s.i, s.stop, (round(share[s.i] / 100.0) * 100)::integer, round(best_cost)::integer,
           (select sum(round(share[x] / 100.0) * 100)::integer from generate_series(1, n) x)
    from (select best[o] as i, o as stop from generate_series(1, n) o) s
    order by s.stop;
end;
$$;

-- The riders still to be picked up or in the car, oldest booking first.
create function public.share_members(p_ride_id uuid) returns setof public.trips
language sql stable security definer set search_path = '' as $$
  select * from public.trips
   where shared_ride_id = p_ride_id and status in ('searching', 'accepted', 'arrived', 'in_progress')
   order by requested_at, id;
$$;

-- The plan for a ride's riders, optionally with one more who wants to join
-- (trip_id null in the result). ok is false when anyone would pay more than
-- they agreed to or more than the cap.
create function public.share_ride_plan(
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
  n integer;
begin
  select * into s from public.fare_settings;
  select * into z from public.fare_zones where id = p_ride.from_zone;
  select coalesce(array_agg(m.id order by m.requested_at, m.id), '{}'),
         coalesce(array_agg(m.dropoff order by m.requested_at, m.id), '{}'),
         coalesce(array_agg(m.distance_m order by m.requested_at, m.id), '{}'),
         coalesce(array_agg(m.passengers::integer order by m.requested_at, m.id), '{}'),
         coalesce(array_agg(m.fare_cents order by m.requested_at, m.id), '{}'),
         coalesce(array_agg(coalesce(m.solo_fare_cents, m.fare_cents) order by m.requested_at, m.id), '{}')
    into ids, drops, dists, pax, cur, solo
    from public.share_members(p_ride.id) m
   where m.status <> 'in_progress';
  if p_new_dropoff is not null then
    ids := ids || null::uuid;
    drops := drops || p_new_dropoff;
    dists := dists || p_new_distance_m;
    pax := pax || p_new_passengers;
    cur := cur || null::integer;
    solo := solo || p_new_solo_cents;
  end if;
  n := coalesce(array_length(ids, 1), 0);
  if n = 0 then
    return;
  end if;
  return query
    select ids[p.idx], p.stop, p.share_cents, cur[p.idx], solo[p.idx], p.route_m, p.total_cents,
           (n = 1 or p.share_cents * 100 <= solo[p.idx] * s.share_cap_pct)
           and (cur[p.idx] is null or p.share_cents <= cur[p.idx])
    from public.share_plan(drops, dists, pax, solo,
                           coalesce(z.base_fare_cents, s.base_fare_cents),
                           coalesce(z.per_km_cents, s.per_km_cents),
                           coalesce(z.min_fare_cents, s.min_fare_cents),
                           p_ride.multiplier, s.share_stop_cents, s.share_min_cents, s.extra_passenger_cents) p;
end;
$$;

-- Seats taken by riders not yet dropped off.
create function public.share_seats_used(p_ride_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(passengers), 0)::integer from public.share_members(p_ride_id);
$$;

-- Applies the plan to everyone in the ride: a share only ever goes down.
create function public.share_apply(p_ride_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ride public.shared_rides;
  r record;
begin
  select * into v_ride from public.shared_rides where id = p_ride_id;
  for r in select * from public.share_ride_plan(v_ride) loop
    update public.trips
       set fare_cents = least(fare_cents, r.share_cents), share_stop = r.stop
     where id = r.trip_id
       and (fare_cents > r.share_cents or share_stop is distinct from r.stop);
  end loop;
end;
$$;

-- Tells every rider's app that the ride changed (someone joined or left).
create function public.share_notify(p_ride_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  for v_id in select id from public.share_members(p_ride_id) loop
    perform public.send_broadcast('trip:' || v_id, 'shared', jsonb_build_object('trip_id', v_id));
  end loop;
end;
$$;

-- A code nobody else's live ride is using.
create function public.new_share_code() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_code text;
begin
  for i in 1..50 loop
    v_code := lpad((floor(random() * 10000))::integer::text, 4, '0');
    if not exists (select 1 from public.shared_rides where code = v_code and status <> 'closed') then
      return v_code;
    end if;
  end loop;
  raise exception 'No free share code' using errcode = 'P0001';
end;
$$;

-- ---------------------------------------------------------------------------
-- What riders and drivers see of a shared ride
-- ---------------------------------------------------------------------------

create function public.first_name_of(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select split_part(coalesce(nullif(trim(full_name), ''), 'Rider'), ' ', 1) from public.profiles where id = p_id;
$$;

-- Riders see the others' first names only; drivers see every stop.
create function public.shared_json(p_trip public.trips, p_for_driver boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ride public.shared_rides;
  v_max integer;
begin
  if p_trip.shared_ride_id is null then
    return null;
  end if;
  select * into v_ride from public.shared_rides where id = p_trip.shared_ride_id;
  select share_max_seats into v_max from public.fare_settings;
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
                    'to_zone', (select name from public.fare_zones where id = t.to_zone), 'stop', t.share_stop)
                    order by t.share_stop nulls last, t.requested_at), '[]'::jsonb)
                  from public.trips t
                  where t.shared_ride_id = v_ride.id and t.status not in ('no_drivers')
                    and not (t.status = 'cancelled' and t.accepted_at is null)));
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
               where shared_ride_id = v_ride.id and status not in ('cancelled', 'no_drivers')));
end;
$$;

-- trip_json gains the shared ride, the solo price and the stop.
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
  -- Only shared trips carry it, so a solo trip looks as it always did.
  || case when p_trip.shared_ride_id is null then '{}'::jsonb
          else jsonb_build_object('shared', public.shared_json(p_trip, p_for_driver)) end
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
-- Keeping a shared ride's trips together
-- ---------------------------------------------------------------------------

-- When one rider's trip changes, the others follow: a driver accepting,
-- dropping out, arriving or starting applies to the whole ride; no drivers
-- ends it for everyone; someone leaving re-plans the rest. Updates made here
-- don't re-enter it (pg_trigger_depth), and still notify riders and send
-- WhatsApp updates through the other triggers.
create function public.on_shared_trip_status() returns trigger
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
  end if;

  if not exists (select 1 from public.share_members(v_ride.id)) then
    update public.shared_rides set status = 'closed' where id = v_ride.id and status <> 'closed';
  end if;
  return null;
end;
$$;

create trigger trips_shared_status after update of status on public.trips
  for each row when (new.shared_ride_id is not null) execute function public.on_shared_trip_status();

-- ---------------------------------------------------------------------------
-- Dispatch: a shared ride gathers first, then is offered as one trip.
-- ---------------------------------------------------------------------------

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

-- The driver's next stop on a shared ride: the earliest drop-off still to do.
create or replace function public.driver_current() returns jsonb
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
   where driver_id = auth.uid() and status in ('accepted', 'arrived', 'in_progress')
   order by share_stop nulls first, requested_at limit 1;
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

-- The trail is kept on every rider's trip, for each rider's safety record.
create or replace function public.update_driver_location(
  p_lat double precision, p_lng double precision,
  p_heading real default null, p_accuracy_m real default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_point extensions.geography := public.make_point(p_lat, p_lng);
begin
  if not exists (select 1 from public.drivers where user_id = auth.uid() and is_online) then
    raise exception 'Go online to share your location' using errcode = 'P0001', hint = 'offline';
  end if;

  insert into public.driver_locations (driver_id, location, heading, accuracy_m, updated_at)
  values (auth.uid(), v_point, p_heading, p_accuracy_m, now())
  on conflict (driver_id) do update
    set location = excluded.location, heading = excluded.heading,
        accuracy_m = excluded.accuracy_m, updated_at = excluded.updated_at;

  insert into public.trip_locations (trip_id, location)
  select t.id, v_point from public.trips t
   where t.driver_id = auth.uid() and t.status in ('accepted', 'arrived', 'in_progress')
     and not exists (
       select 1 from public.trip_locations l
        where l.trip_id = t.id
          and l.recorded_at > now() - make_interval(secs => public.dispatch_setting('trail_seconds') - 2));

  return public.driver_current();
end;
$$;

-- ---------------------------------------------------------------------------
-- Rider actions
-- ---------------------------------------------------------------------------

-- The best open ride near a pickup for this rider, if any lets them in.
create function public.share_find_open(
  p_pickup extensions.geography, p_dropoff extensions.geography, p_distance_m integer,
  p_passengers integer, p_solo_cents integer, p_rider uuid
) returns table (ride_id uuid, share_cents integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ride public.shared_rides;
  v_max integer;
  v_share integer;
  v_ok boolean;
begin
  select share_max_seats into v_max from public.fare_settings;
  for v_ride in
    select r.* from public.shared_rides r
     where r.kind = 'open' and r.status in ('gathering', 'dispatching')
       and extensions.st_dwithin(r.pickup, p_pickup, public.share_setting('pickup_metres'))
       and not exists (select 1 from public.trips t where t.shared_ride_id = r.id and t.rider_id = p_rider)
     order by r.created_at
     limit 20
  loop
    continue when public.share_seats_used(v_ride.id) + p_passengers > v_max;
    select bool_and(p.ok), min(p.share_cents) filter (where p.trip_id is null)
      into v_ok, v_share
      from public.share_ride_plan(v_ride, p_dropoff, p_distance_m, p_passengers, p_solo_cents) p;
    if v_ok and (share_cents is null or v_share < share_cents) then
      ride_id := v_ride.id;
      share_cents := v_share;
    end if;
  end loop;
  if ride_id is not null then
    return next;
  end if;
end;
$$;

-- What a rider sees before they decide: the solo price, and either who
-- they'd share with and their share, or why they can't. p_ride_id is a ride
-- they were invited to with a code; without it, an open ride is looked for.
create function public.quote_shared_ride(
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
                               'time_band', v.time_band, 'multiplier', v.multiplier, 'fare_cents', v.fare_cents);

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

-- A friend's ride by its code: where it picks up and who's in it.
create function public.shared_ride_by_code(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ride public.shared_rides;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  select * into v_ride from public.shared_rides
   where code = regexp_replace(coalesce(p_code, ''), '\D', '', 'g') and status in ('gathering', 'dispatching');
  if not found then
    raise exception 'No ride is waiting with that code' using errcode = 'P0001', hint = 'share_code';
  end if;
  return jsonb_build_object(
    'ride_id', v_ride.id,
    'kind', v_ride.kind,
    'code', v_ride.code,
    'pickup', public.point_json(v_ride.pickup),
    'pickup_note', v_ride.pickup_note,
    'from_zone', (select name from public.fare_zones where id = v_ride.from_zone),
    'riders', (select coalesce(jsonb_agg(jsonb_build_object('first_name', public.first_name_of(m.rider_id),
                                                            'passengers', m.passengers)
                                         order by m.requested_at, m.id), '[]'::jsonb)
               from public.share_members(v_ride.id) m),
    'seats_left', greatest((select share_max_seats from public.fare_settings) - public.share_seats_used(v_ride.id), 0));
end;
$$;

-- Books a shared trip.
--   p_mode 'group': start a ride friends join with its code.
--   p_mode 'open':  share with strangers. With p_ride_id, join the open ride
--                   the rider was shown; without, start a new open ride.
--   p_mode 'join':  join p_ride_id, a ride the rider has the code for.
-- p_quoted_fare_cents is what the rider was shown: the solo price for a new
-- ride, their share for a join. A join never costs more than that.
create function public.request_shared_trip(
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_pickup_note text,
  p_dropoff_note text,
  p_needs_card boolean,
  p_road_distance_m integer,
  p_quoted_fare_cents integer,
  p_passengers integer,
  p_mode text,
  p_ride_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.fare_settings;
  v_ride public.shared_rides;
  v_pickup extensions.geography;
  v_dropoff extensions.geography := public.make_point(p_dropoff_lat, p_dropoff_lng);
  v record;
  v_ok boolean;
  v_share integer;
  v_trip public.trips;
  v_join boolean := p_mode = 'join' or (p_mode = 'open' and p_ride_id is not null);
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('group', 'open', 'join') or (p_mode = 'join' and p_ride_id is null) then
    raise exception 'Choose how to share' using errcode = '22023';
  end if;
  select * into s from public.fare_settings;
  if not s.share_enabled then
    raise exception 'Shared rides are switched off right now' using errcode = 'P0001', hint = 'share_off';
  end if;
  if exists (select 1 from public.trips where rider_id = auth.uid()
              and status in ('searching', 'accepted', 'arrived', 'in_progress')) then
    raise exception 'You already have a trip booked' using errcode = 'P0001', hint = 'active_trip';
  end if;

  if v_join then
    select * into v_ride from public.shared_rides where id = p_ride_id for update;
    if not found or v_ride.status not in ('gathering', 'dispatching')
       or (p_mode = 'open' and v_ride.kind <> 'open') then
      raise exception 'That shared ride has already left' using errcode = 'P0001', hint = 'share_gone';
    end if;
    v_pickup := v_ride.pickup;
  else
    v_pickup := public.make_point(p_pickup_lat, p_pickup_lng);
  end if;
  if extensions.st_dwithin(v_pickup, v_dropoff, 200) then
    raise exception 'Pickup and drop-off are too close together' using errcode = '22023';
  end if;

  select * into v from public.price_trip(v_pickup, v_dropoff, p_road_distance_m, p_passengers);
  if v.passengers >= s.share_max_seats then
    raise exception 'A shared ride takes at most % people', s.share_max_seats
      using errcode = 'P0001', hint = 'share_full';
  end if;

  if v_join then
    if public.share_seats_used(v_ride.id) + v.passengers > s.share_max_seats then
      raise exception 'That shared ride is full' using errcode = 'P0001', hint = 'share_full';
    end if;
    select bool_and(p.ok), min(p.share_cents) filter (where p.trip_id is null) into v_ok, v_share
      from public.share_ride_plan(v_ride, v_dropoff, v.distance_m, v.passengers, v.fare_cents) p;
    if not v_ok then
      raise exception 'Your stop is too far off this ride''s route to share. Book your own ride.'
        using errcode = 'P0001', hint = 'share_too_far';
    end if;
    if p_quoted_fare_cents is not null and v_share > p_quoted_fare_cents then
      raise exception 'Your share is now R%. Check it and book again.', v_share / 100
        using errcode = 'P0001', hint = 'fare_changed';
    end if;

    insert into public.trips (rider_id, pickup, pickup_note, dropoff, dropoff_note, from_zone, to_zone,
                              fare_cents, distance_m, distance_source, passengers, time_band, needs_card,
                              shared_ride_id, solo_fare_cents, search_started_at)
    values (auth.uid(), v_ride.pickup, coalesce(nullif(trim(p_pickup_note), ''), v_ride.pickup_note), v_dropoff,
            nullif(trim(p_dropoff_note), ''), v.from_zone, v.to_zone, v_share, v.distance_m, v.distance_source,
            v.passengers, v.time_band, coalesce(p_needs_card, false), v_ride.id, v.fare_cents,
            case when v_ride.status = 'gathering' then v_ride.dispatch_at else now() end)
    returning * into v_trip;
    perform public.share_apply(v_ride.id);
    perform public.share_notify(v_ride.id);
  else
    if p_quoted_fare_cents is not null and p_quoted_fare_cents <> v.fare_cents then
      raise exception 'The fare is now R%. Check it and book again.', v.fare_cents / 100
        using errcode = 'P0001', hint = 'fare_changed';
    end if;
    insert into public.shared_rides (kind, code, pickup, pickup_note, from_zone, dispatch_at, time_band,
                                     multiplier, created_by)
    values (p_mode, public.new_share_code(), v_pickup, nullif(trim(p_pickup_note), ''), v.from_zone,
            now() + case when p_mode = 'group' then make_interval(mins => public.share_setting('group_minutes'))
                         else make_interval(secs => s.share_wait_seconds) end,
            v.time_band, v.multiplier, auth.uid())
    returning * into v_ride;
    insert into public.trips (rider_id, pickup, pickup_note, dropoff, dropoff_note, from_zone, to_zone,
                              fare_cents, distance_m, distance_source, passengers, time_band, needs_card,
                              shared_ride_id, solo_fare_cents, share_stop, search_started_at)
    values (auth.uid(), v_pickup, nullif(trim(p_pickup_note), ''), v_dropoff, nullif(trim(p_dropoff_note), ''),
            v.from_zone, v.to_zone, v.fare_cents, v.distance_m, v.distance_source, v.passengers, v.time_band,
            coalesce(p_needs_card, false), v_ride.id, v.fare_cents, 1, v_ride.dispatch_at)
    returning * into v_trip;
    update public.shared_rides set lead_trip_id = v_trip.id where id = v_ride.id;
  end if;

  perform public.dispatch_trip(v_trip.id);
  select * into v_trip from public.trips where id = v_trip.id;
  return public.trip_json(v_trip, false);
end;
$$;

-- The rider who started a ride stops waiting for others and asks for a driver.
create function public.start_shared_search(p_trip_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.trips;
begin
  select * into v_trip from public.trips where id = p_trip_id and rider_id = auth.uid();
  if not found then
    raise exception 'Trip not found' using errcode = 'P0002';
  end if;
  update public.shared_rides set dispatch_at = now()
   where id = v_trip.shared_ride_id and lead_trip_id = p_trip_id and status = 'gathering';
  perform public.dispatch_trip(p_trip_id);
  return public.get_trip(p_trip_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard
-- ---------------------------------------------------------------------------

-- Takes the same fields admin_fare_settings returns, sharing included.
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
  -- Sharing fields left out keep their current values.
  select coalesce(v.share_enabled, s.share_enabled), coalesce(v.share_stop_cents, s.share_stop_cents),
         coalesce(v.share_min_cents, s.share_min_cents), coalesce(v.share_cap_pct, s.share_cap_pct),
         coalesce(v.share_max_seats, s.share_max_seats), coalesce(v.share_wait_seconds, s.share_wait_seconds)
    into v.share_enabled, v.share_stop_cents, v.share_min_cents, v.share_cap_pct, v.share_max_seats,
         v.share_wait_seconds
    from public.fare_settings s;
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
  if v.share_stop_cents not between 0 and 100000 then
    raise exception 'The charge per extra stop must be between R0 and R1 000' using errcode = '22023';
  end if;
  if v.share_min_cents not between 0 and 1000000 then
    raise exception 'The smallest share must be between R0 and R10 000' using errcode = '22023';
  end if;
  if v.share_cap_pct not between 10 and 100 then
    raise exception 'The most a share can be must be between 10%% and 100%% of riding alone' using errcode = '22023';
  end if;
  if v.share_max_seats not between 2 and 7 then
    raise exception 'A shared ride takes 2 to 7 people' using errcode = '22023';
  end if;
  if v.share_wait_seconds not between 0 and 900 then
    raise exception 'The wait for others to join must be 0 to 15 minutes' using errcode = '22023';
  end if;
  update public.fare_settings
     set base_fare_cents = v.base_fare_cents, per_km_cents = v.per_km_cents, min_fare_cents = v.min_fare_cents,
         extra_passenger_cents = v.extra_passenger_cents, night_multiplier = v.night_multiplier,
         night_start_hour = v.night_start_hour, night_end_hour = v.night_end_hour,
         peak_multiplier = v.peak_multiplier,
         share_enabled = v.share_enabled, share_stop_cents = v.share_stop_cents,
         share_min_cents = v.share_min_cents, share_cap_pct = v.share_cap_pct,
         share_max_seats = v.share_max_seats, share_wait_seconds = v.share_wait_seconds
   where id;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (auth.uid(), 'fare.default_set', 'fare_settings', 'default', to_jsonb(v) - 'id' - 'updated_at');
end;
$$;

-- The trips page shows which trips rode together.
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
        'shared', case when sr.id is null then null else jsonb_build_object(
                    'code', sr.code, 'kind', sr.kind, 'stop', t.share_stop,
                    'solo_fare_cents', t.solo_fare_cents,
                    'riders', (select count(*) from public.trips m where m.shared_ride_id = sr.id)) end,
        'cancel_reason', t.cancel_reason,
        'requested_at', t.requested_at, 'accepted_at', t.accepted_at,
        'completed_at', t.completed_at, 'cancelled_at', t.cancelled_at) as r
      from public.trips t
      join public.fare_zones fz on fz.id = t.from_zone
      join public.fare_zones tz on tz.id = t.to_zone
      join public.profiles rp on rp.id = t.rider_id
      left join public.profiles dp on dp.id = t.driver_id
      left join public.shared_rides sr on sr.id = t.shared_ride_id
      order by t.requested_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 500)
    ) s), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- WhatsApp: the same, as the rider
-- ---------------------------------------------------------------------------

create function public.wa_quote_shared(
  p_rider uuid,
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_road_distance_m integer default null,
  p_passengers integer default 1,
  p_ride_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.act_as_rider(p_rider);
  return public.quote_shared_ride(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng,
                                  p_road_distance_m, p_passengers, p_ride_id);
end;
$$;

create function public.wa_shared_ride_by_code(p_rider uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.act_as_rider(p_rider);
  return public.shared_ride_by_code(p_code);
end;
$$;

create function public.wa_request_shared_trip(
  p_rider uuid,
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_pickup_note text,
  p_dropoff_note text,
  p_needs_card boolean,
  p_road_distance_m integer,
  p_quoted_fare_cents integer,
  p_passengers integer,
  p_mode text,
  p_ride_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  perform public.act_as_rider(p_rider);
  v := public.request_shared_trip(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng,
                                  left(p_pickup_note, 200), left(p_dropoff_note, 200), p_needs_card,
                                  p_road_distance_m, p_quoted_fare_cents, p_passengers, p_mode, p_ride_id);
  update public.trips set booked_via = 'whatsapp' where id = (v ->> 'id')::uuid;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

alter table public.shared_rides enable row level security;
revoke all on public.shared_rides from anon, authenticated;
-- Riders and drivers read shared rides through the functions above.
grant select on public.shared_rides to service_role;

revoke all on function public.share_setting(text) from public, anon, authenticated;
revoke all on function public.share_plan(extensions.geography[], integer[], integer[], integer[], integer, integer, integer,
  numeric, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.share_members(uuid) from public, anon, authenticated;
revoke all on function public.share_ride_plan(public.shared_rides, extensions.geography, integer, integer, integer)
  from public, anon, authenticated;
revoke all on function public.share_seats_used(uuid) from public, anon, authenticated;
revoke all on function public.share_apply(uuid) from public, anon, authenticated;
revoke all on function public.share_notify(uuid) from public, anon, authenticated;
revoke all on function public.new_share_code() from public, anon, authenticated;
revoke all on function public.first_name_of(uuid) from public, anon, authenticated;
revoke all on function public.shared_json(public.trips, boolean) from public, anon, authenticated;
revoke all on function public.on_shared_trip_status() from public, anon, authenticated;
revoke all on function public.check_driver_one_ride() from public, anon, authenticated;
revoke all on function public.share_find_open(extensions.geography, extensions.geography, integer, integer, integer,
  uuid) from public, anon, authenticated;
revoke all on function public.quote_shared_ride(double precision, double precision, double precision,
  double precision, integer, integer, uuid) from public, anon;
revoke all on function public.shared_ride_by_code(text) from public, anon;
revoke all on function public.request_shared_trip(double precision, double precision, double precision,
  double precision, text, text, boolean, integer, integer, integer, text, uuid) from public, anon;
revoke all on function public.start_shared_search(uuid) from public, anon;
revoke all on function public.wa_quote_shared(uuid, double precision, double precision, double precision,
  double precision, integer, integer, uuid) from public, anon, authenticated;
revoke all on function public.wa_shared_ride_by_code(uuid, text) from public, anon, authenticated;
revoke all on function public.wa_request_shared_trip(uuid, double precision, double precision, double precision,
  double precision, text, text, boolean, integer, integer, integer, text, uuid) from public, anon, authenticated;

grant execute on function public.quote_shared_ride(double precision, double precision, double precision,
  double precision, integer, integer, uuid) to authenticated;
grant execute on function public.shared_ride_by_code(text) to authenticated;
grant execute on function public.request_shared_trip(double precision, double precision, double precision,
  double precision, text, text, boolean, integer, integer, integer, text, uuid) to authenticated;
grant execute on function public.start_shared_search(uuid) to authenticated;
grant execute on function public.wa_quote_shared(uuid, double precision, double precision, double precision,
  double precision, integer, integer, uuid) to service_role;
grant execute on function public.wa_shared_ride_by_code(uuid, text) to service_role;
grant execute on function public.wa_request_shared_trip(uuid, double precision, double precision, double precision,
  double precision, text, text, boolean, integer, integer, integer, text, uuid) to service_role;
