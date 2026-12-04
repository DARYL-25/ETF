/**
 * Each fund's country and sector split, computed in the database from its holdings at every load (see the comments
 * below), and the coverage figures the site uses to decide whether a split is worth showing.
 */
export function exposureSql(): string[] {
  const out: string[] = [];
  // Each fund's country and sector split, over its invested holdings (cash and derivatives left out), summing to
  // 100: the 15 largest labels, the rest as "Other", holdings whose source gives no label as "Not classified", and
  // shares of other funds as "Held through other funds" (a US-listed fund held by a world fund is not a US company).
  // Never rescaled over the labelled part only. Leveraged, inverse and buffer funds get none: their holdings
  // (swaps, options, Treasury bills) say nothing about the market they track.
  const SYNTHETIC = String.raw`(\m[2-5]x\M|\m-[1-5]x\M|\mUltra(Short|Pro)?\M|\mInverse\M|\mBear\M|\mBuffer\M|\mDaily (Bull|Bear|Long|Short)\M|\mLeveraged\M)`;
  const SHORT = String.raw`\mShort\M`, SHORT_OK = String.raw`(term|duration|maturity|treasury|bond|income|dated|credit|muni)`;
  // A holding that is itself a fund: an ETF, an index fund or a fund trust. Names of listed asset managers alone
  // (BlackRock Inc, State Street Corp) are companies, so a brand counts only next to a fund word.
  const FUND_HOLDING = String.raw`(\mETFs?\M|Exchange[- ]Traded|\mIndex (Funds?|Shares|Trust)\M|\miShares\M|\mSPDR\M|AlphaDEX|Select Sector|\mVanguard\M|\mAvantis\M|\m(Funds?|Trust|Portfolio)\M.*\m(Equity|Index|International|Emerging|Developed|Markets?)\M|\m(Equity|Index|International|Emerging|Developed)\M.*\m(Funds?|Trust)\M)`;
  for (const [dimension, column, unlabelled] of [["country", "country", "('', '-')"], ["sector", "sector", "('', '-', 'Unassigned', 'Other')"]] as const) {
    out.push(`insert into public.holdings_exposure (etf_key, dimension, label, weight_pct)
      with eligible as (
        select h.etf_key, h.name, h.weight_pct as w, h.asset_class, h.${column} as value
        from public.holdings h
        where h.weight_pct > 0 and coalesce(h.asset_class, '') not in ('Cash', 'Derivative') and coalesce(h.sector, '') not in ('Cash', 'Cash and/or Derivatives')
      ),
      -- Funds we can see through: a held fund whose full name is the name of exactly one fund with holdings on file.
      directory as (
        select lower(u.name) as n, min(u.etf_key) as etf_key from public.universe_etfs u
        where exists (select 1 from public.holdings h where h.etf_key = u.etf_key) group by 1 having count(*) = 1
      ),
      held as (
        select e.etf_key, e.w, d.etf_key as inner_key from eligible e join directory d on d.n = lower(trim(e.name))
        where d.etf_key <> e.etf_key and (e.asset_class = 'Fund' or e.name ~* '${FUND_HOLDING}')
          and exists (select 1 from eligible i where i.etf_key = d.etf_key)
      ),
      inner_total as (select etf_key, sum(w) as t from eligible where etf_key in (select inner_key from held) group by etf_key),
      base as (
        select e.etf_key, e.w,
          case when e.asset_class = 'Fund' or e.name ~* '${FUND_HOLDING}' then 'Held through other funds'
               when e.value is null or e.value in ${unlabelled} then null else e.value end as label
        from eligible e where not exists (select 1 from held x where x.etf_key = e.etf_key and lower(trim(e.name)) = (select n from directory d where d.etf_key = x.inner_key))
        union all
        -- One level of look-through: the held fund's own holdings, scaled to the share it has in this fund.
        select x.etf_key, x.w * i.w / it.t,
          case when i.asset_class = 'Fund' or i.name ~* '${FUND_HOLDING}' then 'Held through other funds'
               when i.value is null or i.value in ${unlabelled} then null else i.value end
        from held x join inner_total it on it.etf_key = x.inner_key join eligible i on i.etf_key = x.inner_key
      ),
      kept as (
        select b.* from base b join public.universe_etfs u on u.etf_key = b.etf_key
        where u.name !~* '${SYNTHETIC}' and not (u.name ~* '${SHORT}' and u.name !~* '${SHORT_OK}')
      ),
      total as (select etf_key, sum(w) as t from kept group by etf_key having sum(w) > 0),
      labelled as (select etf_key, label, sum(w) as w, row_number() over (partition by etf_key order by sum(w) desc, label) as rank from kept where label is not null and label <> 'Held through other funds' group by etf_key, label),
      named as (
        select l.etf_key, case when l.rank <= 15 then l.label else 'Other' end as label, sum(l.w) as w from labelled l group by 1, 2
        union all
        select k.etf_key, coalesce(k.label, 'Not classified'), sum(k.w) from kept k where k.label is null or k.label = 'Held through other funds' group by 1, 2
      )
      select n.etf_key, '${dimension}', n.label, round((100 * sum(n.w) / t.t)::numeric, 4)::float8 from named n join total t using (etf_key) group by n.etf_key, n.label, t.t
      on conflict do nothing;`);
  }
  // Coverage, and the two shares the site's assessments use, only where the source labels nearly everything.
  out.push(`update public.holdings_summary s set
      country_coverage_pct = c.covered, sector_coverage_pct = x.covered,
      us_pct = case when c.covered >= 80 then c.us end, tech_pct = case when x.covered >= 80 then x.tech end
    from (select etf_key, 100 - coalesce(sum(weight_pct) filter (where label in ('Not classified', 'Held through other funds')), 0) as covered, coalesce(sum(weight_pct) filter (where label = 'United States'), 0) as us
          from public.holdings_exposure where dimension = 'country' group by etf_key) c
    full join (select etf_key, 100 - coalesce(sum(weight_pct) filter (where label in ('Not classified', 'Held through other funds')), 0) as covered, coalesce(sum(weight_pct) filter (where label = 'Information Technology'), 0) as tech
          from public.holdings_exposure where dimension = 'sector' group by etf_key) x using (etf_key)
    where s.etf_key = coalesce(c.etf_key, x.etf_key);`);
  // Shanghai holdings: the basket is official, the weights are computed by us from the previous close.
  out.push(`update public.holdings_summary set is_estimated = true where source = 'Shanghai Stock Exchange';`);
  return out;
}
