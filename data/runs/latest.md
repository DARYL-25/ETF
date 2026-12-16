## Data refresh report, 16 Dec 2026 19:05 UTC

**3 job(s) and 8 source(s) need attention.**

### Needs attention

- **Daily prices**: failure on Wed 16 Dec ([run](https://github.com/DARYL-25/ETF/actions/runs/49841093666))
  - Failed step: Load into the live database, when one is configured
  - `at parseErrorMessage (/home/runner/work/ETF/ETF/node_modules/pg-protocol/src/parser.ts:395:9)`
  - `severity: 'FATAL',`
  - `##[error]Process completed with exit code 1.`
  - Why: Supabase refused the connection for a moment. The sync now retries five times.
- **Monthly issuer factsheets**: failure on Sat 12 Dec ([run](https://github.com/DARYL-25/ETF/actions/runs/49017591797))
  - Failed step: Load into the live database, when one is configured
  - `error: deadlock detected`
  - `severity: 'ERROR',`
  - `##[error]Process completed with exit code 1.`
  - Why: The source did not answer in time. Usually temporary.
- **Sync live database**: cancelled on Wed 02 Dec ([run](https://github.com/DARYL-25/ETF/actions/runs/46978893731))
- **State Street holdings files**: unknown (last refreshed Wed 16 Dec)
  - The job's report has no entry for this source (it was not run).
- **ARK Invest holdings files**: unknown (last refreshed Wed 16 Dec)
  - The job's report has no entry for this source (it was not run).
- **Global X holdings files**: unknown (last refreshed Wed 16 Dec)
  - The job's report has no entry for this source (it was not run).
- **KraneShares holdings files**: unknown (last refreshed Wed 16 Dec)
  - The job's report has no entry for this source (it was not run).
- **Direxion holdings files**: unknown (last refreshed Wed 16 Dec)
  - The job's report has no entry for this source (it was not run).
- **Betashares holdings files**: unknown (last refreshed Wed 16 Dec)
  - The job's report has no entry for this source (it was not run).
- **NSE India ETF list**: failed (last refreshed Thu 05 Nov)
  - TimeoutError: The read operation timed out
  - Why: The source did not answer in time. Usually temporary.
- **Shenzhen Stock Exchange ETF list**: failed (last refreshed Mon 14 Dec)
  - URLError: <urlopen error [Errno 104] Connection reset by peer>
  - Why: The source dropped the connection. Usually temporary; retried on the next run.

### Jobs

| Job | Last run | Result |
|---|---|---|
| Daily prices | Wed 16 Dec | [failure](https://github.com/DARYL-25/ETF/actions/runs/49841093666) |
| SEC holdings filings (daily) | Wed 16 Dec | [success](https://github.com/DARYL-25/ETF/actions/runs/49871348828) |
| Weekly holdings | Wed 16 Dec | [success](https://github.com/DARYL-25/ETF/actions/runs/49808604047) |
| Weekly ETF list | Mon 14 Dec | [success](https://github.com/DARYL-25/ETF/actions/runs/49388473237) |
| Monthly issuer factsheets | Sat 12 Dec | [failure](https://github.com/DARYL-25/ETF/actions/runs/49017591797) |
| Monthly ETF details | Tue 08 Dec | [success](https://github.com/DARYL-25/ETF/actions/runs/48115248200) |
| SEC fund filings (N-PORT) | Fri 04 Dec | [success](https://github.com/DARYL-25/ETF/actions/runs/47283657873) |
| Fund availability | Tue 15 Dec | [success](https://github.com/DARYL-25/ETF/actions/runs/49676642388) |
| Quarterly SEC fees | — | never ran |
| Sync live database | Wed 02 Dec | [cancelled](https://github.com/DARYL-25/ETF/actions/runs/46978893731) |

### Sources

| Source | Refreshed | Status | Detail |
|---|---|---|---|
| ESMA FIRDS register | Mon 14 Dec | ok | 113788 rows |
| FCA FIRDS register | Mon 14 Dec | ok | 192434 rows |
| Nasdaq Trader symbol directory | Mon 14 Dec | ok | 5878 rows |
| GLEIF LEI records | Mon 14 Dec | ok | 7024 rows |
| OpenFIGI mapping | Mon 14 Dec | ok |  |
| SEC Form N-PORT filings (EDGAR) | Wed 16 Dec | ok | 4037 funds, positions dated 31 May to 31 Oct 2026 |
| SEC Form N-PORT data sets | Fri 04 Dec | ok |  |
| SEC prospectus risk/return data sets | Sun 15 Nov | ok |  |
| SEC financial statement data sets | Wed 16 Dec | ok |  |
| State Street holdings files | Wed 16 Dec | unknown | 317 funds, positions dated 30 Aug to 11 Dec 2026 |
| ARK Invest holdings files | Wed 16 Dec | unknown | 7 funds, positions dated 02 Jan to 11 Dec 2026 |
| Global X holdings files | Wed 16 Dec | unknown | 118 funds, positions dated 04 Dec to 11 Dec 2026 |
| KraneShares holdings files | Wed 16 Dec | unknown | 28 funds, positions dated 11 Dec to 11 Dec 2026 |
| Direxion holdings files | Wed 16 Dec | unknown | 31 funds, positions dated 16 Nov to 11 Dec 2026 |
| Betashares holdings files | Wed 16 Dec | unknown | 101 funds, positions dated 10 Dec to 11 Dec 2026 |
| Shanghai Stock Exchange composition files | Wed 16 Dec | ok | 943 funds read, 25 failed; 945 funds, positions dated 12 Nov to 16 Dec 2026 |
| Issuer fund lists (iShares, State Street, Amundi, SPDR Europe) | Wed 16 Dec | ok |  |
| Issuer NAVs and exchange closes | Wed 16 Dec | ok |  |
| ECB reference rates | Wed 16 Dec | ok | 29 rows |
| Issuer factsheets (iShares, HSBC, Amundi and others) | Sat 12 Dec | ok |  |
| ESMA and FINMA registers, Euronext PEA lists | Tue 15 Dec | ok |  |
| NSE India ETF list | Thu 05 Nov | failed | 359 rows |
| Shenzhen Stock Exchange ETF list | Mon 14 Dec | failed |  |

### Not collected (by design)

- iShares holdings files (Europe): Needs accepting the site's terms; not automated. Route: data agreement with BlackRock or a licensed feed.
- Vanguard holdings (Europe): Terms gate. Owner-downloaded files can be imported (scripts/universe/import_issuer_files.py).
- Xtrackers holdings: Terms gate. Route: DWS data agreement.
- Amundi holdings: Terms gate; factsheet top-10 holdings are collected instead.
- Invesco holdings (Europe): Documented download addresses redirect; access not verified.

_Generated by scripts/ops/refresh_report.py from the jobs' logs and reports. No AI model involved._
