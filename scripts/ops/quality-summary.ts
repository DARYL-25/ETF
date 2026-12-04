// What the data checks found at the last load, for the daily refresh report.
//   SYNC_DATABASE_URL=postgres://... npx tsx scripts/ops/quality-summary.ts  ->  data/runs/quality.json
// The checks themselves run inside every load (src/lib/db/quality-sql.ts); this only reads their results.
import { mkdirSync, writeFileSync } from "node:fs";
import { Client } from "pg";

const url = process.env.SYNC_DATABASE_URL;
if (!url) { console.log("No SYNC_DATABASE_URL, skipped."); process.exit(0); }
const db = new Client({ connectionString: url, application_name: "etf-quality-summary" });
await db.connect();
try {
  const { rows: counts } = await db.query<{ check_id: string; severity: string; n: number }>(
    "select check_id, severity, count(*)::int as n from public.data_quality_flags group by 1, 2 order by 2, 3 desc");
  const { rows: examples } = await db.query<{ etf_key: string; name: string | null; severity: string; detail: string }>(
    `select f.etf_key, u.name, f.severity, f.detail from public.data_quality_flags f left join public.universe_etfs u using (etf_key)
     where f.check_id not like 'synthetic%' order by f.severity, f.check_id, f.etf_key limit 40`);
  const { rows: [cov] } = await db.query<{ funds: number; country_ok: number; sector_ok: number }>(
    `select count(*)::int as funds, count(*) filter (where country_coverage_pct >= 50)::int as country_ok, count(*) filter (where sector_coverage_pct >= 50)::int as sector_ok
     from public.holdings_summary`);
  mkdirSync("data/runs", { recursive: true });
  writeFileSync("data/runs/quality.json", JSON.stringify({ counts, examples, coverage: cov }, null, 1));
  console.log(JSON.stringify({ counts, coverage: cov }));
} finally {
  await db.end();
}
