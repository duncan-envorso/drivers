-- Pickup search only suggests places inside the zones we pick up in. The
-- dashboard's /api/places and the WhatsApp chat read the active zones'
-- outlines through this; the rider app reads them to keep recent and saved
-- places that are outside out of the pickup list. Drop-off search is not limited.
create function public.pickup_areas() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(extensions.st_asgeojson(z.area, 5)::jsonb order by z.name), '[]'::jsonb)
  from public.fare_zones z
  where z.active;
$$;

revoke all on function public.pickup_areas() from public, anon;
grant execute on function public.pickup_areas() to authenticated, service_role;
