-- Drop-offs anywhere, pickups only in our areas.
--
-- A trip still has to start inside an active zone, so drivers stay where
-- riders are. It can now end anywhere (Atlantis to Cape Town, say), up to
-- max_trip_km of charged distance.
--
-- A driver who drops someone outside our areas drives back empty. The return
-- charge pays for that: return_pct percent of the per-km rate on the distance
-- from the drop-off back to the nearest active zone (straight line ×
-- road_factor). It starts off (0 %); the dashboard turns it on. It's added to
-- the fare after the minimum and isn't multiplied at night or at busy times.
-- On a shared ride only the last drop-off's return is charged, once, inside
-- the shared total.
--
-- Mirrored in packages/shared/src/pricing.ts.

-- ---------------------------------------------------------------------------
-- Settings and columns
-- ---------------------------------------------------------------------------

alter table public.fare_settings
  -- The longest trip we take, by charged distance. 80 km covers Atlantis to
  -- the city centre (about 50 km), the airport and Bellville.
  add column max_trip_km smallint not null default 80 check (max_trip_km between 5 and 500),
  -- Percent of the per-km rate charged for the empty drive back. 0 is off.
  add column return_pct smallint not null default 0 check (return_pct between 0 and 100);

-- A trip that ends outside every zone has no drop-off zone.
alter table public.trips
  alter column to_zone drop not null,
  -- From the drop-off back to the nearest zone; 0 when it ends inside one.
  add column return_m integer check (return_m >= 0),
  -- The return charge in the solo price; null when there was none.
  add column return_cents integer check (return_cents > 0);

-- ---------------------------------------------------------------------------
-- Pricing
-- ---------------------------------------------------------------------------

-- How far a driver drives back to our areas from a drop-off, on roads.
create function public.return_distance(p_dropoff extensions.geography) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(round(min(extensions.st_distance(z.area, p_dropoff)) * public.road_factor())::integer, 0)
  from public.fare_zones z
  where z.active;
$$;

-- The rand-rounded return charge for a distance back, at a rate per km.
create function public.return_charge(p_return_m integer, p_per_km integer, p_pct integer) returns integer
language sql immutable set search_path = '' as $$
  select (round(coalesce(p_return_m, 0) * coalesce(p_per_km, 0) * coalesce(p_pct, 0) / 100.0 / 1000.0 / 100.0)
          * 100)::integer;
$$;

-- What a drop-off is called on a trip: its zone, else the rider's note
-- (WhatsApp sends the place's name), else "Outside our area".
create function public.place_name(p_zone uuid, p_note text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select name from public.fare_zones where id = p_zone), nullif(trim(p_note), ''),
                  'Outside our area');
$$;

drop function public.price_trip(extensions.geography, extensions.geography, integer, integer, timestamptz);
create function public.price_trip(
  p_pickup extensions.geography, p_dropoff extensions.geography, p_road_distance_m integer,
  p_passengers integer, p_at timestamptz default now()
)
returns table (from_zone uuid, from_name text, to_zone uuid, to_name text, distance_m integer,
               distance_source text, passengers integer, time_band text, multiplier numeric, fare_cents integer,
               return_m integer, return_cents integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from public.fare_zones := public.zone_at(p_pickup);
  v_to public.fare_zones := public.zone_at(p_dropoff);
  v_default public.fare_settings;
  v_dist record;
  v_band record;
  v_passengers integer := coalesce(p_passengers, 1);
  v_per_km integer;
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
  v_per_km := coalesce(v_from.per_km_cents, v_default.per_km_cents);
  if v_to.id is null then
    v_return_m := public.return_distance(p_dropoff);
    v_return_cents := public.return_charge(v_return_m, v_per_km, v_default.return_pct);
  end if;
  return query select v_from.id, v_from.name, v_to.id, coalesce(v_to.name, 'Outside our area'),
    v_dist.distance_m, v_dist.distance_source, v_passengers, v_band.band, v_band.multiplier,
    public.fare_for_distance(v_dist.distance_m,
                             coalesce(v_from.base_fare_cents, v_default.base_fare_cents),
                             v_per_km,
                             coalesce(v_from.min_fare_cents, v_default.min_fare_cents),
                             v_band.multiplier, v_default.extra_passenger_cents, v_passengers) + v_return_cents,
    v_return_m, v_return_cents;
end;
$$;

-- ---------------------------------------------------------------------------
-- Quoting and booking: the return charge is shown and kept on the trip.
-- ---------------------------------------------------------------------------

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
                            'outside_area', v.to_zone is null, 'return_cents', v.return_cents);
end;
$$;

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
                            needs_card, return_m, return_cents)
  values (auth.uid(), v_pickup, nullif(trim(p_pickup_note), ''), v_dropoff, nullif(trim(p_dropoff_note), ''),
          v.from_zone, v.to_zone, v.fare_cents, v.distance_m, v.distance_source, v.passengers, v.time_band,
          coalesce(p_needs_card, false), v.return_m, nullif(v.return_cents, 0))
  returning * into v_trip;

  perform public.dispatch_trip(v_trip.id);
  select * into v_trip from public.trips where id = v_trip.id;
  return public.trip_json(v_trip, false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Shared rides: the driver drives back once, from the last drop-off.
-- ---------------------------------------------------------------------------

-- As before, plus p_return (each drop-off's distance back to our areas) and
-- p_return_per_km (the return charge's rate, in cents a km; 0 when it's off).
-- The order is chosen on route plus the last stop's return, weighed by what
-- each costs, and the total gains that one return charge.
drop function public.share_plan(extensions.geography[], integer[], integer[], integer[], integer, integer, integer,
  numeric, integer, integer, integer);
create function public.share_plan(
  p_dropoffs extensions.geography[],
  p_distances integer[],
  p_passengers integer[],
  p_solo integer[],
  p_base integer, p_per_km integer, p_min integer, p_multiplier numeric,
  p_stop integer, p_share_min integer, p_extra_passenger integer,
  p_return integer[] default null,
  p_return_per_km numeric default 0
) returns table (idx integer, stop integer, share_cents integer, route_m integer, total_cents integer)
language plpgsql immutable set search_path = '' as $$
declare
  n integer := coalesce(array_length(p_dropoffs, 1), 0);
  legs double precision[];
  a integer[];
  c integer[];
  best integer[];
  best_cost double precision;
  best_route double precision;
  cost double precision;
  route double precision;
  -- A metre back counts this much against a metre of route when choosing the order.
  w double precision := 0;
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
  if coalesce(p_return_per_km, 0) > 0 and p_return is not null then
    w := case when p_per_km * p_multiplier > 0 then p_return_per_km / (p_per_km * p_multiplier) else 1 end;
  end if;
  if n = 1 then
    return query select 1, 1,
      public.fare_for_distance(p_distances[1], p_base, p_per_km, p_min, p_multiplier, p_extra_passenger,
                               p_passengers[1])
        + case when w > 0 then (round(coalesce(p_return[1], 0) * p_return_per_km / 1000.0 / 100.0) * 100)::integer
               else 0 end,
      p_distances[1],
      public.fare_for_distance(p_distances[1], p_base, p_per_km, p_min, p_multiplier, p_extra_passenger,
                               p_passengers[1])
        + case when w > 0 then (round(coalesce(p_return[1], 0) * p_return_per_km / 1000.0 / 100.0) * 100)::integer
               else 0 end;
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

  -- Every order (Heap's algorithm), keeping the cheapest.
  a := array(select generate_series(1, n));
  c := array_fill(0, array[n]);
  best := a;
  best_route := p_distances[a[1]];
  for k in 2..n loop
    best_route := best_route + legs[(a[k - 1] - 1) * n + a[k]];
  end loop;
  best_cost := best_route + case when w > 0 then coalesce(p_return[a[n]], 0) * w else 0 end;
  i := 1; -- 0-based position, as in the textbook version
  while i < n loop
    if c[i + 1] < i then
      if i % 2 = 0 then
        tmp := a[1]; a[1] := a[i + 1]; a[i + 1] := tmp;
      else
        tmp := a[c[i + 1] + 1]; a[c[i + 1] + 1] := a[i + 1]; a[i + 1] := tmp;
      end if;
      route := p_distances[a[1]];
      for k in 2..n loop
        route := route + legs[(a[k - 1] - 1) * n + a[k]];
      end loop;
      cost := route + case when w > 0 then coalesce(p_return[a[n]], 0) * w else 0 end;
      if cost < best_cost - 0.5 then
        best_cost := cost;
        best_route := route;
        best := a;
      end if;
      c[i + 1] := c[i + 1] + 1;
      i := 1;
    else
      c[i + 1] := 0;
      i := i + 1;
    end if;
  end loop;

  v_total := greatest(p_min, (p_base + p_per_km * best_route / 1000.0) * p_multiplier) + p_stop * (n - 1);
  for i in 1..n loop
    v_total := v_total + p_extra_passenger * (p_passengers[i] - 1);
  end loop;
  if w > 0 then
    v_total := v_total + round(coalesce(p_return[best[n]], 0) * p_return_per_km / 1000.0 / 100.0) * 100;
  end if;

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
    select s.i, s.stop, (round(share[s.i] / 100.0) * 100)::integer, round(best_route)::integer,
           (select sum(round(share[x] / 100.0) * 100)::integer from generate_series(1, n) x)
    from (select best[o] as i, o as stop from generate_series(1, n) o) s
    order by s.stop;
end;
$$;

-- As before, with each drop-off's distance back to our areas.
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
                           coalesce(z.base_fare_cents, s.base_fare_cents),
                           v_per_km,
                           coalesce(z.min_fare_cents, s.min_fare_cents),
                           p_ride.multiplier, s.share_stop_cents, s.share_min_cents, s.extra_passenger_cents,
                           backs, v_per_km * s.return_pct / 100.0) p;
end;
$$;

-- A shared booking keeps the return distance on the trip, like a solo one.
create or replace function public.request_shared_trip(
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
                              shared_ride_id, solo_fare_cents, search_started_at, return_m, return_cents)
    values (auth.uid(), v_ride.pickup, coalesce(nullif(trim(p_pickup_note), ''), v_ride.pickup_note), v_dropoff,
            nullif(trim(p_dropoff_note), ''), v.from_zone, v.to_zone, v_share, v.distance_m, v.distance_source,
            v.passengers, v.time_band, coalesce(p_needs_card, false), v_ride.id, v.fare_cents,
            case when v_ride.status = 'gathering' then v_ride.dispatch_at else now() end,
            v.return_m, nullif(v.return_cents, 0))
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
                              shared_ride_id, solo_fare_cents, share_stop, search_started_at, return_m, return_cents)
    values (auth.uid(), v_pickup, nullif(trim(p_pickup_note), ''), v_dropoff, nullif(trim(p_dropoff_note), ''),
            v.from_zone, v.to_zone, v.fare_cents, v.distance_m, v.distance_source, v.passengers, v.time_band,
            coalesce(p_needs_card, false), v_ride.id, v.fare_cents, 1, v_ride.dispatch_at,
            v.return_m, nullif(v.return_cents, 0))
    returning * into v_trip;
    update public.shared_rides set lead_trip_id = v_trip.id where id = v_ride.id;
  end if;

  perform public.dispatch_trip(v_trip.id);
  select * into v_trip from public.trips where id = v_trip.id;
  return public.trip_json(v_trip, false);
end;
$$;

-- The solo price in a shared quote says whether it ends outside and what the
-- return charge is, like quote_fare.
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
                               'outside_area', v.to_zone is null, 'return_cents', v.return_cents);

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
-- Showing trips: a drop-off outside every zone is named by place_name.
-- ---------------------------------------------------------------------------

create or replace function public.shared_json(p_trip public.trips, p_for_driver boolean) returns jsonb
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
                    'to_zone', public.place_name(t.to_zone, t.dropoff_note), 'outside_area', t.to_zone is null,
                    'stop', t.share_stop)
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
    'to_zone', public.place_name(p_trip.to_zone, p_trip.dropoff_note),
    'outside_area', p_trip.to_zone is null,
    'return_cents', p_trip.return_cents,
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

create or replace function public.wa_recent_trips(p_rider uuid, p_limit integer default 5) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(r order by r ->> 'requested_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', t.id, 'status', t.status, 'fare_cents', t.fare_cents, 'paid_by', t.paid_by,
      'pickup_note', t.pickup_note, 'dropoff_note', t.dropoff_note,
      'from_zone', fz.name, 'to_zone', public.place_name(t.to_zone, t.dropoff_note),
      'requested_at', t.requested_at) as r
    from public.trips t
    join public.fare_zones fz on fz.id = t.from_zone
    where t.rider_id = p_rider
    order by t.requested_at desc
    limit least(greatest(coalesce(p_limit, 5), 1), 10)
  ) s;
$$;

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
        'from_zone', fz.name, 'to_zone', public.place_name(t.to_zone, t.dropoff_note),
        'outside_area', t.to_zone is null, 'return_cents', t.return_cents, 'pickup_note', t.pickup_note,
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
      join public.profiles rp on rp.id = t.rider_id
      left join public.profiles dp on dp.id = t.driver_id
      left join public.shared_rides sr on sr.id = t.shared_ride_id
      order by t.requested_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 500)
    ) s), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard: the longest trip and the return charge are saved with pricing.
-- ---------------------------------------------------------------------------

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
  -- Sharing and long-trip fields left out keep their current values.
  select coalesce(v.share_enabled, s.share_enabled), coalesce(v.share_stop_cents, s.share_stop_cents),
         coalesce(v.share_min_cents, s.share_min_cents), coalesce(v.share_cap_pct, s.share_cap_pct),
         coalesce(v.share_max_seats, s.share_max_seats), coalesce(v.share_wait_seconds, s.share_wait_seconds),
         coalesce(v.max_trip_km, s.max_trip_km), coalesce(v.return_pct, s.return_pct)
    into v.share_enabled, v.share_stop_cents, v.share_min_cents, v.share_cap_pct, v.share_max_seats,
         v.share_wait_seconds, v.max_trip_km, v.return_pct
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
  if v.max_trip_km not between 5 and 500 then
    raise exception 'The longest trip must be between 5 and 500 km' using errcode = '22023';
  end if;
  if v.return_pct not between 0 and 100 then
    raise exception 'The charge for the drive back must be between 0%% and 100%% of the rate per km'
      using errcode = '22023';
  end if;
  update public.fare_settings
     set base_fare_cents = v.base_fare_cents, per_km_cents = v.per_km_cents, min_fare_cents = v.min_fare_cents,
         extra_passenger_cents = v.extra_passenger_cents, night_multiplier = v.night_multiplier,
         night_start_hour = v.night_start_hour, night_end_hour = v.night_end_hour,
         peak_multiplier = v.peak_multiplier,
         share_enabled = v.share_enabled, share_stop_cents = v.share_stop_cents,
         share_min_cents = v.share_min_cents, share_cap_pct = v.share_cap_pct,
         share_max_seats = v.share_max_seats, share_wait_seconds = v.share_wait_seconds,
         max_trip_km = v.max_trip_km, return_pct = v.return_pct
   where id;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (auth.uid(), 'fare.default_set', 'fare_settings', 'default', to_jsonb(v) - 'id' - 'updated_at');
end;
$$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

revoke all on function public.return_distance(extensions.geography) from public, anon, authenticated;
revoke all on function public.return_charge(integer, integer, integer) from public, anon, authenticated;
revoke all on function public.place_name(uuid, text) from public, anon, authenticated;
revoke all on function public.price_trip(extensions.geography, extensions.geography, integer, integer, timestamptz)
  from public, anon, authenticated;
revoke all on function public.share_plan(extensions.geography[], integer[], integer[], integer[], integer, integer, integer,
  numeric, integer, integer, integer, integer[], numeric) from public, anon, authenticated;
