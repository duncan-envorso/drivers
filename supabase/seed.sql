-- Sample data for local development only (`npx supabase db reset` loads it).
-- Not applied to production: draw real zones in the dashboard under Fares.
--
-- Two rough boxes, one around Mitchells Plain and one around Khayelitsha, so
-- the apps have somewhere to book.
insert into public.fare_zones (name, area) values
  ('Mitchells Plain (sample)', extensions.st_multi(extensions.st_setsrid(extensions.st_geomfromgeojson(
    '{"type":"Polygon","coordinates":[[[18.56,-34.07],[18.65,-34.07],[18.65,-34.02],[18.56,-34.02],[18.56,-34.07]]]}'), 4326))::extensions.geography),
  ('Khayelitsha (sample)', extensions.st_multi(extensions.st_setsrid(extensions.st_geomfromgeojson(
    '{"type":"Polygon","coordinates":[[[18.65,-34.07],[18.72,-34.07],[18.72,-34.02],[18.65,-34.02],[18.65,-34.07]]]}'), 4326))::extensions.geography);

-- Pricing comes from the default in fare_settings (base fare, rate per km and
-- minimum). Khayelitsha gets a lower rate to show a zone's own pricing.
update public.fare_zones set per_km_cents = 400 where name = 'Khayelitsha (sample)';
