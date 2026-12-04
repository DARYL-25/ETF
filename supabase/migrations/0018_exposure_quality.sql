-- Holdings carry their identifier and where each country and sector came from; each fund's country and sector
-- split is precomputed with honest "Other" and "Not classified" slices; data quality findings are kept so the site
-- can hold back what failed a check.

alter table public.holdings
  add column if not exists isin            text,
  add column if not exists country_source  text,
  add column if not exists sector_source   text;

alter table public.holdings_summary
  add column if not exists country_coverage_pct double precision,
  add column if not exists sector_coverage_pct  double precision,
  add column if not exists us_pct               double precision,
  add column if not exists tech_pct             double precision;

-- Shares of a fund's invested holdings (cash and derivatives left out), summing to 100 per fund and dimension.
create table if not exists public.holdings_exposure (
  etf_key    text not null references public.universe_etfs (etf_key) on delete cascade,
  dimension  text not null check (dimension in ('country', 'sector')),
  label      text not null,
  weight_pct double precision not null,
  primary key (etf_key, dimension, label)
);

-- One row per failed check, written by scripts/ops/quality.py.
create table if not exists public.data_quality_flags (
  etf_key    text not null,
  check_id   text not null,
  severity   text not null check (severity in ('block', 'warn')),
  field      text not null,
  detail     text not null,
  found_on   date not null,
  primary key (etf_key, check_id)
);

do $$
declare t text;
begin
  foreach t in array array['holdings_exposure', 'data_quality_flags'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "public read" on public.%I', t);
    execute format('create policy "public read" on public.%I for select to anon, authenticated using (true)', t);
    execute format('grant select on public.%I to anon, authenticated', t);
    if exists (select 1 from pg_roles where rolname = 'etf_web') then
      execute format('grant select on public.%I to etf_web', t);
    end if;
  end loop;
end $$;
