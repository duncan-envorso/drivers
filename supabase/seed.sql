-- Sample data for local development only (`npx supabase db reset` loads it).
-- Not applied to production: draw real zones in the dashboard under Fares.
--
-- Two rough boxes, one around Mitchells Plain and one around Khayelitsha, so
-- the apps have something to quote against. The prices are placeholders.
insert into public.fare_zones (name, area) values
  ('Mitchells Plain (sample)', extensions.st_multi(extensions.st_setsrid(extensions.st_geomfromgeojson(
    '{"type":"Polygon","coordinates":[[[18.56,-34.07],[18.65,-34.07],[18.65,-34.02],[18.56,-34.02],[18.56,-34.07]]]}'), 4326))::extensions.geography),
  ('Khayelitsha (sample)', extensions.st_multi(extensions.st_setsrid(extensions.st_geomfromgeojson(
    '{"type":"Polygon","coordinates":[[[18.65,-34.07],[18.72,-34.07],[18.72,-34.02],[18.65,-34.02],[18.65,-34.07]]]}'), 4326))::extensions.geography);

insert into public.fare_rules (from_zone, to_zone, price_cents)
select a.id, b.id, case when a.id = b.id then 2500 else 4000 end
from public.fare_zones a cross join public.fare_zones b;
