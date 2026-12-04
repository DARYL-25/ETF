// Loads the public ETF data into a real Postgres database (Supabase in production).
//   SYNC_DATABASE_URL=postgres://... npx tsx scripts/sync-db.ts
//
// How it stays light on a small database, and never leaves the site half-loaded:
//   1. Applies any migration not yet applied.
//   2. If the data is identical to the last load (same fingerprint), stops there.
//   3. Loads everything into a private "staging" schema. The live tables are not locked, so the site
//      keeps reading the old data at full speed while this runs.
//   4. Copies staging into the live tables in one short transaction, so readers see either the old data
//      or the new data, never a mix. Waits at most 20 s for a lock and gives up rather than queue behind readers.
//   5. Refreshes table statistics, drops staging, and asks the site to drop its cached answers.
// User tables are never touched.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { PUBLIC_DATA_TABLES, buildSeedStatements } from "../src/lib/db/seed-sql";

const url = process.env.SYNC_DATABASE_URL;
if (!url) throw new Error("Set SYNC_DATABASE_URL to the database connection string.");
const root = process.cwd();

// The pooler sometimes refuses a connection for a moment ("connection to database not available"):
// try five times, waiting 15 s, 30 s, 60 s and 120 s, before failing the job.
async function connect(): Promise<Client> {
  for (let attempt = 1; ; attempt++) {
    const client = new Client({ connectionString: url, application_name: "etf-sync" });
    try { await client.connect(); return client; } catch (e) {
      await client.end().catch(() => {});
      if (attempt >= 5) throw e;
      const wait = 15_000 * 2 ** (attempt - 1);
      console.warn(`Database connection failed (${(e as Error).message}); retrying in ${wait / 1000} s`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}
const db = await connect();
await db.query("set statement_timeout = 0");

// Created once by the owner. A loader role without schema rights can run this script after that.
const { rows: [tracking] } = await db.query<{ t: string | null }>("select to_regclass('public.applied_migrations')::text as t");
if (!tracking.t) {
  await db.query("create table public.applied_migrations (name text primary key, applied_at timestamptz not null default now())");
  await db.query("alter table public.applied_migrations enable row level security");
}
const done = new Set((await db.query<{ name: string }>("select name from public.applied_migrations")).rows.map((r) => r.name));
const dir = join(root, "supabase/migrations");
for (const name of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
  if (done.has(name)) continue;
  await db.query("begin");
  try {
    await db.query("set local lock_timeout = '30s'");
    await db.query(readFileSync(join(dir, name), "utf8"));
    await db.query("insert into public.applied_migrations (name) values ($1)", [name]);
    await db.query("commit");
    console.log("Applied", name);
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}

const statements = buildSeedStatements(root).filter((s) => s !== "begin;" && s !== "commit;" && !s.startsWith("--"));
const fingerprint = createHash("sha256").update(statements.join("\n")).digest("hex");
const force = process.env.SYNC_FORCE === "1";
const { rows: [last] } = await db.query<{ detail: string | null }>(
  "select detail from public.data_update_logs where job = 'sync-db' and detail like 'fingerprint %' order by id desc limit 1");
if (!force && last?.detail === `fingerprint ${fingerprint}`) {
  console.log("Data unchanged since the last load: nothing to do.");
  await db.end();
  process.exit(0);
}

// Space first. The free Supabase plan stops writes at 500 MB. Loading through staging briefly holds three copies of
// the data (staging, old, new); a direct load holds two. When the safer path would not fit, load directly: the site
// then waits a little longer on its uncached reads during the load, which its cache mostly hides.
const LIMIT_MB = Number(process.env.DB_SIZE_LIMIT_MB ?? 500);
const { rows: [space] } = await db.query<{ db: string; data: string }>(
  `select pg_database_size(current_database())::text as db,
          (select coalesce(sum(pg_total_relation_size(format('public.%I', t)::regclass)), 0) from unnest($1::text[]) t)::text as data`, [PUBLIC_DATA_TABLES]);
const dbMb = Number(space.db) / 2 ** 20, dataMb = Number(space.data) / 2 ** 20;
const direct = process.env.SYNC_MODE === "direct" || (process.env.SYNC_MODE !== "staging" && dbMb + 2.2 * dataMb > LIMIT_MB * 0.94);
console.log(`Database ${dbMb.toFixed(0)} MB, public data ${dataMb.toFixed(0)} MB: loading ${direct ? "directly (not enough room for a staging copy)" : "through staging"}.`);
if (dbMb > LIMIT_MB * 0.8) console.warn(`::warning::Database uses ${dbMb.toFixed(0)} MB of the ${LIMIT_MB} MB plan limit.`);

if (direct) {
  // One transaction: readers see the old data or the new data, never a mix.
  const batches: string[] = [];
  let current = "";
  for (const st of statements) {
    if (current && current.length + st.length > 4_000_000) { batches.push(current); current = ""; }
    current += st + "\n";
  }
  if (current) batches.push(current);
  await db.query("begin");
  try {
    await db.query("set local lock_timeout = '30s'");
    await db.query(`truncate ${PUBLIC_DATA_TABLES.map((t) => `public.${t}`).join(", ")}`);
    for (const [i, batch] of batches.entries()) {
      await db.query(batch);
      if (i % 5 === 4 || i === batches.length - 1) console.log(`Loaded batch ${i + 1} of ${batches.length}`);
    }
    const { rows: [{ n }] } = await db.query<{ n: number }>("select count(*)::int as n from public.universe_etfs");
    if (n < 10000) throw new Error(`Only ${n} ETFs in the new data, so the live data is kept.`);
    await db.query("insert into public.data_update_logs (job, rows_added, detail) values ('sync-db', $1, $2)", [n, `fingerprint ${fingerprint}`]);
    await db.query("commit");
    console.log(`Loaded ${n} ETFs directly`);
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
  for (const t of PUBLIC_DATA_TABLES) await db.query(`analyze public.${t}`).catch(() => {});
  await db.end();
  await refreshSite();
  process.exit(0);
}

// Every reference to a public data table now points at its staging copy.
const tablePattern = new RegExp(`\\bpublic\\.(${PUBLIC_DATA_TABLES.join("|")})\\b`, "g");
const staged = statements.map((s) => s.replace(tablePattern, "staging.$1"));

await db.query("drop schema if exists staging cascade");
await db.query("create schema staging");
try {
  for (const t of PUBLIC_DATA_TABLES) {
    await db.query(`create table staging.${t} (like public.${t} including defaults including identity including constraints)`);
  }
  // Parent rows must exist for the subqueries the statements use, so primary keys come along (cheap on empty tables).
  for (const t of PUBLIC_DATA_TABLES) {
    const { rows } = await db.query<{ def: string }>(
      `select pg_get_constraintdef(c.oid) as def from pg_constraint c where c.conrelid = 'public.${t}'::regclass and c.contype in ('p', 'u')`);
    for (const r of rows) await db.query(`alter table staging.${t} add ${r.def}`);
  }

  // Batches of about 4 MB: one 64 MB message stalls the connection pooler.
  const batches: string[] = [];
  let current = "";
  for (const st of staged) {
    if (current && current.length + st.length > 4_000_000) { batches.push(current); current = ""; }
    current += st + "\n";
  }
  if (current) batches.push(current);
  for (const [i, batch] of batches.entries()) {
    await db.query(batch);
    if (i % 5 === 4 || i === batches.length - 1) console.log(`Staged batch ${i + 1} of ${batches.length}`);
  }

  const { rows: [{ n }] } = await db.query<{ n: number }>("select count(*)::int as n from staging.universe_etfs");
  if (n < 10000) throw new Error(`Only ${n} ETFs in the new data, so the live data is kept.`);
  const { rows: [{ h }] } = await db.query<{ h: number }>("select count(*)::int as h from staging.holdings");
  const { rows: [{ live }] } = await db.query<{ live: number }>("select count(*)::int as live from public.holdings");
  if (live > 0 && h < live * 0.8) throw new Error(`Holdings would fall from ${live} to ${h} rows, so the live data is kept. Check the holdings files.`);

  // The swap: short, and it gives up instead of waiting behind long readers.
  const parentsFirst = [...PUBLIC_DATA_TABLES].reverse();
  const swapStart = Date.now();
  await db.query("begin");
  try {
    await db.query("set local lock_timeout = '20s'");
    await db.query(`truncate ${PUBLIC_DATA_TABLES.map((t) => `public.${t}`).join(", ")}`);
    for (const t of parentsFirst) await db.query(`insert into public.${t} overriding system value select * from staging.${t}`);
    for (const t of PUBLIC_DATA_TABLES) {
      // Identity counters continue after the copied ids.
      const { rows } = await db.query<{ col: string }>(
        `select attname as col from pg_attribute where attrelid = 'public.${t}'::regclass and attidentity <> '' and not attisdropped`);
      for (const { col } of rows) await db.query(`select setval(pg_get_serial_sequence('public.${t}', '${col}'), greatest((select max(${col}) from public.${t}), 1))`);
    }
    await db.query("insert into public.data_update_logs (job, rows_added, detail) values ('sync-db', $1, $2)", [n, `fingerprint ${fingerprint}`]);
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
  console.log(`Loaded ${n} ETFs and ${h} holdings rows; live tables were locked for ${((Date.now() - swapStart) / 1000).toFixed(1)} s`);
} finally {
  await db.query("drop schema if exists staging cascade").catch(() => {});
}
for (const t of PUBLIC_DATA_TABLES) await db.query(`analyze public.${t}`).catch(() => {});
await db.end();

await refreshSite();

/** Asks the site to serve the new data at the next visit (optional: needs REVALIDATE_SECRET on both sides). */
async function refreshSite() {
  const site = process.env.SITE_URL, secret = process.env.REVALIDATE_SECRET;
  if (!site || !secret) return;
  const res = await fetch(`${site.replace(/\/$/, "")}/api/revalidate`, { method: "POST", headers: { authorization: `Bearer ${secret}` } }).catch((e) => e as Error);
  console.log(res instanceof Error ? `Site cache not refreshed: ${res.message}` : `Site cache refresh: HTTP ${res.status}`);
}
