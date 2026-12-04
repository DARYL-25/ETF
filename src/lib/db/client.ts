import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { buildSeedSql } from "./seed-sql";

/**
 * All public ETF reads go through query(). With DATABASE_URL it uses Postgres (Supabase in
 * production). Without it, an embedded Postgres is created in memory from the same migrations
 * and seed, so there is one set of SQL whichever backend runs.
 */
type Runner = <T>(sql: string, params: unknown[]) => Promise<T[]>;

const root = process.cwd();

export function localSchemaSql(projectRoot: string = root): string[] {
  const dir = join(projectRoot, "supabase/migrations");
  return [
    readFileSync(join(projectRoot, "supabase/local/stub-auth.sql"), "utf8"),
    ...readdirSync(dir).filter((n) => n.endsWith(".sql")).sort().map((n) => readFileSync(join(dir, n), "utf8")),
  ];
}

async function createRunner(): Promise<Runner> {
  if (process.env.DATABASE_URL) {
    const { Pool, types } = await import("pg");
    // Calendar dates stay "YYYY-MM-DD" strings, as every caller and the shared cache expect.
    types.setTypeParser(1082, (v: string) => v);
    // Few connections per server instance, and fail fast: a page waiting on a saturated database makes it worse.
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL, max: Number(process.env.DB_POOL_MAX ?? 2),
      connectionTimeoutMillis: 8_000, idleTimeoutMillis: 10_000, query_timeout: 12_000,
    });
    pool.on("error", () => {});
    return async <T,>(sql: string, params: unknown[]) => (await pool.query(sql, params as never[])).rows as T[];
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite();
  for (const sql of localSchemaSql()) await db.exec(sql);
  await db.exec(buildSeedSql(root));
  return async <T,>(sql: string, params: unknown[]) => (await db.query<T>(sql, params as never[])).rows;
}

const holder = globalThis as unknown as { __etfDb?: Promise<Runner> };

/**
 * Public data changes once a day at most, so identical reads within five minutes on one server instance share one answer, and every instance
 * shares answers for six hours through the Next.js data cache (cleared after each database load), and
 * identical reads in flight share one query. Private user data never passes through here.
 */
const TTL_MS = Number(process.env.QUERY_CACHE_SECONDS ?? 300) * 1000;
const MAX_ENTRIES = 3000;
const cache = new Map<string, { at: number; rows: Promise<unknown[]> }>();

/** Seconds a public read is shared between all server instances (Next.js data cache), from the first reader. */
const SHARED_SECONDS = Number(process.env.SHARED_CACHE_SECONDS ?? 6 * 3600);
export const PUBLIC_DATA_TAG = "public-data";

type Cached = (sql: string, params: unknown[]) => Promise<unknown[]>;
let shared: Cached | null | undefined;

/** The cross-instance cache, only inside the Next.js server against a real database. */
async function sharedCache(run: Runner): Promise<Cached | null> {
  if (shared !== undefined) return shared;
  if (!process.env.DATABASE_URL || !process.env.NEXT_RUNTIME || SHARED_SECONDS <= 0) return (shared = null);
  try {
    const { unstable_cache } = await import("next/cache");
    shared = (sql, params) => unstable_cache(() => run<unknown>(sql, params), ["q", sql, JSON.stringify(params)], { revalidate: SHARED_SECONDS, tags: [PUBLIC_DATA_TAG] })();
  } catch { shared = null; }
  return shared;
}

async function runShared<T>(run: Runner, sql: string, params: unknown[]): Promise<T[]> {
  const cached = await sharedCache(run);
  if (!cached) return run<T>(sql, params);
  try { return (await cached(sql, params)) as T[]; }
  catch (e) {
    // Outside a request (build steps, scripts) the cache is unavailable: read directly.
    if (e instanceof Error && /incrementalCache|static generation store|outside a request/i.test(e.message)) return run<T>(sql, params);
    throw e;
  }
}

export async function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  holder.__etfDb ??= createRunner();
  const run = await holder.__etfDb;
  if (TTL_MS <= 0) return runShared<T>(run, sql, params);
  const key = `${sql}\u0000${JSON.stringify(params)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return [...(await hit.rows)] as T[];
  const rows = runShared<T>(run, sql, params);
  cache.set(key, { at: Date.now(), rows });
  rows.catch(() => cache.delete(key));
  if (cache.size > MAX_ENTRIES) for (const k of cache.keys()) { cache.delete(k); if (cache.size <= MAX_ENTRIES * 0.8) break; }
  return [...(await rows)];
}

export const usingEmbeddedDatabase = () => !process.env.DATABASE_URL;

/** A read that skips every cache: for the health check, which must see the database as it is now. */
export async function queryLive<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  holder.__etfDb ??= createRunner();
  return (await holder.__etfDb)<T>(sql, params);
}
