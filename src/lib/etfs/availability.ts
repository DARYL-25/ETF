import { query } from "@/lib/db/client";
import { isEea } from "@/lib/lens";

export type Availability = {
  /** ISINs registered for sale in the country asked for. */
  registered: Set<string>;
  /** ISINs for which we hold registration data for at least one country, so a missing country means "not offered". */
  known: Set<string>;
  /** Whether a French PEA can hold the fund, where Euronext or the issuer says so. */
  pea: Map<string, boolean>;
};

/**
 * Where funds may be sold and which accounts can hold them, from public registers (ESMA, FINMA, Euronext; see
 * scripts/universe/availability.py) and issuer files. Funds we have no data for are neither confirmed nor excluded.
 */
export async function availabilityFor(isins: string[], country: string | null): Promise<Availability> {
  const list = [...new Set(isins.filter(Boolean))];
  const out: Availability = { registered: new Set(), known: new Set(), pea: new Map() };
  if (!list.length) return out;
  try {
    // Each register covers its own jurisdiction: ESMA the EU and EEA, FINMA Switzerland. Elsewhere nothing is known.
    const source = isEea(country) ? "ESMA%" : country === "CH" ? "FINMA%" : null;
    if (source) {
      const regs = await query<{ isin: string; country: string }>("select isin, country from public.fund_registrations where isin = any($1) and source like $2", [list, source]);
      for (const r of regs) {
        out.known.add(r.isin);
        if (r.country === country) out.registered.add(r.isin);
      }
    }
    const issuer = await query<{ isin: string; pea: boolean }>("select u.isin, d.pea_eligible as pea from public.universe_details d join public.universe_etfs u on u.etf_key = d.etf_key where u.isin = any($1) and d.pea_eligible is not null", [list]);
    for (const r of issuer) out.pea.set(r.isin, r.pea);
    // Euronext publishes eligibility for every fund listed in Paris, so it wins over issuer files.
    const exchange = await query<{ isin: string; eligible: boolean }>("select isin, eligible from public.account_eligibility where account = 'fr_pea' and isin = any($1)", [list]);
    for (const r of exchange) out.pea.set(r.isin, r.eligible);
  } catch {
    /* Tables not created yet: availability stays unknown. */
  }
  return out;
}
