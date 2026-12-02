-- Booking a ride on WhatsApp.
--
-- A rider chats with the Hamba number: "Hi", pickup, drop-off, how many
-- people, then the fare and Book or Cancel. The dashboard's server runs the
-- chat (apps/web/src/lib/ride-chat) and books through the same request_trip,
-- get_trip and cancel_trip the rider app uses, acting as the rider. The rider
-- is whoever owns the WhatsApp number; their account is made on first contact.
--
-- The rider app moves dispatch along by checking its trip every 4 seconds.
-- A WhatsApp rider has no app doing that, so a pg_cron job runs every 10
-- seconds to dispatch WhatsApp trips that are still searching, and the rider
-- hears about each change of trip status from a trigger that asks the server
-- (through pg_net) to send the WhatsApp message.

alter table public.trips
  add column booked_via text not null default 'app' check (booked_via in ('app', 'whatsapp'));
create index trips_whatsapp_searching_idx on public.trips (search_started_at)
  where status = 'searching' and booked_via = 'whatsapp';

-- ---------------------------------------------------------------------------
-- Conversations
-- ---------------------------------------------------------------------------

-- Where each rider is in the booking chat. Only the server reads and writes it.
create table public.whatsapp_conversations (
  phone text primary key check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  rider_id uuid not null unique references public.profiles (id) on delete cascade,
  lang text not null default 'en' check (lang in ('en', 'af')),
  -- idle, pickup, pickup_pick, dropoff, dropoff_pick, passengers, confirm, cancel_trip
  state text not null default 'idle' check (length(state) <= 30),
  -- The places, quote and search results for the booking in progress.
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) <= 20000),
  -- Goes up with every change. Buttons carry it, so a tap on an old message
  -- can be told apart, and two messages handled at once can't overwrite
  -- each other.
  version integer not null default 0,
  -- A booking left half way is dropped after this.
  state_expires_at timestamptz,
  -- WhatsApp replies are free only within 24 hours of the rider's last message.
  last_inbound_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger whatsapp_conversations_touch before update on public.whatsapp_conversations
  for each row execute function public.touch_updated_at();

-- Meta sometimes delivers a message twice. Each id is handled once.
create table public.whatsapp_inbound (
  message_id text primary key check (length(message_id) <= 200),
  received_at timestamptz not null default now()
);
create index whatsapp_inbound_received_idx on public.whatsapp_inbound (received_at);

-- ---------------------------------------------------------------------------
-- Trip updates to the rider
-- ---------------------------------------------------------------------------

-- A change of status on a WhatsApp trip, waiting to be told to the rider.
create table public.whatsapp_trip_events (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips (id) on delete cascade,
  status public.trip_status not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  attempts smallint not null default 0
);
create index whatsapp_trip_events_pending_idx on public.whatsapp_trip_events (id) where sent_at is null;

-- Where the database asks the server to send trip updates:
-- https://<dashboard>/api/whatsapp/trip-events and the WHATSAPP_HOOK_SECRET
-- the server checks. Set once after deploying (see the README).
create table public.whatsapp_hook (
  id boolean primary key default true check (id),
  url text not null check (url ~ '^https?://'),
  secret text not null check (length(secret) >= 24)
);

-- Asks the server to send what's waiting. pg_net sends the request after the
-- transaction commits, so the server sees the change. Never lets a problem
-- here undo the change that caused it.
create function public.whatsapp_poke() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.whatsapp_hook;
begin
  select * into v from public.whatsapp_hook;
  if v.url is null then
    return;
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
    using v.url, '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v.secret);
exception when others then
  raise warning 'whatsapp_poke failed: %', sqlerrm;
end;
$$;

create function public.on_whatsapp_trip_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.booked_via = 'whatsapp' and new.status is distinct from old.status then
    insert into public.whatsapp_trip_events (trip_id, status) values (new.id, new.status);
    perform public.whatsapp_poke();
  end if;
  return null;
end;
$$;

create trigger trips_whatsapp_status after update of status on public.trips
  for each row execute function public.on_whatsapp_trip_status();

-- ---------------------------------------------------------------------------
-- What the server calls, as the rider. Service role only.
-- ---------------------------------------------------------------------------

-- Makes auth.uid() return this rider for the rest of the transaction, so the
-- rider app's own functions (and all their checks) do the work.
create function public.act_as_rider(p_rider uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if p_rider is null or not exists (select 1 from public.profiles where id = p_rider) then
    raise exception 'Unknown rider' using errcode = 'P0002';
  end if;
  perform set_config('request.jwt.claim.sub', p_rider::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_rider, 'role', 'authenticated')::text, true);
end;
$$;

create function public.wa_quote(
  p_rider uuid,
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_road_distance_m integer default null,
  p_passengers integer default 1
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.act_as_rider(p_rider);
  if extensions.st_dwithin(public.make_point(p_pickup_lat, p_pickup_lng),
                           public.make_point(p_dropoff_lat, p_dropoff_lng), 200) then
    raise exception 'Pickup and drop-off are too close together' using errcode = '22023', hint = 'too_close';
  end if;
  return public.quote_fare(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng,
                           p_road_distance_m, p_passengers);
end;
$$;

create function public.wa_request_trip(
  p_rider uuid,
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_pickup_note text,
  p_dropoff_note text,
  p_needs_card boolean,
  p_road_distance_m integer,
  p_quoted_fare_cents integer,
  p_passengers integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  perform public.act_as_rider(p_rider);
  v := public.request_trip(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng,
                           left(p_pickup_note, 200), left(p_dropoff_note, 200), p_needs_card,
                           p_road_distance_m, p_quoted_fare_cents, p_passengers);
  -- Still inside the booking's transaction: no driver can have answered yet.
  update public.trips set booked_via = 'whatsapp' where id = (v ->> 'id')::uuid;
  return v;
end;
$$;

create function public.wa_get_trip(p_rider uuid, p_trip_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.act_as_rider(p_rider);
  return public.get_trip(p_trip_id);
end;
$$;

create function public.wa_current_trip(p_rider uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.act_as_rider(p_rider);
  return public.my_current_trip();
end;
$$;

create function public.wa_cancel_trip(p_rider uuid, p_trip_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.act_as_rider(p_rider);
  return public.cancel_trip(p_trip_id, 'Cancelled on WhatsApp');
end;
$$;

-- The rider's last few trips, newest first, for "My trips".
create function public.wa_recent_trips(p_rider uuid, p_limit integer default 5) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(r order by r ->> 'requested_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', t.id, 'status', t.status, 'fare_cents', t.fare_cents, 'paid_by', t.paid_by,
      'pickup_note', t.pickup_note, 'dropoff_note', t.dropoff_note,
      'from_zone', fz.name, 'to_zone', tz.name, 'requested_at', t.requested_at) as r
    from public.trips t
    join public.fare_zones fz on fz.id = t.from_zone
    join public.fare_zones tz on tz.id = t.to_zone
    where t.rider_id = p_rider
    order by t.requested_at desc
    limit least(greatest(coalesce(p_limit, 5), 1), 10)
  ) s;
$$;

-- Takes the next trip updates to send, oldest first, with what the message
-- needs. A claim that isn't confirmed within 2 minutes is tried again by
-- whatsapp_tick, at most 3 times.
create function public.wa_claim_trip_events(p_limit integer default 20)
returns table (event_id bigint, status public.trip_status, phone text, lang text,
               last_inbound_at timestamptz, trip jsonb)
language sql security definer set search_path = '' as $$
  with c as (
    update public.whatsapp_trip_events e
       set claimed_at = now(), attempts = e.attempts + 1
     where e.id in (select id from public.whatsapp_trip_events
                     where sent_at is null and claimed_at is null and attempts < 3
                     order by id
                     limit least(greatest(coalesce(p_limit, 20), 1), 100)
                     for update skip locked)
    returning e.*
  )
  select c.id, c.status, w.phone, w.lang, w.last_inbound_at, public.trip_json(t, false)
  from c
  join public.trips t on t.id = c.trip_id
  left join public.whatsapp_conversations w on w.rider_id = t.rider_id
  order by c.id;
$$;

-- p_sent true: done. False: let it be tried again.
create function public.wa_finish_trip_event(p_event_id bigint, p_sent boolean) returns void
language sql security definer set search_path = '' as $$
  update public.whatsapp_trip_events
     set sent_at = case when p_sent then now() end,
         claimed_at = case when p_sent then claimed_at end
   where id = p_event_id;
$$;

-- What the tracking page shows. The link itself is checked by the server
-- (it's signed with a secret), so this only decides what's still visible:
-- everything while the trip is on, and only the outcome for an hour after it
-- ends. After that, nothing.
create function public.track_trip(p_trip_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_trip public.trips;
  v jsonb;
  v_ended timestamptz;
begin
  select * into v_trip from public.trips where id = p_trip_id;
  if not found then
    return null;
  end if;
  if v_trip.status = 'searching' then
    perform public.dispatch_trip(p_trip_id);
    select * into v_trip from public.trips where id = p_trip_id;
  end if;

  v_ended := coalesce(v_trip.completed_at, v_trip.cancelled_at);
  if v_trip.status in ('completed', 'cancelled', 'no_drivers') then
    if v_ended is null or v_ended < now() - interval '1 hour' then
      return null;
    end if;
    return jsonb_build_object('status', v_trip.status, 'fare_cents', v_trip.fare_cents,
                              'paid_by', v_trip.paid_by, 'ended_at', v_ended);
  end if;
  if v_trip.requested_at < now() - interval '12 hours' then
    return null;
  end if;

  v := public.trip_json(v_trip, false);
  return jsonb_build_object(
    'status', v ->> 'status',
    'fare_cents', v -> 'fare_cents',
    'passengers', v -> 'passengers',
    'needs_card', v -> 'needs_card',
    'pickup', v -> 'pickup',
    'pickup_note', v -> 'pickup_note',
    'dropoff', v -> 'dropoff',
    'dropoff_note', v -> 'dropoff_note',
    'from_zone', v -> 'from_zone',
    'to_zone', v -> 'to_zone',
    'accepted_at', v -> 'accepted_at',
    'arrived_at', v -> 'arrived_at',
    'started_at', v -> 'started_at',
    'driver', v -> 'driver',
    'driver_location', case when v -> 'driver_location' is null or jsonb_typeof(v -> 'driver_location') = 'null'
                            then null
                            else (v -> 'driver_location') - 'heading' end);
end;
$$;

-- ---------------------------------------------------------------------------
-- The 10-second job
-- ---------------------------------------------------------------------------

create function public.whatsapp_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  -- What the rider app's polling does for app trips: the next driver after a
  -- timeout, or "no drivers" after 5 minutes.
  for v_id in select id from public.trips where status = 'searching' and booked_via = 'whatsapp' loop
    perform public.dispatch_trip(v_id);
  end loop;

  -- Updates the server took but didn't confirm get another go.
  update public.whatsapp_trip_events
     set claimed_at = null
   where sent_at is null and claimed_at < now() - interval '2 minutes' and attempts < 3;
  if exists (select 1 from public.whatsapp_trip_events
              where sent_at is null and claimed_at is null and attempts < 3
                and created_at < now() - interval '5 seconds') then
    perform public.whatsapp_poke();
  end if;

  delete from public.whatsapp_inbound where received_at < now() - interval '2 days';
  delete from public.whatsapp_trip_events where created_at < now() - interval '30 days';
  -- pg_cron logs every run; at one every 10 seconds, keep a day of them.
  begin
    execute 'delete from cron.job_run_details where end_time < now() - interval ''1 day''';
  exception when others then
    null; -- no pg_cron here
  end;
end;
$$;

-- pg_cron and pg_net come with Supabase. They're missing from a plain Postgres
-- (the database tests), where this is skipped.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('whatsapp-trips', '10 seconds', 'select public.whatsapp_tick()');
  end if;
exception when others then
  raise warning 'WhatsApp timer not set up (%). See "WhatsApp booking" in the README.', sqlerrm;
end;
$$;

-- ---------------------------------------------------------------------------
-- Access: the apps get nothing; the server uses the service role.
-- ---------------------------------------------------------------------------

alter table public.whatsapp_conversations enable row level security;
alter table public.whatsapp_inbound enable row level security;
alter table public.whatsapp_trip_events enable row level security;
alter table public.whatsapp_hook enable row level security;
revoke all on public.whatsapp_conversations, public.whatsapp_inbound, public.whatsapp_trip_events,
  public.whatsapp_hook from anon, authenticated;
grant select, insert, update, delete on public.whatsapp_conversations, public.whatsapp_inbound to service_role;

revoke all on function public.whatsapp_poke() from public, anon, authenticated;
revoke all on function public.on_whatsapp_trip_status() from public, anon, authenticated;
revoke all on function public.act_as_rider(uuid) from public, anon, authenticated, service_role;
revoke all on function public.whatsapp_tick() from public, anon, authenticated;
revoke all on function public.wa_quote(uuid, double precision, double precision, double precision, double precision,
  integer, integer) from public, anon, authenticated;
revoke all on function public.wa_request_trip(uuid, double precision, double precision, double precision,
  double precision, text, text, boolean, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.wa_get_trip(uuid, uuid) from public, anon, authenticated;
revoke all on function public.wa_current_trip(uuid) from public, anon, authenticated;
revoke all on function public.wa_cancel_trip(uuid, uuid) from public, anon, authenticated;
revoke all on function public.wa_recent_trips(uuid, integer) from public, anon, authenticated;
revoke all on function public.wa_claim_trip_events(integer) from public, anon, authenticated;
revoke all on function public.wa_finish_trip_event(bigint, boolean) from public, anon, authenticated;
revoke all on function public.track_trip(uuid) from public, anon, authenticated;

grant execute on function public.wa_quote(uuid, double precision, double precision, double precision,
  double precision, integer, integer) to service_role;
grant execute on function public.wa_request_trip(uuid, double precision, double precision, double precision,
  double precision, text, text, boolean, integer, integer, integer) to service_role;
grant execute on function public.wa_get_trip(uuid, uuid) to service_role;
grant execute on function public.wa_current_trip(uuid) to service_role;
grant execute on function public.wa_cancel_trip(uuid, uuid) to service_role;
grant execute on function public.wa_recent_trips(uuid, integer) to service_role;
grant execute on function public.wa_claim_trip_events(integer) to service_role;
grant execute on function public.wa_finish_trip_event(bigint, boolean) to service_role;
grant execute on function public.track_trip(uuid) to service_role;
grant execute on function public.whatsapp_tick() to service_role;
