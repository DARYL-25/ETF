-- Provenance and freshness for holdings, immutable snapshot index, and a richer ingestion log
-- (Data Acquisition Blueprint, sections 3.1, 3.2, 8.2 and 8.3).

-- Each fund's latest holdings: when they were published and retrieved, how often the source publishes,
-- their freshness status, and the hash of the file they came from. We never estimate holdings.
alter table public.holdings_summary
  add column if not exists published_at  date,
  add column if not exists retrieved_at  timestamptz,
  add column if not exists frequency     text,
  add column if not exists data_status   text check (data_status in ('official_daily', 'official_delayed')),
  add column if not exists raw_sha256    text,
  add column if not exists is_estimated  boolean not null default false;

-- One row per distinct composition we have collected (append-only in data/holdings/snapshots.csv.gz).
-- The rows of each snapshot are kept in the GitHub Release named in `archive`.
create table if not exists public.holding_snapshots (
  etf_key         text not null,
  effective_date  date,
  source          text not null,
  source_url      text,
  published_at    date,
  retrieved_at    timestamptz,
  frequency       text,
  data_status     text,
  n_rows          integer not null,
  content_sha256  text not null,
  raw_sha256      text,
  archive         text,
  primary key (etf_key, content_sha256)
);
alter table public.holding_snapshots enable row level security;
drop policy if exists "public read" on public.holding_snapshots;
create policy "public read" on public.holding_snapshots for select to anon, authenticated using (true);
grant select on public.holding_snapshots to anon, authenticated;
create index if not exists holding_snapshots_key_date on public.holding_snapshots (etf_key, effective_date desc);

-- The run log: one row per source per run, written after each refresh by scripts/ops/refresh_report.py.
alter table public.data_update_logs
  add column if not exists source       text,
  add column if not exists status       text check (status in ('ok', 'partial', 'failed', 'stale', 'skipped')),
  add column if not exists finished_at  timestamptz,
  add column if not exists rows_failed  integer,
  add column if not exists error        text,
  add column if not exists reason       text,
  add column if not exists run_url      text;

-- The blueprint's name for the same table.
create or replace view public.ingestion_logs with (security_invoker = true) as
  select id, job, source, status, started_at, finished_at, rows_added, rows_failed, error, reason, detail, run_url
  from public.data_update_logs;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'etf_web') then
    grant select on public.holding_snapshots to etf_web;
  end if;
end $$;
