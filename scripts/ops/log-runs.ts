// Writes the latest refresh report (data/runs/latest.json) to the data_update_logs table, one row per job and
// per source, so the run history is queryable (Data Acquisition Blueprint 8.2, ingestion_logs).
// Needs migration 0017 (the status, source, error, reason and run_url columns).
import { readFileSync } from "node:fs";
import { Client } from "pg";

type Job = { workflow: string; result?: string; started?: string; url?: string; errors?: string[]; failed_steps?: string[]; overdue?: boolean };
type Source = { source: string; status: string; reason?: string; detail?: string; refreshed?: string };
const report = JSON.parse(readFileSync("data/runs/latest.json", "utf8")) as { checked_at: string; jobs: Job[]; sources: Source[] };
const jobStatus = (r?: string, overdue?: boolean) => (overdue ? "stale" : r === "success" ? "ok" : r === "skipped" || r === "never ran" || !r ? "skipped" : "failed");
const sourceStatus = (s: string) => (["ok", "partial", "failed", "stale"].includes(s) ? s : "skipped");

const db = new Client({ connectionString: process.env.SYNC_DATABASE_URL });
await db.connect();
try {
  let n = 0;
  for (const j of report.jobs) {
    await db.query(
      "insert into public.data_update_logs (job, source, status, started_at, finished_at, error, reason, run_url, detail) values ($1, null, $2, coalesce($3::timestamptz, now()), $4::timestamptz, $5, $6, $7, 'refresh report')",
      [j.workflow, jobStatus(j.result, j.overdue), j.started ?? null, report.checked_at, (j.errors ?? []).join(" | ").slice(0, 1000) || null, (j.failed_steps ?? []).join(", ") || null, j.url ?? null],
    );
    n++;
  }
  for (const s of report.sources.filter((x) => x.status !== "blocked")) {
    await db.query(
      "insert into public.data_update_logs (job, source, status, started_at, finished_at, reason, detail) values ('refresh-report', $1, $2, $3::timestamptz, $3::timestamptz, $4, $5)",
      [s.source, sourceStatus(s.status), report.checked_at, s.reason || null, s.detail || null],
    );
    n++;
  }
  console.log(`Logged ${n} rows to data_update_logs.`);
} finally {
  await db.end();
}
