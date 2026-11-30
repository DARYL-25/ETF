"use client";

import { useEffect, useState } from "react";
import { BellRing, CalendarClock } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import { formatMoney } from "@/lib/format";
import { defaultSplit, dueMonths, planDate, splitAmount, thisMonth, type SavingsPlan } from "@/lib/portfolio/savings-plan";
import type { Portfolio } from "./portfolio-tools";

type Row = { name: string; nav: number | null; nav_currency: string | null };
const newId = () => Math.random().toString(36).slice(2, 10);
const monthLabel = (month: string, lang: string) => new Date(`${month}-15`).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { month: "long", year: "numeric" });

/** Banners at the top of the tracker for every monthly top-up that is due and not yet recorded. */
export function DueTopUps({ portfolios, rows, onChange }: { portfolios: Portfolio[]; rows: Record<string, Row>; onChange: (p: Portfolio) => void }) {
  const t = useT();
  const due = portfolios.flatMap((p) => (p.plan ? dueMonths(p.plan).map((month) => ({ p, month })) : []));
  if (!due.length) return null;
  return (
    <div className="flex flex-col gap-3" role="region" aria-label={t("Monthly top-ups due")}>
      {due.map(({ p, month }) => <DueTopUp key={`${p.id}-${month}`} portfolio={p} month={month} rows={rows} onChange={onChange} />)}
    </div>
  );
}

function DueTopUp({ portfolio, month, rows, onChange }: { portfolio: Portfolio; month: string; rows: Record<string, Row>; onChange: (p: Portfolio) => void }) {
  const t = useT();
  const plan = portfolio.plan!;
  const [open, setOpen] = useState(false);
  const amounts = splitAmount(plan);
  const [date, setDate] = useState(planDate(plan, month));
  const [lines, setLines] = useState(() => Object.fromEntries(Object.entries(amounts).map(([k, amount]) => {
    const price = rows[k]?.nav ?? 0;
    return [k, { amount, price, quantity: price ? Number((amount / price).toFixed(4)) : 0, fee: 0, edited: false }];
  })));
  const upd = (k: string, patch: Partial<(typeof lines)[string]>) => setLines((x) => {
    const next = { ...x[k], ...patch };
    // The quantity follows the amount and price until the reader types their own.
    if (!next.edited && next.price > 0) next.quantity = Number((next.amount / next.price).toFixed(4));
    return { ...x, [k]: next };
  });
  // Prices arrive after the first render: fill those still empty with the latest NAV.
  useEffect(() => {
    for (const k of Object.keys(lines)) if (!lines[k].price && rows[k]?.nav) upd(k, { price: rows[k]!.nav! });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  const finish = (record: boolean) => {
    const positions = record ? Object.entries(lines).filter(([, l]) => l.quantity > 0 && l.price > 0).map(([key, l]) => ({ id: newId(), key, quantity: l.quantity, price: l.price, date, side: "buy" as const, fee: l.fee || undefined })) : [];
    onChange({ ...portfolio, positions: [...portfolio.positions, ...positions], plan: { ...plan, done: [...plan.done, month] } });
  };
  const ready = Object.values(lines).some((l) => l.quantity > 0 && l.price > 0);
  return (
    <div className="rounded-2xl border border-pine/40 bg-pine/5 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <BellRing size={18} className="text-pine" aria-hidden />
        <p className="flex-1 font-semibold">{t("Monthly top-up due for {name}: {amount}, {month}", { name: portfolio.name, amount: formatMoney(plan.amount, plan.currency, t.lang), month: monthLabel(month, t.lang) })}</p>
        {!open ? <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>{t("It's done: enter the prices")}</button> : null}
        <button type="button" className="btn btn-quiet" onClick={() => finish(false)}>{t("Skip this month")}</button>
      </div>
      {open ? (
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-[0.88rem] text-muted">{t("Enter what your broker executed. The price is prefilled with the latest NAV; replace it with your exact price per share, in the fund's trading currency.")}</p>
          <label className="flex items-center gap-2 text-[0.9rem]">{t("Date")}<input type="date" className="field data w-44" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <div className="overflow-x-auto">
            <table className="table-data">
              <thead><tr><th>{t("ETF")}</th><th className="num">{t("Amount")}</th><th className="num">{t("Price per share")}</th><th className="num">{t("Quantity")}</th><th className="num">{t("Fee")}</th></tr></thead>
              <tbody>
                {Object.entries(lines).map(([k, l]) => (
                  <tr key={k}>
                    <td className="min-w-[12rem]">{rows[k]?.name ?? k}{rows[k]?.nav_currency ? <span className="block text-[0.78rem] text-muted">{rows[k]!.nav_currency}</span> : null}</td>
                    <td className="num"><input aria-label={t("Amount")} type="number" min={0} step="0.01" className="field data w-28" value={l.amount} onChange={(e) => upd(k, { amount: Math.max(0, Number(e.target.value)) })} /></td>
                    <td className="num"><input aria-label={t("Price per share")} type="number" min={0} step="0.0001" className="field data w-28" value={l.price || ""} onChange={(e) => upd(k, { price: Math.max(0, Number(e.target.value)) })} /></td>
                    <td className="num"><input aria-label={t("Quantity")} type="number" min={0} step="0.0001" className="field data w-28" value={l.quantity || ""} onChange={(e) => upd(k, { quantity: Math.max(0, Number(e.target.value)), edited: true })} /></td>
                    <td className="num"><input aria-label={t("Fee")} type="number" min={0} step="0.01" className="field data w-24" value={l.fee || ""} onChange={(e) => upd(k, { fee: Math.max(0, Number(e.target.value)) })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => finish(true)}>{t("Add these purchases")}</button>
            <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)}>{t("Cancel")}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Sets up, changes or stops the monthly plan of one portfolio. */
export function PlanEditor({ portfolio, rows, currency, onChange }: { portfolio: Portfolio; rows: Record<string, Row>; currency: string; onChange: (p: Portfolio) => void }) {
  const t = useT();
  const keys = [...new Set(portfolio.positions.map((x) => x.key))];
  const plan = portfolio.plan;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<SavingsPlan>(() => plan ?? { amount: 200, currency, day: 5, split: defaultSplit(keys, portfolio.targets), since: thisMonth(), done: [] });
  if (!keys.length) return null;
  const total = Object.values(draft.split).reduce((s, v) => s + (v || 0), 0);
  const start = () => { setDraft(plan ?? { amount: 200, currency, day: 5, split: defaultSplit(keys, portfolio.targets), since: thisMonth(), done: [] }); setEditing(true); };
  const saveDraft = () => {
    // A new plan starts with the next run date: this month if its day is still ahead, otherwise next month.
    const now = new Date();
    const since = plan ? draft.since : now.getDate() <= draft.day ? thisMonth(now) : thisMonth(new Date(now.getFullYear(), now.getMonth() + 1, 1));
    onChange({ ...portfolio, plan: { ...draft, since, split: Object.fromEntries(Object.entries(draft.split).filter(([, v]) => v > 0)) } });
    setEditing(false);
  };
  return (
    <div className="mt-3 rounded-xl border border-line bg-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <CalendarClock size={17} className="text-pine" aria-hidden />
        <p className="flex-1 font-semibold">{plan ? t("Monthly savings plan: {amount} on day {day}", { amount: formatMoney(plan.amount, plan.currency, t.lang), day: plan.day }) : t("Monthly savings plan")}</p>
        {!editing ? <button type="button" className="btn btn-quiet" onClick={start}>{plan ? t("Change") : t("Set one up")}</button> : null}
        {plan && !editing ? <button type="button" className="btn btn-quiet" onClick={() => onChange({ ...portfolio, plan: undefined })}>{t("Stop")}</button> : null}
      </div>
      {!plan && !editing ? <p className="mt-1 text-[0.85rem] text-muted">{t("Invest the same amount every month. Each month a reminder appears at the top of this page; once your broker has bought, you enter the exact price and the portfolio is up to date.")}</p> : null}
      {editing ? (
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex flex-wrap gap-3">
            <label className="flex flex-col gap-1 text-[0.9rem]">{t("Amount each month ({currency})", { currency: draft.currency })}<input type="number" min={1} className="field data w-36" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: Math.max(0, Number(e.target.value)) })} /></label>
            <label className="flex flex-col gap-1 text-[0.9rem]">{t("Day of the month")}<input type="number" min={1} max={28} className="field data w-24" value={draft.day} onChange={(e) => setDraft({ ...draft, day: Math.min(28, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} /></label>
          </div>
          <div className="grid gap-2">
            {keys.map((k) => (
              <label key={k} className="flex items-center justify-between gap-2 text-[0.9rem]"><span className="min-w-0 flex-1 truncate">{rows[k]?.name ?? k}</span>
                <span className="flex items-center gap-1"><input type="number" min={0} max={100} className="field data w-20" value={draft.split[k] ?? 0} onChange={(e) => setDraft({ ...draft, split: { ...draft.split, [k]: Math.min(100, Math.max(0, Number(e.target.value))) } })} />%</span>
              </label>
            ))}
          </div>
          {total !== 100 ? <p className="text-[0.85rem] text-warn-ink">{t("The shares add up to {n}%. They are scaled to 100%.", { n: total })}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" disabled={!draft.amount || !total} onClick={saveDraft}>{t("Save the plan")}</button>
            <button type="button" className="btn btn-quiet" onClick={() => setEditing(false)}>{t("Cancel")}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
