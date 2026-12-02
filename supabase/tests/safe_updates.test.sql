-- Supabase runs API requests with pg-safeupdate, which refuses an UPDATE or
-- DELETE without a WHERE clause. Every statement in our functions needs one.
\set QUIET on
\set ON_ERROR_STOP 1
set client_min_messages = notice;

do $$
declare
  r record;
begin
  for r in
    select p.proname, trim(regexp_replace(s, '\s+', ' ', 'g')) as stmt
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace,
         regexp_split_to_table(p.prosrc, ';') as s
    where n.nspname = 'public'
      and s ~* '(^|\s)(update\s+public\.\w+\s+set|delete\s+from\s+public\.\w+)\M'
      and s !~* '\mwhere\M'
  loop
    raise exception 'FAIL %() has an UPDATE or DELETE without WHERE: %', r.proname, left(r.stmt, 120);
  end loop;
  raise notice 'ok - every UPDATE and DELETE in a function has a WHERE clause';
end;
$$;
