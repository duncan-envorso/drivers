-- The Google Places monthly cap.
\set QUIET on
\set ON_ERROR_STOP 1
set client_min_messages = notice;

select test.eq(public.use_google_quota('details', 2), true, 'first call is allowed');
select test.eq(public.use_google_quota('details', 2), true, 'second call is allowed');
select test.eq(public.use_google_quota('details', 2), false, 'the cap stops the third');
select test.eq(public.use_google_quota('autocomplete', 2), true, 'each kind has its own count');
select test.eq((select calls from public.google_usage where kind = 'details'), 2, 'refused calls are not counted');
select test.as_user('e1000000-0000-0000-0000-000000000001');
select test.fails($$select public.use_google_quota('details', 100)$$, 'permission denied', 'apps cannot use the quota');
select test.fails($$select * from public.google_usage$$, 'permission denied', 'apps cannot read usage');
select test.as_postgres();
