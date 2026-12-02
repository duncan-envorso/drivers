-- A monthly count of Google Places calls, so address search never goes past
-- Google's free allowance. Only the dashboard's server (service role) uses it.

create table public.google_usage (
  month date not null,
  kind text not null check (kind in ('autocomplete', 'details')),
  calls integer not null default 0,
  primary key (month, kind)
);
alter table public.google_usage enable row level security;
revoke all on public.google_usage from anon, authenticated;

-- Counts one call and returns true, or returns false once this month's cap
-- is reached (the call should then not be made). Months follow Google's
-- billing, which runs on Pacific time; UTC is close enough with a margin.
create function public.use_google_quota(p_kind text, p_cap integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_calls integer;
begin
  insert into public.google_usage as u (month, kind, calls)
  values (date_trunc('month', now() at time zone 'utc')::date, p_kind, 1)
  on conflict (month, kind) do update set calls = u.calls + 1
    where u.calls < p_cap
  returning calls into v_calls;
  return v_calls is not null and v_calls <= p_cap;
end;
$$;

revoke all on function public.use_google_quota(text, integer) from public, anon, authenticated;
grant execute on function public.use_google_quota(text, integer) to service_role;
