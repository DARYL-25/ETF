// Country and sector splits, and the data checks, on a small database built from the real migrations.
// Each case is a mistake the site once made or could make: a split rescaled from a sliver of labelled holdings,
// a fund of funds shown as American because the funds it holds are US-listed, a swap-based fund shown by its
// Treasury bills, and a fee read in the wrong unit.
import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { localSchemaSql } from "@/lib/db/client";
import { exposureSql } from "@/lib/db/exposure-sql";
import { qualitySql } from "@/lib/db/quality-sql";
import { complete } from "@/lib/geo/exposure";

type H = [name: string, weight: number, country: string | null, sector: string | null, asset?: string | null];
const funds: Record<string, { name: string; asset_class?: string; holdings: H[]; fee?: number }> = {
  // State Street's file gives no countries; two names collide with US companies.
  SPDW: { name: "State Street SPDR Portfolio Developed World ex-US ETF", asset_class: "equity", holdings: [
    ["ASML HOLDING NV", 30, null, "Information Technology"], ["APA GROUP", 20, null, "Utilities"], ["EQT AB", 20, null, "Financials"], ["ROCHE HOLDING AG", 30, null, "Health Care"]] },
  WORLDX: { name: "World ex-US Index ETF", asset_class: "equity", holdings: [
    ["Toyota Motor Corp", 40, "Japan", "Consumer Discretionary"], ["Nestle SA", 35, "Switzerland", "Consumer Staples"], ["Shell PLC", 25, "United Kingdom", "Energy"]] },
  // A fund of funds: its one holding is WORLDX, which is listed in the US.
  FOF: { name: "All International Markets Equity ETF", asset_class: "equity", holdings: [["World ex-US Index ETF", 98, "United States", null, "Equity"], ["Money market fund", 2, "United States", "Cash", "Cash"]] },
  // A fund whose holdings are mostly Treasury bills against swaps.
  SWAP: { name: "Magnificent Seven Growth ETF", asset_class: "equity", holdings: [["TREASURY BILL", 80, "United States", "Government bonds", "Fixed income"], ["Apple Inc", 20, "United States", "Information Technology"]] },
  LEV: { name: "Daily Emerging Markets Bull 3X ETF", asset_class: "equity", holdings: [["iShares MSCI Emerging Markets ETF", 60, "United States", null], ["TREASURY BILL", 40, "United States", "Government bonds", "Fixed income"]] },
  // An international fund that really is mostly American by its data: held back.
  BADX: { name: "Acme International Equity ETF", asset_class: "equity", holdings: [["Apple Inc", 60, "United States", "Information Technology"], ["Sony Group", 40, "Japan", "Consumer Discretionary"]] },
  FEE: { name: "Tidy Growth ETF", asset_class: "equity", fee: 99, holdings: [] },
};

let db: PGlite;
const rows = async <T,>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows;
const split = async (key: string, dim = "country") =>
  Object.fromEntries((await rows<{ label: string; w: number }>("select label, weight_pct as w from public.holdings_exposure where etf_key = $1 and dimension = $2", [key, dim])).map((r) => [r.label, Math.round(r.w * 10) / 10]));

beforeAll(async () => {
  db = new PGlite();
  for (const s of localSchemaSql()) await db.exec(s);
  for (const [key, f] of Object.entries(funds)) {
    await db.query("insert into public.universe_etfs (etf_key, name, ticker, source, asset_class, retrieved_on) values ($1, $2, $1, 'test', $3, '2026-12-01')", [key, f.name, f.asset_class ?? null]);
    await db.query("insert into public.holdings_summary (etf_key, as_of, n_holdings, kept, covered_pct, source) values ($1, '2026-11-28', $2, $2, 100, 'test')", [key, f.holdings.length]);
    for (const [name, w, country, sector, asset] of f.holdings) {
      await db.query("insert into public.holdings (etf_key, holding_key, name, weight_pct, country, sector, asset_class) values ($1, $2, $3, $4, $5, $6, $7)",
        [key, name.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 22), name, w, country, sector, asset ?? null]);
    }
    if (f.fee !== undefined) await db.query("insert into public.universe_details (etf_key, fee_pct, fee_type) values ($1, $2, 'gross_sec')", [key, f.fee]);
  }
  for (const s of [...exposureSql(), ...qualitySql()]) await db.exec(s);
});

describe("country and sector splits", () => {
  it("never turns unlabelled holdings into a country: SPDW without countries is all Not classified", async () => {
    expect(await split("SPDW")).toEqual({ "Not classified": 100 });
    const [s] = await rows<{ c: number; us: number | null }>("select country_coverage_pct as c, us_pct as us from public.holdings_summary where etf_key = 'SPDW'");
    expect(s.c).toBe(0);
    expect(s.us).toBeNull();
  });

  it("adds up to 100 over invested holdings, cash left out", async () => {
    const w = await split("WORLDX");
    expect(w).toEqual({ Japan: 40, Switzerland: 35, "United Kingdom": 25 });
  });

  it("looks through a held fund instead of calling it American", async () => {
    const f = await split("FOF");
    expect(f["United States"]).toBeUndefined();
    expect(f.Japan).toBe(40);
    expect(f.Switzerland).toBe(35);
  });

  it("gives leveraged funds no split, and holds back a swap-based fund's split", async () => {
    expect(await split("LEV")).toEqual({});
    expect(await split("SWAP")).toEqual({});
    const flags = await rows<{ check_id: string }>("select check_id from public.data_quality_flags where etf_key = 'SWAP'");
    expect(flags.map((f) => f.check_id).sort()).toEqual(["synthetic_country_holdings_exposure", "synthetic_sector_holdings_exposure"]);
  });
});

describe("data checks", () => {
  it("holds back an international fund whose data says it is mostly American", async () => {
    expect(await split("BADX")).toEqual({});
    const [f] = await rows<{ severity: string; detail: string }>("select severity, detail from public.data_quality_flags where etf_key = 'BADX' and field = 'country'");
    expect(f.severity).toBe("block");
    expect(f.detail).toMatch(/60(\.0)?% in US companies/);
  });

  it("passes a real world ex-US fund", async () => {
    expect(await rows("select 1 from public.data_quality_flags where etf_key = 'WORLDX'")).toHaveLength(0);
  });

  it("never shows a fee that cannot be a yearly charge", async () => {
    const [d] = await rows<{ fee_pct: number | null }>("select fee_pct from public.universe_details where etf_key = 'FEE'");
    expect(d.fee_pct).toBeNull();
    expect(await rows("select 1 from public.data_quality_flags where etf_key = 'FEE' and check_id = 'fee_implausible' and severity = 'block'")).toHaveLength(1);
  });
});

describe("printed splits", () => {
  it("shows what an issuer's list leaves out as Other instead of inflating every line", () => {
    const out = complete([{ label: "Japan", weight_pct: 40 }, { label: "France", weight_pct: 20 }]);
    expect(out).toEqual([{ label: "Japan", weight_pct: 40 }, { label: "France", weight_pct: 20 }, { label: "Other", weight_pct: 40 }]);
  });
  it("rejects a list that adds up to far more than 100", () => {
    expect(complete([{ label: "Japan", weight_pct: 90 }, { label: "France", weight_pct: 60 }])).toEqual([]);
  });
});
