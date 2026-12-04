import { query } from "@/lib/db/client";

export type Holding = { holding_key: string; name: string; ticker: string | null; weight_pct: number; sector: string | null; country: string | null };
export type HoldingsSummary = {
  etf_key: string; as_of: string | null; n_holdings: number; kept: number; covered_pct: number; source: string; source_url: string | null;
  /** Provenance (migration 0017). Absent until that migration has run, so read loosely. */
  published_at?: string | null; retrieved_at?: string | null; frequency?: string | null; data_status?: "official_daily" | "official_delayed" | null; raw_sha256?: string | null;
  /** Share of the invested holdings (cash and derivatives left out) whose source gives a country or a sector (migration 0018). */
  country_coverage_pct?: number | null; sector_coverage_pct?: number | null;
};
/** Labels of the slices that are not a country or sector. */
export const OTHER = "Other", UNCLASSIFIED = "Not classified";
/** Below this share of labelled holdings, a fund's split says more about its file than about the fund, so it is not shown. */
export const MIN_COVERAGE_PCT = 50;
export type Slice = { label: string; weight_pct: number };

export const getHoldingsSummary = async (etfKey: string) =>
  // The whole row as JSON: works before and after the provenance columns exist. Dates come back as ISO text.
  (await query<{ j: HoldingsSummary }>("select to_jsonb(s) as j from public.holdings_summary s where s.etf_key = $1", [etfKey]))[0]?.j ?? null;

export const getTopHoldingsFull = (etfKey: string, limit = 10) =>
  query<Holding>("select holding_key, name, ticker, weight_pct, sector, country from public.holdings where etf_key = $1 order by weight_pct desc limit $2", [etfKey, limit]);

/**
 * A fund's country or sector split over its invested holdings, summing to 100: largest first, then "Other" and
 * "Not classified" (holdings whose source gives no label). Precomputed when the data is loaded. Empty before
 * migration 0018 has run.
 */
export const getBreakdown = (etfKey: string, by: "sector" | "country") =>
  query<Slice>(
    `select label, weight_pct::float as weight_pct from public.holdings_exposure where etf_key = $1 and dimension = $2
     order by (label in ('Other', 'Not classified')), weight_pct desc`, [etfKey, by],
  ).catch(() => [] as Slice[]);

export type Overlap = { a: string; b: string; overlap_pct: number; shared: number };

/**
 * Overlap between each pair of funds: the sum, over securities both hold, of the smaller of the two weights.
 * 100 means identical portfolios, 0 means nothing in common.
 */
export const getOverlaps = (keys: string[]) =>
  keys.length < 2 ? Promise.resolve([] as Overlap[]) : query<Overlap>(
    `select a.etf_key as a, b.etf_key as b, sum(least(a.weight_pct, b.weight_pct)) as overlap_pct, count(*)::int as shared
     from public.holdings a join public.holdings b on b.holding_key = a.holding_key and a.etf_key < b.etf_key
     where a.etf_key = any($1::text[]) and b.etf_key = any($1::text[]) group by 1, 2`,
    [keys],
  );

export type SharedHolding = { name: string; ticker: string | null; weights: Record<string, number> };

/** The securities held by at least two of the funds, with each fund's weight, largest combined weight first. */
export async function getSharedHoldings(keys: string[], limit = 15): Promise<SharedHolding[]> {
  if (keys.length < 2) return [];
  const rows = await query<{ name: string; ticker: string | null; weights: Record<string, number> }>(
    `select min(name) as name, min(ticker) as ticker, jsonb_object_agg(etf_key, weight_pct) as weights
     from public.holdings where etf_key = any($1::text[]) group by holding_key having count(*) >= 2
     order by sum(weight_pct) desc limit $2`,
    [keys, limit],
  );
  return rows;
}

export type Security = { holding_key: string; name: string; ticker: string | null; etfs: number; max_weight: number };

/** Securities whose name or ticker starts with the text, with how many ETFs hold each. */
export const searchSecurities = (text: string, limit = 12) => {
  const term = text.trim().toLowerCase().replace(/[%_\\]/g, "");
  if (term.length < 2) return Promise.resolve([] as Security[]);
  return query<Security>(
    `select holding_key, min(name) as name, min(ticker) as ticker, count(*)::int as etfs, max(weight_pct) as max_weight
     from public.holdings where lower(name) like $1 or lower(ticker) = $2
     group by holding_key order by (min(lower(ticker)) = $2) desc nulls last, count(*) desc limit $3`,
    [`${term}%`, term, limit],
  );
};

export type Holder = { etf_key: string; isin: string | null; name: string; ticker: string | null; weight_pct: number; headline_fee_pct: number | null; size_eur: number | null };

/** ETFs that hold a security, heaviest weight first. */
export const getHolders = (holdingKey: string, limit = 100) =>
  query<Holder & { security: string; security_ticker: string | null }>(
    `select d.etf_key, d.isin, d.name, d.ticker, h.weight_pct, d.headline_fee_pct, d.size_eur, h.name as security, h.ticker as security_ticker
     from public.holdings h join public.etf_directory d on d.etf_key = h.etf_key
     where h.holding_key = $1 order by h.weight_pct desc limit $2`,
    [holdingKey, limit],
  );

export type LookThrough = { holdings: (Slice & { ticker: string | null; holding_key: string })[]; sectors: Slice[]; countries: Slice[]; covered_pct: number };

/**
 * What a set of positions holds underneath. `weights` are each ETF's share of the portfolio, in percent.
 * ETFs without holdings on file are reported through covered_pct, never guessed.
 */
export async function lookThrough(weights: Record<string, number>): Promise<LookThrough> {
  const keys = Object.keys(weights);
  if (!keys.length) return { holdings: [], sectors: [], countries: [], covered_pct: 0 };
  const share = JSON.stringify(weights);
  const base = `from public.holdings h join jsonb_each_text($1::jsonb) w on w.key = h.etf_key`;
  const [holdings, sectors, countries, covered] = await Promise.all([
    query<Slice & { ticker: string | null; holding_key: string }>(`select h.holding_key, min(h.name) as label, min(h.ticker) as ticker, sum(h.weight_pct * w.value::float / 100) as weight_pct ${base} group by h.holding_key order by 4 desc limit 48`, [share]),
    // Each fund's split (summing to 100, with its "Not classified" part) weighted by the fund's share of the portfolio.
    query<Slice>(`select e.label, sum(e.weight_pct::float * w.value::float / 100) as weight_pct from public.holdings_exposure e join jsonb_each_text($1::jsonb) w on w.key = e.etf_key where e.dimension = 'sector' group by 1 order by (e.label in ('Other', 'Not classified')), 2 desc limit 16`, [share]).catch(() => [] as Slice[]),
    query<Slice>(`select e.label, sum(e.weight_pct::float * w.value::float / 100) as weight_pct from public.holdings_exposure e join jsonb_each_text($1::jsonb) w on w.key = e.etf_key where e.dimension = 'country' group by 1 order by (e.label in ('Other', 'Not classified')), 2 desc limit 20`, [share]).catch(() => [] as Slice[]),
    query<{ covered: number }>(`select coalesce(sum(w.value::float), 0) as covered from jsonb_each_text($1::jsonb) w where exists (select 1 from public.holdings_summary s where s.etf_key = w.key)`, [share]),
  ]);
  return { holdings, sectors, countries, covered_pct: covered[0].covered };
}

/** Well-known funds whose full holdings we hold, for the picture on the home page. */
const SHOWCASE: [string, string][] = [["US78462F1030", "S&P 500"], ["IE00BFY0GT14", "MSCI World"], ["XNAS-QNDX", "Nasdaq-100"], ["US78463X1037", "Europe"], ["IE00B469F816", "Emerging markets"]];

export type Showcase = { key: string; label: string; name: string; summary: HoldingsSummary; holdings: Holding[] };

export async function getShowcase(tiles = 64): Promise<Showcase[]> {
  const rows = await Promise.all(SHOWCASE.map(async ([key, label]) => {
    const [summary, holdings, names] = await Promise.all([getHoldingsSummary(key), getTopHoldingsFull(key, tiles), query<{ name: string }>("select name from public.etf_directory where etf_key = $1", [key])]);
    return summary && holdings.length > 5 && names[0] ? { key, label, name: names[0].name, summary, holdings } : null;
  }));
  return rows.filter((r): r is Showcase => r !== null);
}

/** The largest of these ETFs that has full holdings on file, to show what an index holds through one fund. */
export async function largestWithHoldings(keys: string[]): Promise<{ etf_key: string; name: string } | null> {
  if (!keys.length) return null;
  return (await query<{ etf_key: string; name: string }>(
    `select d.etf_key, d.name from public.holdings_summary s join public.etf_directory d on d.etf_key = s.etf_key
     where s.etf_key = any($1::text[]) and s.covered_pct > 80 order by d.size_eur desc nulls last limit 1`, [keys]))[0] ?? null;
}

export type CommonHolding = { holding_key: string; name: string; ticker: string | null; etfs: number; avg_weight: number };

/** The securities held by the most ETFs among those whose holdings we have. Cash and derivatives lines are left out. */
export const getMostHeld = (limit = 20) =>
  query<CommonHolding>(
    `select holding_key, min(name) as name, min(ticker) as ticker, count(distinct etf_key)::int as etfs, avg(weight_pct) as avg_weight
     from public.holdings where name !~* '(cash|dollar|\\mUSD\\M|\\mEUR\\M|futures?|swap|treasury bill|money market|collateral|government (cash|fund))'
     group by holding_key order by 4 desc, 5 desc limit ${Math.floor(limit)}`);

/**
 * What the funds on a theme have in common: the securities most of them hold. Only funds whose full
 * holdings we have can be counted, so the answer says how many that is.
 */
export async function getThemeCommon(slug: string, limit = 12): Promise<{ funds: number; rows: CommonHolding[] }> {
  const [count] = await query<{ funds: number }>(
    "select count(*)::int as funds from public.holdings_summary s join public.etf_directory d on d.etf_key = s.etf_key where $1 = any(d.category_slugs)", [slug]);
  if (!count || count.funds < 3) return { funds: count?.funds ?? 0, rows: [] };
  const rows = await query<CommonHolding>(
    `select h.holding_key, min(h.name) as name, min(h.ticker) as ticker, count(distinct h.etf_key)::int as etfs, avg(h.weight_pct) as avg_weight
     from public.holdings h join public.etf_directory d on d.etf_key = h.etf_key
     where $1 = any(d.category_slugs) and h.name !~* '(cash|dollar|\\mUSD\\M|\\mEUR\\M|futures?|swap|treasury bill|money market|collateral)'
     group by h.holding_key having count(distinct h.etf_key) >= 2 order by 4 desc, 5 desc limit ${Math.floor(limit)}`, [slug]);
  return { funds: count.funds, rows };
}

/** Country or sector split printed on the issuer's factsheet, for funds without a full holdings file. */
export const getFactsheetExposure = (etfKey: string, by: "sector" | "country") =>
  query<Slice & { source: string; source_url: string | null; as_of: string | null }>(
    "select label, weight_pct, source, source_url, as_of::text from public.universe_exposures where etf_key = $1 and dimension = $2 order by weight_pct desc",
    [etfKey, by]);

export type QualityFlag = { check_id: string; severity: "block" | "warn"; field: string; detail: string; found_on: string };

/** Checks this fund failed at the last data load (scripts in src/lib/db/quality-sql.ts). Empty before migration 0018. */
export const getQualityFlags = (etfKey: string) =>
  query<QualityFlag>("select check_id, severity, field, detail, found_on::text from public.data_quality_flags where etf_key = $1", [etfKey]).catch(() => [] as QualityFlag[]);
