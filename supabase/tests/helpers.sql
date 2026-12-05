-- Shared helpers for the *.test.sql files. Loaded once before them.
create schema test;
create function test.as_user(p_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_id::text, false);
  execute 'set role authenticated';
end;
$$;
create function test.as_postgres() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', false);
end;
$$;
create function test.eq(p_actual anyelement, p_expected anyelement, p_what text) returns void
language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL %: expected %, got %', p_what, p_expected, p_actual;
  end if;
  raise notice 'ok - %', p_what;
end;
$$;
-- Runs a statement and passes only if it fails with a message containing p_like.
create function test.fails(p_sql text, p_like text, p_what text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm ilike '%' || p_like || '%' then
      raise notice 'ok - %', p_what;
      return;
    end if;
    raise exception 'FAIL %: wrong error: %', p_what, sqlerrm;
  end;
  raise exception 'FAIL %: statement succeeded', p_what;
end;
$$;
grant usage on schema test to authenticated;
grant execute on all functions in schema test to authenticated;

-- Saves a road distance as /api/road-distance would, from any role.
create function test.road(p_pickup_lat double precision, p_pickup_lng double precision,
                          p_dropoff_lat double precision, p_dropoff_lng double precision, p_m integer)
returns void language plpgsql security definer as $$
begin
  if not public.save_road_distance(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng, p_m) then
    raise exception 'test.road: % m is not a believable road', p_m;
  end if;
end;
$$;
