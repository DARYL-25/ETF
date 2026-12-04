## Data refresh report, 04 Dec 2026 17:21 UTC

**3 job(s) and 3 source(s) need attention.**

### Needs attention

- **Daily prices**: failure on Fri 04 Dec ([run](https://github.com/DARYL-25/ETF/actions/runs/47278376320))
  - Failed step: Load into the live database, when one is configured
  - `at parseErrorMessage (/home/runner/work/ETF/ETF/node_modules/pg-protocol/src/parser.ts:395:9)`
  - `severity: 'FATAL',`
  - `##[error]Process completed with exit code 1.`
  - Why: Supabase refused the connection for a moment. The sync now retries five times.
- **Weekly ETF list**: failure on Mon 30 Nov ([run](https://github.com/DARYL-25/ETF/actions/runs/46448730510))
  - Failed step: Run python scripts/universe/merge.py
  - `Traceback (most recent call last):`
  - `KeyError: 'ticker'`
  - `##[error]Process completed with exit code 1.`
  - Why: A file changed shape or a column is missing: the script needs a fix.
- **Sync live database**: cancelled on Wed 02 Dec ([run](https://github.com/DARYL-25/ETF/actions/runs/46978893731))
- **Shanghai Stock Exchange composition files**: failed (last refreshed Sun 29 Nov)
  - 510010: HTTPError: HTTP Error 403: Forbidden; 510020: HTTPError: HTTP Error 403: Forbidden; 510030: HTTPError: HTTP Error 403: Forbidden
  - Why: The source refused our requests (HTTP 403). It may block cloud servers or need a different day; it is retried on the next run.
- **NSE India ETF list**: failed (last refreshed Thu 05 Nov)
  - TimeoutError: The read operation timed out
  - Why: The source did not answer in time. Usually temporary.
- **Shenzhen Stock Exchange ETF list**: failed (last refreshed Wed 02 Dec)
  - URLError: <urlopen error [Errno 104] Connection reset by peer>
  - Why: The source dropped the connection. Usually temporary; retried on the next run.

### Jobs

| Job | Last run | Result |
|---|---|---|
| Daily prices | Fri 04 Dec | [failure](https://github.com/DARYL-25/ETF/actions/runs/47278376320) |
| SEC holdings filings (daily) | Fri 04 Dec | [success](https://github.com/DARYL-25/ETF/actions/runs/47375901298) |
| Weekly holdings | Sun 29 Nov | [success](https://github.com/DARYL-25/ETF/actions/runs/46280594182) |
| Weekly ETF list | Mon 30 Nov | [failure](https://github.com/DARYL-25/ETF/actions/runs/46448730510) |
| Monthly issuer factsheets | Mon 23 Nov | [success](https://github.com/DARYL-25/ETF/actions/runs/45198952595) |
| Monthly ETF details | — | never ran |
| SEC fund filings (N-PORT) | Fri 04 Dec | [success](https://github.com/DARYL-25/ETF/actions/runs/47283657873) |
| Fund availability | Wed 02 Dec | [success](https://github.com/DARYL-25/ETF/actions/runs/46978893660) |
| Quarterly SEC fees | — | never ran |
| Sync live database | Wed 02 Dec | [cancelled](https://github.com/DARYL-25/ETF/actions/runs/46978893731) |

### Sources

| Source | Refreshed | Status | Detail |
|---|---|---|---|
| ESMA FIRDS register | Wed 02 Dec | ok | 112877 rows |
| FCA FIRDS register | Wed 02 Dec | ok | 191339 rows |
| Nasdaq Trader symbol directory | Wed 02 Dec | ok | 5839 rows |
| GLEIF LEI records | Wed 02 Dec | ok | 6973 rows |
| OpenFIGI mapping | Wed 02 Dec | ok |  |
| SEC Form N-PORT filings (EDGAR) | Fri 04 Dec | ok | 4035 funds, positions dated 31 May to 31 Oct 2026 |
| SEC Form N-PORT data sets | Fri 04 Dec | ok |  |
| SEC prospectus risk/return data sets | Sun 15 Nov | ok |  |
| SEC financial statement data sets | Fri 04 Dec | ok |  |
| State Street holdings files | Sun 29 Nov | ok | 184 funds read, 2 failed; 313 funds, positions dated 30 Aug to 27 Nov 2026 |
| ARK Invest holdings files | Sun 29 Nov | ok | 7 funds read, 0 failed; 7 funds, positions dated 02 Jan to 27 Nov 2026 |
| Global X holdings files | Sun 29 Nov | ok | 115 funds read, 2 failed; 115 funds, positions dated 27 Nov to 27 Nov 2026 |
| KraneShares holdings files | Sun 29 Nov | ok | 28 funds read, 0 failed; 28 funds, positions dated 27 Nov to 27 Nov 2026 |
| Direxion holdings files | Sun 29 Nov | ok | 20 funds read, 114 failed; 26 funds, positions dated 13 Nov to 27 Nov 2026. Leveraged funds built on swaps publish no holdings file; they are left out on purpose. |
| Betashares holdings files | Sun 29 Nov | ok | 101 funds read, 9 failed; 101 funds, positions dated 26 Nov to 26 Nov 2026 |
| Shanghai Stock Exchange composition files | Sun 29 Nov | failed | 0 funds read, 15 failed; 920 funds, positions dated 12 Nov to 27 Nov 2026 |
| Issuer fund lists (iShares, State Street, Amundi, SPDR Europe) | Fri 04 Dec | ok |  |
| Issuer NAVs and exchange closes | Fri 04 Dec | ok |  |
| ECB reference rates | Fri 04 Dec | ok | 29 rows |
| Issuer factsheets (iShares, HSBC, Amundi and others) | Mon 23 Nov | ok |  |
| ESMA and FINMA registers, Euronext PEA lists | Wed 02 Dec | ok |  |
| NSE India ETF list | Thu 05 Nov | failed | 359 rows |
| Shenzhen Stock Exchange ETF list | Wed 02 Dec | failed |  |

### Not collected (by design)

- iShares holdings files (Europe): Needs accepting the site's terms; not automated. Route: data agreement with BlackRock or a licensed feed.
- Vanguard holdings (Europe): Terms gate. Owner-downloaded files can be imported (scripts/universe/import_issuer_files.py).
- Xtrackers holdings: Terms gate. Route: DWS data agreement.
- Amundi holdings: Terms gate; factsheet top-10 holdings are collected instead.
- Invesco holdings (Europe): Documented download addresses redirect; access not verified.

_Generated by scripts/ops/refresh_report.py from the jobs' logs and reports. No AI model involved._
