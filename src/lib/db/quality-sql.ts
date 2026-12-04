/**
 * Consistency checks run at the end of every data load, on the data the site is about to show. A check that
 * fails with severity "block" holds the item back (the fee is not shown, the split is not shown) and records why
 * in public.data_quality_flags; "warn" only records it. The daily refresh report lists both.
 *
 * The checks compare what a fund says it is (its name) with what its data says. They catch source errors and our
 * own mistakes, such as a world ex-US fund shown as mostly American. They never correct data; they only withhold.
 */

/** Country words in fund names, and the country labels that count as that market. */
const SINGLE_COUNTRY: [string, string[]][] = [
  ["Japan(ese)?", ["Japan"]], ["China|Chinese", ["China", "Hong Kong", "Cayman Islands", "Bermuda", "Macau", "Macao"]], ["India(n)?", ["India", "Mauritius"]],
  ["Brazil(ian)?", ["Brazil"]], ["Mexic(o|an)", ["Mexico"]], ["Canad(a|ian)", ["Canada"]], ["German(y)?", ["Germany"]], ["France|French", ["France"]],
  ["United Kingdom|U\\.K\\.|UK|FTSE 100|British", ["United Kingdom", "Jersey", "Guernsey", "Isle of Man"]], ["Australia(n)?|ASX", ["Australia"]],
  ["(South )?Korea(n)?|KOSPI", ["Korea", "South Korea", "Korea, Republic of"]], ["Taiwan(ese)?", ["Taiwan"]], ["Switzerland|Swiss", ["Switzerland"]],
  ["Ital(y|ian)", ["Italy"]], ["Spain|Spanish|IBEX", ["Spain"]], ["Netherlands|Dutch|AEX", ["Netherlands"]], ["Swed(en|ish)", ["Sweden"]],
  ["Israel(i)?", ["Israel"]], ["South Africa(n)?", ["South Africa"]], ["Saudi( Arabia)?", ["Saudi Arabia"]], ["Vietnam(ese)?", ["Vietnam", "Viet Nam"]],
  ["Indonesia(n)?", ["Indonesia"]], ["Singapore", ["Singapore"]], ["Hong Kong", ["Hong Kong", "China", "Cayman Islands", "Bermuda"]], ["Poland|Polish", ["Poland"]],
  ["Turkey|Turkish|Türkiye", ["Turkey", "Türkiye"]], ["Chile(an)?", ["Chile"]], ["Argentin(a|e)", ["Argentina"]], ["Philippine(s)?", ["Philippines"]],
  ["Thai(land)?", ["Thailand"]], ["Malaysia(n)?", ["Malaysia"]], ["Denmark|Danish", ["Denmark"]], ["Norw(ay|egian)", ["Norway"]], ["Finland|Finnish", ["Finland"]],
  ["New Zealand", ["New Zealand"]], ["Peru(vian)?", ["Peru"]], ["Colombia(n)?", ["Colombia"]], ["Greece|Greek", ["Greece"]], ["Austria(n)?", ["Austria"]],
  ["Belgi(um|an)", ["Belgium"]], ["Qatar", ["Qatar"]], ["Kuwait", ["Kuwait"]], ["U\\.?A\\.?E\\.?|Emirates", ["United Arab Emirates"]],
];
/** Names that are not about one market even when a country word appears. */
const NOT_SINGLE = "\\m(ex[- ]|excluding|Asia|Pacific|Emerging|Global|World|International|Greater|BRIC|Latin|Europe|Nordic|Scandinavia|ACWI|EAFE|Developed|Frontier|Region|Belt and Road|Inflation|Treasur|Bond|Dollar|Currency|Yen|Yuan|Renminbi|Rupee|Hedged? .* to|Short|Inverse|Bear|2x|3x|-1x|Ultra)";

const US_MARKET = "\\m(S&P 500|S&P500|Nasdaq[- ]?100|NASDAQ-100|Russell (1000|2000|3000|Top 200|Midcap)|Dow Jones (Industrial|U\\.S\\.)|Total (US|U\\.S\\.) Stock|(US|U\\.S\\.) (Total Market|Broad Market|Large[- ]Cap|Mid[- ]Cap|Small[- ]Cap|Equity|Stock))";
const EX_US = "(\\mex[- ]?(US|U\\.S\\.|USA|United States|North America)\\M|\\mEAFE\\M|\\mInternational\\M|developed (markets )?ex|world ex)";

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

export function qualitySql(): string[] {
  const out: string[] = [];
  const flag = (sql: string) => out.push(`insert into public.data_quality_flags (etf_key, check_id, severity, field, detail, found_on)\n${sql}\non conflict do nothing;`);

  // 1. Fees. A yearly charge above 30% is a units error in the source, not a fee: never shown.
  flag(`select etf_key, 'fee_implausible', 'block', 'fee', format('Fee of %s%% from %s is not a plausible yearly charge; not shown until the source is corrected.', fee_pct, coalesce(fee_type, 'the source')), current_date
    from public.universe_details where fee_pct > 30 or fee_pct < 0`);
  // 3% to 30% is real for funds of BDCs, closed-end funds and leveraged products (acquired fund fees), unusual otherwise.
  flag(`select d.etf_key, 'fee_high', 'warn', 'fee', format('Fee of %s%% is unusually high for this kind of fund; check the prospectus.', d.fee_pct), current_date
    from public.universe_details d join public.universe_etfs u using (etf_key)
    where d.fee_pct > 3 and d.fee_pct <= 30 and u.name !~* '(BDC|business development|closed[- ]end|\\mCEF\\M|private (credit|equity)|[2-5]x|leverag|inverse|short|bear|income opportunit|option|buffer)'`);
  out.push(`update public.universe_details d set fee_pct = null from public.data_quality_flags f where f.etf_key = d.etf_key and f.check_id = 'fee_implausible';`);

  // 2. Country splits against what the fund's name says. Only judged where at least half the fund has a country.
  const splits = (table: "holdings_exposure" | "universe_exposures") => `
    with s as (
      select etf_key, label, weight_pct as w from public.${table} where dimension = 'country'
    ), t as (
      select etf_key, sum(w) filter (where label not in ('Not classified', 'Held through other funds')) as classified,
             sum(w) filter (where label in ('United States', 'United States of America', 'USA', 'US', 'U.S.')) as us
      from s group by etf_key
    )
    select t.etf_key, regexp_replace(u.name, '(SPDR )?ETF Europe I+\\M|Europe I+ (PLC|Public)', '', 'gi') as name, t.classified, coalesce(t.us, 0) as us
    from t join public.universe_etfs u using (etf_key) where t.classified >= 50`;
  for (const table of ["holdings_exposure", "universe_exposures"] as const) {
    const src = table === "holdings_exposure" ? "holdings file" : "issuer's printed split";
    // Up to 40% is possible in an international fund (US-incorporated companies doing business abroad, as their own
    // SEC filings place them), so 10-40% is a warning and only more than 40% is held back.
    flag(`select etf_key, 'ex_us_has_us_${table}', case when 100 * us / classified > 40 then 'block' else 'warn' end, 'country', format('Named as excluding the United States, but the %s puts %s%% in US companies.', ${lit(src)}, round((100 * us / classified)::numeric, 1)), current_date
      from (${splits(table)}) x where name ~* ${lit(EX_US)} and name !~* '(\\mGlobal\\M|\\mACWI\\M(?! ex)|\\mTotal World\\M|U\\.?S\\.? (and|&|Plus) International)' and 100 * us / classified > 10`);
    flag(`select etf_key, 'us_index_not_us_${table}', case when 100 * us / classified < 70 then 'block' else 'warn' end, 'country', format('Tracks a US market, but the %s puts only %s%% in US companies.', ${lit(src)}, round((100 * us / classified)::numeric, 1)), current_date
      from (${splits(table)}) x where name ~* ${lit(US_MARKET)} and name !~* '(ex[- ]|International|Global|World|Hedged? to)' and 100 * us / classified < 85`);
    flag(`select etf_key, 'emerging_has_us_${table}', case when 100 * us / classified > 40 then 'block' else 'warn' end, 'country', format('An emerging markets fund, but the %s puts %s%% in US companies.', ${lit(src)}, round((100 * us / classified)::numeric, 1)), current_date
      from (${splits(table)}) x where name ~* '\\memerging' and name !~* '(\\mex[- ]|global|world|\\mbond|debt|treasur|dollar|currenc)' and 100 * us / classified > 10`);
    flag(`select etf_key, 'europe_has_us_${table}', case when 100 * us / classified > 40 then 'block' else 'warn' end, 'country', format('A European fund, but the %s puts %s%% in US companies.', ${lit(src)}, round((100 * us / classified)::numeric, 1)), current_date
      from (${splits(table)}) x where name ~* '\\m(Europe(an)?|Euro ?Stoxx|Eurozone|EMU)\\M' and name !~* '(\\mex[- ]|global|world|\\mbond|treasur|dollar|currenc|Hedged? to)' and 100 * us / classified > 10`);
    for (const [pattern, labels] of SINGLE_COUNTRY) {
      flag(`select x.etf_key, 'single_country_${table}', 'block', 'country', format('Named after one market, but the %s puts only %s%% there.', ${lit(src)}, round((100 * coalesce(m.w, 0) / x.classified)::numeric, 1)), current_date
        from (${splits(table)}) x
        left join lateral (select sum(weight_pct) as w from public.${table} e where e.etf_key = x.etf_key and e.dimension = 'country' and e.label in (${labels.map(lit).join(", ")})) m on true
        where x.name ~* ${lit(`\\m(${pattern})\\M`)} and x.name !~* ${lit(NOT_SINGLE)} and 100 * coalesce(m.w, 0) / x.classified < 60`);
    }
  }

  // 2b. A share fund whose holdings are mostly Treasury bills and cash gets its market exposure from derivatives
  // (swaps, futures): its holdings show the collateral, not the market, so no split is shown.
  for (const field of ["country", "sector"]) {
    flag(`select h.etf_key, 'synthetic_${field}_holdings_exposure', 'block', '${field}', format('Treasury bills are %s%% of this share fund''s holdings: its market exposure comes from derivatives, so its holdings do not show where it is invested.', round(h.g::numeric, 0)), current_date
      -- Treasury bills and government notes only: money market funds are also where funds park the cash collateral of
      -- securities lending, which says nothing about their exposure.
      from (select etf_key, sum(weight_pct) filter (where sector = 'Government bonds' or name ~* '(treasury bill|\\mt-?bills?\\M|united states treas|u\\.?s\\.? treasury (bill|note))') as g, sum(weight_pct) as t
            from public.holdings group by etf_key) h
      join public.universe_etfs u using (etf_key)
      where h.g > 25 and h.g > 0.25 * h.t and (u.asset_class = 'equity' or (coalesce(u.asset_class, '') = '' and u.name !~* '(bond|treasur|income|money|cash|muni|credit|loan|duration|yield|floating|govt|government|debt|inflation|protected|\\mTIPS\\M|fixed|aggregate|mortgage|securitized|gilt|sovereign|\\mbnd\\M|\\mgvt\\M|risk parity|all weather|multi[- ]asset|allocation|balanced|risk management)'))`);
  }

  // 3. A printed split that adds up to far more than 100 was misread.
  flag(`select etf_key, 'printed_split_over_100', 'block', dimension, format('The issuer''s printed %s split as read adds up to %s%%, so it was misread; not shown.', dimension, round(sum(weight_pct)::numeric, 1)), current_date
    from public.universe_exposures group by etf_key, dimension having sum(weight_pct) > 110`);

  // 4. What a block withholds. Shares used in assessments go with it.
  out.push(`delete from public.holdings_exposure e using public.data_quality_flags f
    where f.etf_key = e.etf_key and f.severity = 'block' and f.field = e.dimension and f.check_id like '%holdings_exposure';`);
  out.push(`update public.holdings_summary s set us_pct = null from public.data_quality_flags f
    where f.etf_key = s.etf_key and f.severity = 'block' and f.field = 'country' and f.check_id like '%holdings_exposure';`);
  out.push(`delete from public.universe_exposures e using public.data_quality_flags f
    where f.etf_key = e.etf_key and f.severity = 'block' and f.field = e.dimension and (f.check_id like '%universe_exposures' or f.check_id = 'printed_split_over_100');`);
  return out;
}
