"use client";

import { useT } from "@/lib/i18n/client";
import { PortfolioInsight } from "./portfolio-insight";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Bookmark, Trash2 } from "lucide-react";
import { formatDate, formatMoney, formatPct, formatSignedPct, MISSING } from "@/lib/format";
import { useLocal } from "./local-store";
import { AccountPanel, ImportPanel, JournalPanel, PerformancePanel, RebalancePanel, ShareButton, TaxAdvicePanel, TradesChartPanel, type Portfolio } from "./portfolio-tools";
import { netPositions } from "@/lib/portfolio/performance";
import { snapshotOf, type Change, type Snapshot } from "@/lib/portfolio/watch";
import { DueTopUps, PlanEditor } from "./savings-plan";
import { lensCountry } from "@/lib/lens";

type Row0 = { etf_key: string; name: string; ticker: string | null; isin: string | null; headline_fee_pct: number | null; fund_aum: number | null; fund_aum_currency: string | null; nav: number | null; nav_currency: string | null; nav_as_of: string | null; return_1y: number | null };
type Row = Row0 & { size_eur?: number | null; fund_aum_eur?: number | null };
export type WatchItem = { key: string; note: string; seen?: Snapshot };
export type Watchlist = { id: string; name: string; items: WatchItem[] };

const newId = () => Math.random().toString(36).slice(2, 10);

function useRows(keys: string[]) {
  const [rows, setRows] = useState<Record<string, Row>>({});
  const joined = keys.join(",");
  useEffect(() => {
    if (!joined) return;
    fetch(`/api/v1/etfs/batch?keys=${encodeURIComponent(joined)}`).then((r) => r.json()).then((b) => {
      setRows(Object.fromEntries((b.rows as Row[]).map((r) => [r.etf_key, r])));
    }).catch(() => undefined);
  }, [joined]);
  return rows;
}

const DEVICE_NOTE = "Saved on this device only. Sign in to keep them on every device.";
const ACCOUNT_NOTE = "Saved to your account.";

export function SaveToWatchlist({ etfKey }: { etfKey: string }) {
  const t = useT();
  const [lists, save] = useLocal<Watchlist[]>("watchlists", []);
  const inList = lists.filter((l) => l.items.some((i) => i.key === etfKey));
  const seen = async (): Promise<Snapshot | undefined> => {
    try { const b = await (await fetch(`/api/v1/etfs/batch?keys=${encodeURIComponent(etfKey)}`)).json(); const r = (b.rows as Row[])[0]; return r ? snapshotOf(r) : undefined; } catch { return undefined; }
  };
  const toggle = async (id: string) => {
    const adding = !lists.find((l) => l.id === id)?.items.some((i) => i.key === etfKey);
    const snap = adding ? await seen() : undefined;
    save(lists.map((l) => l.id !== id ? l : { ...l, items: adding ? [...l.items, { key: etfKey, note: "", seen: snap }] : l.items.filter((i) => i.key !== etfKey) }));
  };
  return (
    <details className="relative">
      <summary className="btn btn-quiet cursor-pointer list-none"><Bookmark size={16} aria-hidden /> {inList.length ? `In ${inList.length} watchlist${inList.length > 1 ? "s" : ""}` : t("Add to watchlist")}</summary>
      <div className="absolute z-20 mt-1 w-64 rounded-xl border border-line bg-surface p-3 shadow-lg">
        {lists.map((l) => (
          <label key={l.id} className="flex cursor-pointer items-center gap-2 py-1">
            <input type="checkbox" className="accent-(--pine)" checked={l.items.some((i) => i.key === etfKey)} onChange={() => toggle(l.id)} />{l.name}
          </label>
        ))}
        <button type="button" className="prose-link mt-1 cursor-pointer" onClick={async () => save([...lists, { id: newId(), name: `Watchlist ${lists.length + 1}`, items: [{ key: etfKey, note: "", seen: await seen() }] }])}>{t("Create a list with this ETF")}</button>
      </div>
    </details>
  );
}

export function Watchlists() {
  const t = useT();
  const [lists, save, inAccount] = useLocal<Watchlist[]>("watchlists", []);
  const keys = useMemo(() => [...new Set(lists.flatMap((l) => l.items.map((i) => i.key)))], [lists]);
  const rows = useRows(keys);
  const update = (id: string, change: Partial<Watchlist>) => save(lists.map((l) => (l.id === id ? { ...l, ...change } : l)));
  // Items saved before snapshots existed get one now, so their changes are tracked from today.
  useEffect(() => {
    if (!Object.keys(rows).length || !lists.some((l) => l.items.some((i) => !i.seen && rows[i.key]))) return;
    save(lists.map((l) => ({ ...l, items: l.items.map((i) => (i.seen || !rows[i.key] ? i : { ...i, seen: snapshotOf(rows[i.key]) })) })));
  }, [rows, lists, save]);
  const changes = useWatchChanges(lists);
  const move = (index: number, by: number) => {
    const next = [...lists];
    const [item] = next.splice(index, 1);
    next.splice(Math.max(0, index + by), 0, item);
    save(next);
  };
  return (
    <div className="flex flex-col gap-6">
      <p className="text-muted">{t(inAccount ? ACCOUNT_NOTE : DEVICE_NOTE)}</p>
      <div><button type="button" className="btn btn-primary" onClick={() => save([...lists, { id: newId(), name: `Watchlist ${lists.length + 1}`, items: [] }])}>{t("Create watchlist")}</button></div>
      <WatchChanges changes={changes} />
      {lists.length === 0 ? <p>{t("You have no watchlists yet. Create one here, or use Add to watchlist on any ETF page.")}</p> : null}
      {lists.map((list, index) => (
        <section key={list.id}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <input aria-label={t("Watchlist name")} className="field max-w-xs font-semibold" value={list.name} onChange={(e) => update(list.id, { name: e.target.value })} />
            <button type="button" className="btn btn-quiet" disabled={index === 0} onClick={() => move(index, -1)}>{t("Move up")}</button>
            <button type="button" className="btn btn-quiet" disabled={index === lists.length - 1} onClick={() => move(index, 1)}>{t("Move down")}</button>
            <button type="button" className="btn btn-quiet" onClick={() => save(lists.filter((l) => l.id !== list.id))}>{t("Delete list")}</button>
          </div>
          {list.items.length === 0 ? <p className="text-muted">{t("No ETFs yet. Open an ETF and choose Add to watchlist.")}</p> : (
            <div className="overflow-x-auto">
              <table className="table-data">
                <thead><tr><th>{t("ETF")}</th><th className="num">{t("Latest NAV")}</th><th className="num">{t("1Y return")}</th><th className="num">{t("Yearly fee")}</th><th className="num">{t("Size")}</th><th>{t("Your note")}</th><th aria-label={t("Remove")} /></tr></thead>
                <tbody>
                  {list.items.map((item) => {
                    const r = rows[item.key];
                    return (
                      <tr key={item.key}>
                        <td className="min-w-[15rem]"><Link className="font-medium no-underline hover:underline" href={`/etfs/${item.key}`}>{r?.name ?? item.key}</Link><span className="data block text-[0.85rem] text-muted">{r ? [r.ticker, r.isin].filter(Boolean).join(", ") : ""}</span></td>
                        <td className="num whitespace-nowrap">{r?.nav != null ? `${r.nav.toFixed(2)} ${r.nav_currency}` : MISSING}<span className="block text-[0.75rem] text-muted">{r?.nav_as_of ? formatDate(r.nav_as_of, t.lang) : ""}</span></td>
                        <td className="num">{formatSignedPct(r?.return_1y)}</td>
                        <td className="num">{formatPct(r?.headline_fee_pct)}</td>
                        <td className="num whitespace-nowrap">{formatMoney(r?.fund_aum, r?.fund_aum_currency, t.lang)}</td>
                        <td className="min-w-[10rem]"><input aria-label={t("Your note")} className="field" value={item.note} onChange={(e) => update(list.id, { items: list.items.map((i) => (i.key === item.key ? { ...i, note: e.target.value } : i)) })} /></td>
                        <td><button type="button" aria-label={t("Remove from list")} className="cursor-pointer p-1 text-muted hover:text-down" onClick={() => update(list.id, { items: list.items.filter((i) => i.key !== item.key) })}><Trash2 size={16} aria-hidden /></button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

/** What changed for the watched ETFs since they were added, worked out on the server from today's records. */
export function useWatchChanges(lists: Watchlist[]) {
  const [changes, setChanges] = useState<Change[]>([]);
  const items = lists.flatMap((l) => l.items).filter((i) => i.seen);
  const signature = JSON.stringify(items.map((i) => [i.key, i.seen]));
  useEffect(() => {
    if (!items.length) { setChanges([]); return; }
    const controller = new AbortController();
    fetch("/api/v1/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: items.slice(0, 300) }), signal: controller.signal })
      .then((r) => (r.ok ? r.json() : { changes: [] })).then((b) => setChanges(b.changes)).catch(() => undefined);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  return changes;
}

export function WatchChanges({ changes }: { changes: Change[] }) {
  const t = useT();
  if (!changes.length) return null;
  return (
    <div className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-warn-ink" role="status">
      <p className="font-semibold">{t("What changed since you added them")}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">{changes.slice(0, 12).map((c, i) => <li key={c.key + c.kind + i}>{t(c.text, { ...c.vars, since: formatDate(c.vars.since, t.lang) })}</li>)}</ul>
    </div>
  );
}

export function PortfolioTracker({ lens = null }: { lens?: string | null }) {
  const t = useT();
  const [portfolios, save, inAccount] = useLocal<Portfolio[]>("portfolios", []);
  const keys = useMemo(() => [...new Set(portfolios.flatMap((p) => p.positions.map((x) => x.key)))], [portfolios]);
  const rows = useRows(keys);
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<{ etf_key: string; name: string; ticker: string | null }[]>([]);
  const [draft, setDraft] = useState({ portfolio: "", key: "", name: "", quantity: 10, price: 100, date: new Date().toISOString().slice(0, 10), side: "buy" as "buy" | "sell", fee: 0 });

  useEffect(() => {
    if (search.trim().length < 2) { setHits([]); return; }
    const timer = setTimeout(() => fetch(`/api/v1/search?q=${encodeURIComponent(search)}`).then((r) => r.json()).then((b) => setHits(b.results)).catch(() => undefined), 150);
    return () => clearTimeout(timer);
  }, [search]);

  const addPosition = (id: string) => {
    if (!draft.key || draft.quantity <= 0 || draft.price <= 0) return;
    save(portfolios.map((p) => p.id !== id ? p : { ...p, positions: [...p.positions, { id: newId(), key: draft.key, quantity: draft.quantity, price: draft.price, date: draft.date, side: draft.side, fee: draft.fee }] }));
    setDraft({ ...draft, key: "", name: "" });
    setSearch("");
  };

  return (
    <div className="flex flex-col gap-6">
      <p className="text-muted">{t("These are hypothetical portfolios you enter yourself, and they are not linked to any brokerage account. ")}{t(inAccount ? ACCOUNT_NOTE : DEVICE_NOTE)}</p>
      <DueTopUps portfolios={portfolios} rows={rows} onChange={(next) => save(portfolios.map((o) => (o.id === next.id ? next : o)))} />
      <div className="flex flex-wrap gap-2"><button type="button" className="btn btn-primary" onClick={() => save([...portfolios, { id: newId(), name: `Portfolio ${portfolios.length + 1}`, positions: [] }])}>{t("Create portfolio")}</button><Link href="/portfolio/build" className="btn btn-quiet no-underline">{t("Build one with AI")}</Link></div>
      {portfolios.length === 0 ? (
        <div className="panel flex flex-col gap-2 p-5">
          <p className="font-semibold">{t("You have no portfolios yet.")}</p>
          <p className="text-muted">{t("Not sure where to start? Describe what you want or answer a short questionnaire, and get a suggested portfolio of real ETFs with a plan to put it in place.")}</p>
          <Link href="/portfolio/build" className="btn btn-primary self-start no-underline">{t("Build a portfolio")}</Link>
        </div>
      ) : null}
      {portfolios.map((p) => {
        const hasSales = p.positions.some((x) => x.side === "sell");
        const lines = p.positions.map((x) => {
          const r = rows[x.key];
          const value = r?.nav != null && x.side !== "sell" ? r.nav * x.quantity : null;
          const cost = x.price * x.quantity;
          return { x, r, value, cost, gain: value != null ? value - cost : null };
        });
        const priced = lines.filter((l) => l.value != null);
        const currencies = new Set(priced.map((l) => l.r!.nav_currency));
        const single = currencies.size === 1 ? [...currencies][0] : null;
        const totalValue = priced.reduce((s, l) => s + l.value!, 0);
        const totalCost = priced.reduce((s, l) => s + l.cost, 0);
        return (
          <section key={p.id}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <input aria-label={t("Portfolio name")} className="field max-w-xs font-semibold" value={p.name} onChange={(e) => save(portfolios.map((o) => (o.id === p.id ? { ...o, name: e.target.value } : o)))} />
              <button type="button" className="btn btn-quiet" onClick={() => save(portfolios.filter((o) => o.id !== p.id))}>{t("Delete portfolio")}</button>
            </div>
            {priced.length && single && !hasSales ? (
              <p className="data mb-2 font-semibold" role="status">{t("Value ")}{totalValue.toLocaleString("en-GB", { maximumFractionDigits: 0 })} {single}, {totalValue - totalCost >= 0 ? "up" : "down"} {Math.abs(totalValue - totalCost).toLocaleString("en-GB", { maximumFractionDigits: 0 })} {single} ({formatSignedPct(((totalValue - totalCost) / totalCost) * 100)}){priced.length < lines.length ? t(", for the {n} of {total} positions with a NAV", { n: priced.length, total: lines.length }) : ""}</p>
            ) : priced.length ? <p className="mb-2 text-muted">{t("This portfolio mixes currencies, so no total is shown yet.")}</p> : null}
            {lines.length ? (
              <div className="overflow-x-auto">
                <table className="table-data">
                  <thead><tr><th>{t("ETF")}</th><th>{t("Operation")}</th><th className="num">{t("Quantity")}</th><th className="num">{t("Your price")}</th><th className="num">{t("Latest NAV")}</th><th className="num">{t("Value")}</th><th className="num">{t("Gain or loss")}</th><th aria-label={t("Remove")} /></tr></thead>
                  <tbody>
                    {lines.map(({ x, r, value, gain }) => (
                      <tr key={x.id}>
                        <td className="min-w-[14rem]"><Link className="font-medium no-underline hover:underline" href={`/etfs/${x.key}`}>{r?.name ?? x.key}</Link><span className="block text-[0.85rem] text-muted">{x.side === "sell" ? t("Sold ") : t("Bought ")}{formatDate(x.date, t.lang)}</span></td>
                        <td>{x.side === "sell" ? t("Sale") : t("Purchase")}{x.fee ? <span className="block text-[0.75rem] text-muted">{t("Fee")} {x.fee}</span> : null}</td>
                        <td className="num">{x.quantity}</td>
                        <td className="num">{x.price.toFixed(2)}</td>
                        <td className="num whitespace-nowrap">{r?.nav != null ? `${r.nav.toFixed(2)} ${r.nav_currency}` : MISSING}</td>
                        <td className="num">{value != null ? value.toLocaleString("en-GB", { maximumFractionDigits: 0 }) : MISSING}</td>
                        <td className={`num ${gain == null ? "" : gain >= 0 ? "text-up" : "text-down"}`}>{gain != null ? gain.toLocaleString("en-GB", { maximumFractionDigits: 0 }) : MISSING}</td>
                        <td><button type="button" aria-label={t("Remove position")} className="cursor-pointer p-1 text-muted hover:text-down" onClick={() => save(portfolios.map((o) => (o.id === p.id ? { ...o, positions: o.positions.filter((y) => y.id !== x.id) } : o)))}><Trash2 size={16} aria-hidden /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            <PortfolioInsight positions={netPositions(p.positions)} />
            <PlanEditor portfolio={p} rows={rows} currency={lensCountry(lens)?.currency ?? "EUR"} onChange={(next) => save(portfolios.map((o) => (o.id === p.id ? next : o)))} />
            {p.positions.length ? (
              <p className="mt-3 flex flex-wrap gap-2">
                <Link className="btn btn-quiet" href={`/portfolio/doctor?p=${p.id}`}>{t("Review this portfolio")}</Link>
                <Link className="btn btn-quiet" href={`/tools/simulator?p=${p.id}`}>{t("Simulate its future")}</Link>
                <Link className="btn btn-quiet" href={`/dashboard?p=${p.id}`}>{t("Open the dashboard")}</Link>
              </p>
            ) : null}
            <PerformancePanel portfolio={p} rows={rows} onChange={(next) => save(portfolios.map((o) => (o.id === p.id ? next : o)))} />
            <TradesChartPanel portfolio={p} rows={rows} />
            <AccountPanel portfolio={p} lens={lens} onChange={(next) => save(portfolios.map((o) => (o.id === p.id ? next : o)))} />
            <TaxAdvicePanel portfolio={p} rows={rows} lens={lens} />
            <RebalancePanel portfolio={p} rows={rows} onChange={(next) => save(portfolios.map((o) => (o.id === p.id ? next : o)))} />
            <JournalPanel portfolio={p} rows={rows} onChange={(next) => save(portfolios.map((o) => (o.id === p.id ? next : o)))} />
            <ImportPanel onImport={(positions) => save(portfolios.map((o) => (o.id === p.id ? { ...o, positions: [...o.positions, ...positions] } : o)))} />
            {p.positions.length ? <ShareButton portfolio={p} rows={rows} /> : null}
            <div className="mt-3 rounded-xl border border-line bg-surface p-3">
              <p className="mb-2 font-semibold">{t("Add a position")}</p>
              <div className="grid gap-2 md:grid-cols-[2fr_auto_1fr_1fr_0.7fr_1fr_auto]">
                <div className="relative">
                  <input aria-label={t("Find an ETF")} placeholder={t("Find an ETF")} className="field" value={draft.portfolio === p.id ? (draft.name || search) : ""} onFocus={() => setDraft({ ...draft, portfolio: p.id })} onChange={(e) => { setDraft({ ...draft, portfolio: p.id, key: "", name: "" }); setSearch(e.target.value); }} />
                  {draft.portfolio === p.id && hits.length && !draft.key ? (
                    <ul className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-line bg-surface shadow-lg">
                      {hits.map((h) => <li key={h.etf_key}><button type="button" className="w-full cursor-pointer px-3 py-2 text-left hover:bg-sunken" onClick={() => setDraft({ ...draft, key: h.etf_key, name: h.name })}>{h.name}</button></li>)}
                    </ul>
                  ) : null}
                </div>
                <select aria-label={t("Operation")} className="field" value={draft.side} onChange={(e) => setDraft({ ...draft, side: e.target.value as "buy" | "sell" })}><option value="buy">{t("Purchase")}</option><option value="sell">{t("Sale")}</option></select>
                <input aria-label={t("Quantity")} className="field data" type="number" min="0" value={draft.quantity} onChange={(e) => setDraft({ ...draft, quantity: Number(e.target.value) })} />
                <input aria-label={t("Purchase price")} className="field data" type="number" min="0" step="0.01" value={draft.price} onChange={(e) => setDraft({ ...draft, price: Number(e.target.value) })} />
                <input aria-label={t("Fee")} placeholder={t("Fee")} className="field data" type="number" min="0" step="0.01" value={draft.fee} onChange={(e) => setDraft({ ...draft, fee: Math.max(0, Number(e.target.value)) })} />
                <input aria-label={t("Purchase date")} className="field data" type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
                <button type="button" className="btn btn-primary" disabled={!draft.key || draft.portfolio !== p.id} onClick={() => addPosition(p.id)}>{t("Add")}</button>
              </div>
              <p className="mt-2 text-[0.85rem] text-muted">{t("Enter each purchase and sale with its exact date, price and broker fee, in the ETF's NAV currency. Value uses the latest issuer NAV, so ETFs without one show a dash. Gains and the yearly return (XIRR) appear above.")}</p>
            </div>
          </section>
        );
      })}
    </div>
  );
}
