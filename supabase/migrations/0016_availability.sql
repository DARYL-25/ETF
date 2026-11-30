-- Where each fund may be offered to retail investors, and which tax-advantaged accounts can hold it.
-- Filled by scripts/universe/availability.py from public registers:
--   ESMA's register of cross-border marketing notifications for UCITS (EU and EEA countries),
--   FINMA's list of foreign funds approved for non-qualified investors in Switzerland,
--   Euronext's fund pages, which say whether a fund listed in Paris is eligible for a French PEA.

create table if not exists public.fund_registrations (
  isin text not null,
  country text not null,
  source text not null,
  as_of date,
  primary key (isin, country)
);

create table if not exists public.account_eligibility (
  isin text not null,
  account text not null,
  eligible boolean not null,
  source text not null,
  source_url text,
  as_of date,
  primary key (isin, account)
);

alter table public.fund_registrations enable row level security;
alter table public.account_eligibility enable row level security;
create policy "Registrations are public" on public.fund_registrations for select to anon, authenticated using (true);
create policy "Account eligibility is public" on public.account_eligibility for select to anon, authenticated using (true);
grant select on public.fund_registrations to anon, authenticated;
grant select on public.account_eligibility to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'etf_web') then
    grant select on public.fund_registrations to etf_web;
    grant select on public.account_eligibility to etf_web;
  end if;
end $$;
