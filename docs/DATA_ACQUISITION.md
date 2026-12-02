# Data acquisition: how the blueprint maps to this repository

This document answers the *ETF Intelligence Data Acquisition Blueprint* (2 December 2026) section by section: what is in place, how it fits the existing system, and what is blocked or still to do. It is kept current with the code; the machine-readable list of sources, their rights and their expected freshness is [`data/sources.json`](../data/sources.json).

## 1. Architecture: adapted, not rewritten

The blueprint suggests Python + FastAPI + self-hosted PostgreSQL + S3. The platform already runs on a stack that covers the same roles at no extra cost, so it is kept (blueprint section 16, point 18: "do not rewrite without need"):

| Blueprint layer | Here |
|---|---|
| Connectors (Python) | `scripts/universe/*.py`, one function or script per source |
| Orchestration (cron) | GitHub Actions schedules (`.github/workflows/`), one shared `data` lock so jobs never write at once |
| Processing, validation | the same scripts, plus `classify.py` (sectors) and `merge.py` (identifiers, asset class) |
| PostgreSQL | Supabase Postgres, loaded by `scripts/sync-db.ts` with migrations in `supabase/migrations/` |
| Object storage for raw files | GitHub Releases (`holdings-archive-YYYY`), free; SEC filings stay in EDGAR, a permanent public archive |
| API | Next.js route handlers under `src/app/api/v1/`, read by the site |
| Monitoring and alerts | `refresh-report.yml`: a report after every cycle, posted where GitHub notifies the owner |

Running cost of the data layer today: GitHub Actions minutes and Supabase within their current plans, no paid data. No service was subscribed for this work.

## 2. Data model (blueprint 8.2)

| Blueprint table | Table here | Notes |
|---|---|---|
| funds, share_classes, listings, issuers | `funds`, `share_classes`, `listings`, `issuers`, plus `universe_etfs` for the wide list | One row per share class (ISIN); tickers belong to listings. Merges only on ISIN or exact identifier; US tickers without ISIN stay keyed by venue + ticker rather than guessed |
| fund_facts | `universe_details`, `share_class_fees`, `metric_observations` | TER and OCF kept as distinct fee types with their source label |
| holdings, holding_snapshots | `holdings` (latest per fund), `holdings_summary` (provenance), `holding_snapshots` (every composition collected) | See section 3 |
| market_prices, nav_history | `universe_prices` (kind = `nav` or exchange `close`), `fund_prices` | NAV and market price are separate kinds; nothing is labelled live |
| fund_aum | `universe_details` (size and its date), N-PORT net assets in `sec_nport.csv.gz` | |
| indices, fund_benchmarks | `indices`, `fund_index_relationships` | Index names only; levels and constituents need a licence |
| security_master | `data/universe/company_sectors.csv.gz` (company -> sector, SIC code, CIK) | Built by `classify.py` from SEC data |
| data_sources | `data/sources.json` (all sources, rights, cadence) and the `data_sources` table | |
| ingestion_logs | `data_update_logs`, also exposed as the view `ingestion_logs` | One row per job and per source after each refresh |

## 3. Holdings: provenance, status, immutable history

- **Provenance on every fund's holdings** (blueprint 8.3), in `holdings_summary` and the summary files: effective date (`as_of`), `published_at` (the SEC filing date; issuers rarely state one, so it stays empty rather than guessed), `retrieved_at` (UTC), `frequency`, `data_status`, `raw_sha256` of the file as downloaded, `is_estimated` (always false).
- **Status** (blueprint 3.2): `official_daily` for a source that publishes each business day and a file at most 7 days old; `official_delayed` for official disclosures with a lag (SEC N-PORT: positions at quarter end, public about 60 days later). The ETF page shows the label, the effective date, the publication date and the delay. **We never estimate holdings and never rebuild them from an index**; a fund without a file shows none.
- **Immutable snapshots** (3.1 steps 8-9, 13): `data/holdings/snapshots.csv.gz` is append-only, one row per fund and distinct content (effective date + SHA-256 of the normalised rows). Re-running a job adds nothing (idempotent; tested). Each run's new snapshots and the raw issuer files are attached to the year's GitHub Release, named in the `archive` column, so any past composition can be retrieved. History started on 2 December 2026 with 5,515 snapshots.
- **Shared portfolios**: share classes of one fund are attached to the same holdings file rather than counted as separate portfolios (iShares and SSGA loaders do this).
- **Weights are checked, not forced**: a file is refused if its weights sum outside 50-250%; weights are never rescaled to 100%.
- **Physical vs economic exposure** (3.3): holdings rows carry an asset class, and N-PORT derivative positions keep their own category. Synthetic ETFs' swap exposure is not reconstructed; a separate economic-exposure view is not built yet.

## 4. Sources and connectors: what actually works

Tested against the real source from GitHub Actions (the runs are linked in the refresh reports):

| Area | Working | Blocked or pending |
|---|---|---|
| Reference data | ESMA and FCA FIRDS, Nasdaq Trader, GLEIF, OpenFIGI, HKEX, JPX, SSE, TWSE, TSX, SGX, ASX lists | NSE India (timeouts and 403 from cloud IPs), Shenzhen (connection reset), KRX (refused; Naver used instead) |
| US holdings | SEC N-PORT filings daily, N-PORT data sets monthly; State Street, ARK, Global X, KraneShares, Direxion files | iShares US and Vanguard US files are served behind a gate; N-PORT covers them with a lag |
| European holdings | State Street (SPDR Europe) | iShares, Xtrackers, Amundi, Vanguard and Invesco serve holdings only after a visitor accepts terms: not automated. Factsheet top-10 holdings are collected instead |
| Other holdings | Betashares (Australia); Shanghai Stock Exchange files | Shanghai refused requests from GitHub on 29 Nov; retried every Wednesday |
| Fees, size, NAV | iShares, State Street, Amundi, SPDR Europe product data daily; factsheets monthly; SEC prospectus data quarterly | Xtrackers, Vanguard, Invesco lists come from files the owner downloads |
| FX | ECB reference rates | |
| Market prices | Exchange closes published as open data | Licensed EOD and live prices wait for a data agreement (blueprint 4, 10.1) |

Per-source reuse rights are in `data/sources.json`. Several issuer terms have not been reviewed for commercial reuse: this needs a lawyer before charging users.

## 5. Fixed income

2,750 fixed income ETFs are classified (from 2,183 before 2 December): names now catch TIPS, inflation-linked, mortgage-backed, securitised, CLO, municipal, credit, floating rate, senior loans and French, German, Italian and Spanish bond terms, while leaving out mixed and equity-income funds. Bond holdings carry their N-PORT issuer type (government, corporate, municipal, securitised). European bond ETFs mostly lack holdings for the reason in section 4.

## 6. Schedule (blueprint 9)

| UTC | Job |
|---|---|
| Mon 04:17 | Weekly ETF list (registers, exchange lists, OpenFIGI, GLEIF) |
| Tue-Sat 05:23 | Daily prices: issuer NAVs, sizes, fees, FX; then the live database |
| Daily 07:43 | SEC holdings filings; sectors; live database when holdings changed |
| Sun 06:37, Wed 02:17 | Weekly holdings (Wednesday: Shanghai only, on a trading day) |
| Monthly | Factsheets (12th), fund details (8th), N-PORT data sets (3rd), availability (15th) |
| Quarterly | SEC fees |
| Daily 08:31 | Data refresh report; and an alert right after any failed job |

Checking a source more often does not make its data newer: N-PORT holdings stay about 60 days behind however often we look.

## 7. The refresh report

`scripts/ops/refresh_report.py`, run by `refresh-report.yml`, uses no AI model. Every morning it:

1. reads each data job's latest run, its failed steps and the error lines of its log;
2. reads each job's own report for per-source results;
3. compares every source's last refresh and the age of its data with the limits in `data/sources.json`;
4. explains common failures (403, timeouts, a changed file layout, the database pooler) in plain words;
5. posts the result as a comment on the **Data refresh reports** issue (GitHub emails it and pushes it to the GitHub app), adds it to the run summary, saves `data/runs/latest.md`, appends `data/runs/log.csv.gz` (kept 400 days) and writes rows to `data_update_logs`.

A short alert is posted right after any data job fails.

## 8. Still to do (blueprint order)

1. A licence or data agreement for European issuer holdings (iShares, Amundi, DWS/Xtrackers, Vanguard, Invesco): the main coverage gap. Questions to ask are in blueprint section 14.
2. A separate economic-exposure view for synthetic ETFs.
3. Licensed EOD prices once rights are clear; iNAV later.
4. Tracking difference from issuer-published figures (index levels need a licence).
5. Industry level (not only sector) in the security master.
6. Legal review of each source's reuse terms before paid plans.
