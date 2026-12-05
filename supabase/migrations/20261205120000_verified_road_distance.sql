-- Riders could lower their own fare. The rider app sent the road distance it
-- got from OpenStreetMap routing, and trip_distance believed any figure from
-- the straight line up, so a rider calling quote_fare/request_trip directly
-- could send the straight line and pay about a quarter less than the estimate.
--
-- Now the server works out the road distance (/api/road-distance) and keeps
-- it here. For the apps' signed-in callers, trip_distance uses only that
-- figure and ignores what the app sends; with none, it estimates as before.
-- The WhatsApp chat calls through the service role, which already works the
-- distance out on the server, so its figure is still used.

create table public.road_distances (
  id bigint generated always as identity primary key,
  pickup extensions.geography not null,
  dropoff extensions.geography not null,
  distance_m integer not null check (distance_m > 0),
  created_at timestamptz not null default now()
);
create index road_distances_pickup_idx on public.road_distances using gist (pickup);
create index road_distances_created_idx on public.road_distances (created_at);

alter table public.road_distances enable row level security;
revoke all on public.road_distances from public, anon, authenticated;
grant select, insert, update, delete on public.road_distances to service_role;

-- The server's road distance for a trip: one saved for a pickup within 250 m
-- (the "same pickup" used for shared rides, so joining a ride at its pickup
-- finds the distance worked out from the rider's own spot) and a drop-off
-- within 25 m. The closest pickup wins, then the newest.
create function public.saved_road_distance(p_pickup extensions.geography, p_dropoff extensions.geography)
returns integer
language sql stable set search_path = '' as $$
  select r.distance_m
    from public.road_distances r
   where extensions.st_dwithin(r.pickup, p_pickup, 250)
     and extensions.st_dwithin(r.dropoff, p_dropoff, 25)
     and r.created_at > now() - interval '30 days'
   order by extensions.st_distance(r.pickup, p_pickup) + extensions.st_distance(r.dropoff, p_dropoff), r.created_at desc
   limit 1;
$$;

-- A road between the straight line and 4 times it plus 2 km is believable.
create function public.plausible_road(p_straight double precision, p_road_m integer) returns boolean
language sql immutable set search_path = '' as $$
  select p_road_m is not null and p_road_m >= p_straight and p_road_m <= p_straight * 4 + 2000;
$$;

-- Called by /api/road-distance with the distance it got from routing.
-- Returns whether it was kept.
create function public.save_road_distance(
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_distance_m integer
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_pickup extensions.geography := public.make_point(p_pickup_lat, p_pickup_lng);
  v_dropoff extensions.geography := public.make_point(p_dropoff_lat, p_dropoff_lng);
begin
  if not public.plausible_road(extensions.st_distance(v_pickup, v_dropoff), p_distance_m) then
    return false;
  end if;
  -- The same trip again replaces the old figure.
  delete from public.road_distances
   where extensions.st_dwithin(pickup, v_pickup, 5) and extensions.st_dwithin(dropoff, v_dropoff, 5);
  insert into public.road_distances (pickup, dropoff, distance_m) values (v_pickup, v_dropoff, p_distance_m);
  return true;
end;
$$;

-- Clears figures older than 30 days (the daily cron job). Roads change slowly.
create function public.prune_road_distances() returns integer
language sql security definer set search_path = '' as $$
  with gone as (delete from public.road_distances where created_at < now() - interval '30 days' returning 1)
  select count(*)::integer from gone;
$$;

create or replace function public.trip_distance(
  p_pickup extensions.geography, p_dropoff extensions.geography, p_road_distance_m integer,
  out distance_m integer, out distance_source text
)
language plpgsql stable set search_path = '' as $$
declare
  v_straight double precision := extensions.st_distance(p_pickup, p_dropoff);
  v_road integer := p_road_distance_m;
begin
  -- The rider app runs as 'authenticated': only the server's own figure counts.
  -- The service role (WhatsApp chat) and the database itself are trusted.
  if coalesce(current_setting('role', true), 'none') not in ('none', 'postgres', 'service_role') then
    v_road := public.saved_road_distance(p_pickup, p_dropoff);
  end if;

  if public.plausible_road(v_straight, v_road) then
    distance_m := v_road;
    distance_source := 'road';
  else
    distance_m := greatest(1, round(v_straight * public.road_factor()))::integer;
    distance_source := 'estimate';
  end if;
end;
$$;

revoke all on function public.saved_road_distance(extensions.geography, extensions.geography) from public, anon, authenticated;
revoke all on function public.plausible_road(double precision, integer) from public, anon, authenticated;
revoke all on function public.save_road_distance(double precision, double precision, double precision, double precision, integer)
  from public, anon, authenticated;
revoke all on function public.prune_road_distances() from public, anon, authenticated;
grant execute on function public.save_road_distance(double precision, double precision, double precision, double precision, integer)
  to service_role;
grant execute on function public.prune_road_distances() to service_role;
