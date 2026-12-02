-- Friendlier fare zone saving, and deleting zones.

create or replace function public.admin_save_zone(p_id uuid, p_name text, p_geojson jsonb, p_active boolean default true)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_geom extensions.geometry;
  v_id uuid;
  v_name text := trim(coalesce(p_name, ''));
  v_clash text;
begin
  if not public.is_admin() then
    raise exception 'Only admins can change fare zones' using errcode = '42501';
  end if;
  if length(v_name) < 2 or length(v_name) > 60 then
    raise exception 'Give the zone a name of 2 to 60 characters' using errcode = '22023';
  end if;
  -- The dashboard sends a clean MultiPolygon; accept the geojson.io wrappers too.
  if p_geojson ->> 'type' = 'FeatureCollection' then
    p_geojson := p_geojson -> 'features' -> 0 -> 'geometry';
  elsif p_geojson ->> 'type' = 'Feature' then
    p_geojson := p_geojson -> 'geometry';
  end if;
  begin
    v_geom := extensions.st_setsrid(extensions.st_geomfromgeojson(p_geojson::text), 4326);
  exception when others then
    raise exception 'That shape couldn''t be read. Draw it again on the map.' using errcode = '22023';
  end;
  if v_geom is null or extensions.geometrytype(v_geom) not in ('POLYGON', 'MULTIPOLYGON') then
    raise exception 'A zone has to be an area. Draw it with at least 3 corners.' using errcode = '22023';
  end if;
  if not extensions.st_isvalid(v_geom) then
    raise exception 'The outline crosses over itself. Redraw it going round the edge in one direction.'
      using errcode = '22023';
  end if;
  v_geom := extensions.st_multi(v_geom);

  select name into v_clash from public.fare_zones where lower(name) = lower(v_name) and id is distinct from p_id;
  if v_clash is not null then
    raise exception 'There is already a zone called %. Pick another name.', v_clash using errcode = '23505';
  end if;

  if p_id is null then
    insert into public.fare_zones (name, area, active)
    values (v_name, v_geom::extensions.geography, coalesce(p_active, true)) returning id into v_id;
  else
    update public.fare_zones set name = v_name, area = v_geom::extensions.geography, active = coalesce(p_active, true)
     where id = p_id returning id into v_id;
    if v_id is null then
      raise exception 'That zone no longer exists' using errcode = 'P0002';
    end if;
  end if;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (auth.uid(), 'fare_zone.saved', 'fare_zone', v_id::text, jsonb_build_object('name', v_name));
  return v_id;
end;
$$;

-- Deletes a zone and its fares. A zone that trips have used is kept for the
-- record; pause it instead.
create function public.admin_delete_zone(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  if not public.is_admin() then
    raise exception 'Only admins can change fare zones' using errcode = '42501';
  end if;
  select name into v_name from public.fare_zones where id = p_id;
  if v_name is null then
    return;
  end if;
  if exists (select 1 from public.trips where from_zone = p_id or to_zone = p_id) then
    raise exception '% has trips on record, so it can''t be deleted. Pause it instead.', v_name
      using errcode = 'P0001';
  end if;
  delete from public.fare_zones where id = p_id;
  insert into public.audit_log (actor_id, action, subject_type, subject_id, details)
  values (auth.uid(), 'fare_zone.deleted', 'fare_zone', p_id::text, jsonb_build_object('name', v_name));
end;
$$;

revoke execute on function public.admin_delete_zone(uuid) from public, anon;
grant execute on function public.admin_delete_zone(uuid) to authenticated;
