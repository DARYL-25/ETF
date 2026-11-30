"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, Sparkles, Wand2 } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import { formatMoney, formatPct } from "@/lib/format";
import { useLocal } from "./local-store";
import type { Portfolio } from "./portfolio-tools";
import type { Profile, BuiltHolding, AssetClass } from "@/lib/portfolio/builder";
import { LENS_COUNTRIES, lensCountry } from "@/lib/lens";
import { thisMonth } from "@/lib/portfolio/savings-plan";

type Result = {
  holdings: BuiltHolding[]; classes: Record<AssetClass, number>; blended_fee_pct: number | null; currency: string; summary: string;
  reasons: string[]; risks: string[]; plan: string[]; ai_plan: string[]; aiUsed: boolean; missing: string[]; hypothetical: boolean; disclaimer: string;
};
type Opt<V> = { value: V; label: string; hint?: string };

const IDK = "unknown" as const;
const CLASS_LABEL: Record<AssetClass, string> = { equity: "Shares", bonds: "Bonds", money_market: "Money market", gold: "Gold", real_estate: "Real estate" };
const CLASS_COLOR: Record<AssetClass, string> = { equity: "bg-pine", bonds: "bg-sky-500", money_market: "bg-slate-400", gold: "bg-amber-400", real_estate: "bg-violet-500" };
const REGIONS = [["us", "United States"], ["europe", "Europe"], ["switzerland", "Switzerland"], ["japan", "Japan"], ["asia_pacific", "Asia-Pacific"], ["emerging", "Emerging markets"]] as const;
const THEMES: [string, string][] = [["technology", "Technology"], ["healthcare", "Healthcare"], ["financials", "Financials"], ["energy", "Energy"], ["infrastructure", "Infrastructure"], ["clean-energy", "Clean energy"], ["ai", "Artificial intelligence"], ["semiconductors", "Semiconductors"], ["defense", "Defence"], ["robotics", "Robotics"], ["cybersecurity", "Cybersecurity"], ["biotech", "Biotech"], ["water", "Water"], ["consumer-luxury", "Consumer and luxury"], ["metals-mining", "Metals and mining"], ["nuclear-uranium", "Nuclear and uranium"]];
const QUICK_EXAMPLES = [
  "I'm 25, I want maximum long-term growth, simple to manage, 300 a month",
  "Prudent portfolio for 5 years, I want to protect my capital",
  "Dividend income to top up my retirement, ESG only",
  "Diversified across several ETF providers, with a tilt to AI and healthcare",
];

function Choice<V extends string | number>({ options, value, onChange, multi = false }: { options: Opt<V>[]; value: V | V[] | undefined; onChange: (v: V | V[]) => void; multi?: boolean }) {
  const t = useT();
  const on = (v: V) => (Array.isArray(value) ? value.includes(v) : value === v);
  const click = (v: V) => {
    if (!multi) return onChange(v);
    // "I don't know" clears the other choices.
    if (v === IDK) return onChange(IDK as V);
    const list = Array.isArray(value) ? value : [];
    onChange(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  };
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={on(o.value)} onClick={() => click(o.value)}
          className={`rounded-xl border px-3.5 py-2 text-left text-[0.92rem] transition-colors ${on(o.value) ? "border-pine bg-pine/10 font-semibold text-ink" : "border-line bg-surface hover:border-pine"}`}>
          {t(o.label)}{o.hint ? <span className="block text-[0.78rem] font-normal text-muted">{t(o.hint)}</span> : null}
        </button>
      ))}
    </div>
  );
}

const unknownOpt = (label = "I don't know"): Opt<typeof IDK> => ({ value: IDK, label });

type Account = NonNullable<Profile["account"]>;
/** Accounts with rules on what they may hold, by country. Everyone has an ordinary account. */
function accountOpts(country: string | undefined): Opt<Account>[] {
  const standard: Opt<Account> = { value: "standard", label: "Ordinary brokerage account" };
  if (country === "FR") return [{ value: "standard", label: "Securities account (CTO)" }, { value: "pea", label: "PEA", hint: "Share funds eligible for the PEA only" }, { value: "assurance_vie", label: "Assurance-vie", hint: "Only the funds your insurer offers" }, unknownOpt()];
  if (country === "CH") return [standard, { value: "pillar3a", label: "Pillar 3a", hint: "Only the funds your 3a provider offers" }, unknownOpt()];
  return [standard, unknownOpt()];
}

/** Where the investor lives and which account the money goes in: funds they cannot buy there are left out. */
function WhereStep({ p, set }: { p: Partial<Profile>; set: (patch: Partial<Profile>) => void }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-[0.92rem] font-semibold">{t("Country where you live")}
        <select className="field max-w-xs font-normal" value={p.country ?? ""} onChange={(e) => set({ country: e.target.value || undefined, account: undefined })}>
          <option value="">{t("Not listed")}</option>
          {LENS_COUNTRIES.map((c) => <option key={c.code} value={c.code}>{t(c.name)}</option>)}
        </select>
      </label>
      <div><p className="mb-2 font-semibold">{t("Which account will hold it?")}</p>
        <Choice options={accountOpts(p.country)} value={p.account} onChange={(v) => set({ account: v as Profile["account"] })} /></div>
      <p className="text-[0.85rem] text-muted">{t("We leave out funds the ESMA and FINMA registers show are not offered in your country, and for a PEA we keep share funds that Euronext Paris lists as eligible.")}</p>
    </div>
  );
}

/** Three steps or less to a model portfolio: a few words for the quick version, the full questionnaire otherwise. */
export function PortfolioBuilder({ homeCode }: { homeCode: string | null }) {
  const t = useT();
  const [mode, setMode] = useState<"quick" | "full">("quick");
  // The country chosen on entering the site is the starting point; the reader can change it here.
  const [p, setP] = useState<Partial<Profile>>(() => (homeCode ? { country: homeCode } : {}));
  const [ageText, setAgeText] = useState("");
  const country = lensCountry(p.country);
  const currency = country?.currency ?? "EUR";
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const set = (patch: Partial<Profile>) => setP((x) => ({ ...x, ...patch }));

  const build = async () => {
    setBusy(true); setError(""); setResult(null);
    try {
      const r = await fetch("/api/v1/portfolio/build", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...p, country: p.country ?? "", mode }) });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error);
      setResult(body);
      requestAnimationFrame(() => document.getElementById("built")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch (e) {
      setError((e as Error).message || t("The portfolio could not be built. Try again."));
    } finally { setBusy(false); }
  };

  const amounts = (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-[0.92rem] font-semibold">{t("Amount to invest now ({currency})", { currency })}<input type="number" min={0} className="field font-normal" placeholder={t("Optional")} value={p.initial ?? ""} onChange={(e) => set({ initial: e.target.value ? Math.max(0, Number(e.target.value)) : undefined })} /></label>
      <label className="flex flex-col gap-1 text-[0.92rem] font-semibold">{t("Amount each month ({currency})", { currency })}<input type="number" min={0} className="field font-normal" placeholder={t("Optional")} value={p.monthly ?? ""} onChange={(e) => set({ monthly: e.target.value ? Math.max(0, Number(e.target.value)) : undefined })} /></label>
    </div>
  );

  const horizonOpts: Opt<NonNullable<Profile["horizon"]>>[] = [{ value: "lt3", label: "Under 3 years" }, { value: "3to7", label: "3 to 7 years" }, { value: "7to15", label: "7 to 15 years" }, { value: "gt15", label: "More than 15 years" }, unknownOpt()];
  const riskOpts: Opt<number | typeof IDK>[] = [
    { value: 1, label: "1 · Very cautious", hint: "Small swings, low growth" }, { value: 2, label: "2 · Cautious" }, { value: 3, label: "3 · Balanced", hint: "Accepts falls of 20 to 30%" },
    { value: 4, label: "4 · Dynamic" }, { value: 5, label: "5 · Aggressive", hint: "Accepts falls of 50% for more growth" }, unknownOpt(),
  ];
  const complexityOpts: Opt<NonNullable<Profile["complexity"]>>[] = [
    { value: "simple", label: "Simple", hint: "One or two ETFs, the same amount every month" },
    { value: "balanced", label: "Balanced", hint: "Three to five ETFs, rebalanced once a year" },
    { value: "diversified", label: "Diversified", hint: "Up to ten ETFs across several providers, more orders" },
    unknownOpt("No preference"),
  ];

  const steps: { title: string; help?: string; body: React.ReactNode }[] = [
    { title: "Your strategy, constraints and wishes", help: "In your own words. Anything goes: what you want to achieve, what you want to avoid, constraints from your broker or account.", body: (
      <div className="flex flex-col gap-2">
        <textarea className="field min-h-28" maxLength={1500} value={p.strategy ?? ""} placeholder={t("For example: long-term growth, no tobacco, I already own Swiss shares through my pension")} onChange={(e) => set({ strategy: e.target.value || undefined })} />
        <button type="button" className="chip self-start" onClick={() => set({ strategy: undefined })}>{t("No preference")}</button>
      </div>) },
    { title: "Where do you live, and which account?", help: "So we only suggest funds you can buy. We start from the country you chose for the site.", body: <WhereStep p={p} set={set} /> },
    { title: "What is this money for?", help: "Choose all that apply.", body: <Choice multi options={[{ value: "growth", label: "Grow my wealth" }, { value: "retirement", label: "Retirement" }, { value: "income", label: "A regular income" }, { value: "purchase", label: "A big purchase, such as a home" }, { value: "education", label: "Children's education" }, { value: "preserve", label: "Protect what I have" }, { value: "other", label: "Other" }, unknownOpt()]} value={p.goals as never} onChange={(v) => set({ goals: (Array.isArray(v) && v.length ? v : IDK) as Profile["goals"] })} /> },
    { title: "When will you need this money?", body: <Choice options={horizonOpts} value={p.horizon} onChange={(v) => set({ horizon: v as Profile["horizon"] })} /> },
    { title: "How old are you?", help: "Younger investors usually have more time to recover from falls, so they can often take more risk.", body: (
      <div className="flex flex-wrap items-center gap-3">
        {/* Typed freely; a value out of range is only corrected when the field is left, so "25" can be typed digit by digit. */}
        <input type="number" inputMode="numeric" min={14} max={110} className="field w-32" value={ageText}
          onChange={(e) => { const v = e.target.value; setAgeText(v); const n = Math.round(Number(v)); set({ age: v && n >= 14 && n <= 110 ? n : undefined }); }}
          onBlur={() => { if (!ageText) return; const n = Math.min(110, Math.max(14, Math.round(Number(ageText)) || 14)); setAgeText(String(n)); set({ age: n }); }} />
        <button type="button" className="chip" aria-pressed={p.age === IDK} onClick={() => { setAgeText(""); set({ age: IDK }); }}>{t("Prefer not to say")}</button>
      </div>) },
    { title: "How much risk are you willing to take?", body: (
      <div className="flex flex-col gap-4">
        <Choice options={riskOpts} value={p.risk} onChange={(v) => set({ risk: v as Profile["risk"] })} />
        <div><p className="mb-2 font-semibold">{t("If your portfolio fell 30% in a few months, you would…")}</p>
          <Choice options={[{ value: "sell", label: "Sell to stop the losses" }, { value: "wait", label: "Wait for it to recover" }, { value: "buy", label: "Buy more while prices are low" }, unknownOpt()]} value={p.drawdown} onChange={(v) => set({ drawdown: v as Profile["drawdown"] })} /></div>
      </div>) },
    { title: "Will you take money out along the way?", help: "If you need money regularly, funds that pay out dividends and a cash buffer can help.", body: <Choice options={[{ value: "none", label: "No, I will leave it invested" }, { value: "regular", label: "Yes, regularly (an income)" }, { value: "occasional", label: "Yes, from time to time (larger amounts)" }, unknownOpt()]} value={p.withdrawals} onChange={(v) => set({ withdrawals: v as Profile["withdrawals"] })} /> },
    { title: "Split between asset classes", help: "Set a range for each class, or let the AI decide. Empty fields mean no preference.", body: (
      <div className="flex flex-col gap-3">
        <div className="seg self-start" role="radiogroup">
          <button type="button" role="radio" aria-checked={p.assets === "ai" || p.assets === undefined} onClick={() => set({ assets: "ai" })}>{t("Let the AI decide")}</button>
          <button type="button" role="radio" aria-checked={typeof p.assets === "object"} onClick={() => set({ assets: typeof p.assets === "object" ? p.assets : {} })}>{t("Set my own ranges")}</button>
        </div>
        {typeof p.assets === "object" ? (
          <div className="grid gap-2">
            {(Object.keys(CLASS_LABEL) as AssetClass[]).map((c) => {
              const r = (p.assets as Record<string, { min?: number; max?: number }>)[c] ?? {};
              const upd = (k: "min" | "max", v: string) => set({ assets: { ...(p.assets as object), [c]: { ...r, [k]: v === "" ? undefined : Math.min(100, Math.max(0, Number(v))) } } as Profile["assets"] });
              return (
                <div key={c} className="flex flex-wrap items-center gap-2">
                  <span className="w-32 font-semibold">{t(CLASS_LABEL[c])}</span>
                  <label className="flex items-center gap-1 text-[0.9rem]">{t("min")}<input type="number" min={0} max={100} className="field w-20" value={r.min ?? ""} onChange={(e) => upd("min", e.target.value)} />%</label>
                  <label className="flex items-center gap-1 text-[0.9rem]">{t("max")}<input type="number" min={0} max={100} className="field w-20" value={r.max ?? ""} onChange={(e) => upd("max", e.target.value)} />%</label>
                  <span className="text-[0.8rem] text-muted">{t("Same number twice for an exact share")}</span>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>) },
    { title: "Geographies", help: "Give a weight to the regions you want, or let the AI follow world markets.", body: (
      <div className="flex flex-col gap-3">
        <div className="seg self-start" role="radiogroup">
          <button type="button" role="radio" aria-checked={p.regions === "ai" || p.regions === undefined} onClick={() => set({ regions: "ai" })}>{t("Let the AI decide")}</button>
          <button type="button" role="radio" aria-checked={typeof p.regions === "object"} onClick={() => set({ regions: typeof p.regions === "object" ? p.regions : {} })}>{t("Set my own weights")}</button>
        </div>
        {typeof p.regions === "object" ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {REGIONS.map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-2"><span>{t(label)}</span>
                <span className="flex items-center gap-1"><input type="number" min={0} max={100} className="field w-20" value={(p.regions as Record<string, number>)[k] ?? ""} onChange={(e) => set({ regions: { ...(p.regions as object), [k]: e.target.value === "" ? undefined : Math.min(100, Math.max(0, Number(e.target.value))) } as Profile["regions"] })} />%</span>
              </label>
            ))}
            <p className="text-[0.8rem] text-muted sm:col-span-2">{t("Weights apply to the shares part and are scaled to add up to 100.")}</p>
          </div>
        ) : null}
      </div>) },
    { title: "Sectors, industries and themes", help: "Choose what to emphasise. Broad index funds cannot leave out a sector, so what you avoid is noted for the AI.", body: (
      <div className="flex flex-col gap-4">
        <div><p className="mb-2 font-semibold">{t("Emphasise")}</p><Choice multi options={THEMES.map(([value, label]) => ({ value, label }))} value={Array.isArray(p.themes) ? p.themes : []} onChange={(v) => set({ themes: (Array.isArray(v) ? v : []) as string[] })} /></div>
        <label className="flex items-start gap-2.5 text-[0.95rem]">
          <input type="checkbox" className="mt-1 size-4 accent-[var(--color-pine)]" checked={Boolean(p.themesAi)} onChange={(e) => set({ themesAi: e.target.checked })} />
          <span>{t("Let the AI complete the allocation with other themes that fit my profile")}<span className="block text-[0.8rem] text-muted">{t("Unticked, only the themes you chose are used, each at 10% at most.")}</span></span>
        </label>
        <div><p className="mb-2 font-semibold">{t("Avoid if possible")}</p><Choice multi options={[...THEMES.map(([value, label]) => ({ value, label })), { value: "tobacco", label: "Tobacco" }, { value: "weapons", label: "Weapons" }, { value: "fossil-fuels", label: "Fossil fuels" }]} value={p.avoid} onChange={(v) => set({ avoid: (Array.isArray(v) ? v : []) as string[] })} /></div>
      </div>) },
    { title: "Investment style", help: "Choose all that apply.", body: <Choice multi options={[{ value: "growth", label: "Growth", hint: "Fast-growing companies, often technology" }, { value: "dividend", label: "Dividend", hint: "Companies that pay out income" }, { value: "value", label: "Value", hint: "Companies priced low against their earnings" }, { value: "quality", label: "Quality", hint: "Profitable companies with little debt" }, { value: "low_volatility", label: "Low volatility", hint: "Steadier shares" }, { value: "small_caps", label: "Small companies" }, { value: "blend", label: "A bit of everything" }, unknownOpt()]} value={p.styles as never} onChange={(v) => set({ styles: (Array.isArray(v) && v.length ? v : IDK) as Profile["styles"] })} /> },
    { title: "Ethical preferences", body: <Choice options={[{ value: "none", label: "None" }, { value: "esg", label: "ESG screens", hint: "Leaves out the worst-rated companies" }, { value: "shariah", label: "Shariah-compliant" }, unknownOpt("No preference")]} value={p.ethics} onChange={(v) => set({ ethics: v as Profile["ethics"] })} /> },
    { title: "Simple or diversified?", help: "A single world ETF and the same amount every month is often enough. More funds spread you across providers and styles, at the cost of more orders and follow-up.", body: <Choice options={complexityOpts} value={p.complexity} onChange={(v) => set({ complexity: v as Profile["complexity"] })} /> },
    { title: "How much will you invest?", help: "Optional. Without amounts we show a hypothetical 10,000.", body: amounts },
  ];

  return (
    <div className="flex flex-col gap-8">
      <div className="seg self-start" role="tablist" aria-label={t("How to build it")}>
        <button type="button" role="tab" aria-selected={mode === "quick"} onClick={() => setMode("quick")}><Sparkles size={14} aria-hidden />{t("Quick: describe it")}</button>
        <button type="button" role="tab" aria-selected={mode === "full"} onClick={() => setMode("full")}><Wand2 size={14} aria-hidden />{t("Full questionnaire")}</button>
      </div>

      {mode === "quick" ? (
        <section className="panel flex max-w-3xl flex-col gap-5 p-5 sm:p-7">
          <div>
            <h2 className="text-[1.3rem]">{t("Describe the portfolio you want")}</h2>
            <p className="text-muted">{t("Your goals, constraints, strategy or what you want to focus on. The AI suggests a full portfolio of real ETFs and how to put it in place.")}</p>
          </div>
          <textarea className="field min-h-28" maxLength={1500} value={p.strategy ?? ""} onChange={(e) => set({ strategy: e.target.value || undefined })} placeholder={t("For example: I'm 30, long-term growth, simple, a bit of healthcare, 500 a month")} />
          <div className="flex flex-wrap gap-2">{QUICK_EXAMPLES.map((ex) => <button key={ex} type="button" className="chip" onClick={() => set({ strategy: t(ex) })}>{t(ex)}</button>)}</div>
          <WhereStep p={p} set={set} />
          <div><p className="mb-2 font-semibold">{t("Horizon")}</p><Choice options={horizonOpts} value={p.horizon} onChange={(v) => set({ horizon: v as Profile["horizon"] })} /></div>
          <div><p className="mb-2 font-semibold">{t("Risk")}</p><Choice options={riskOpts} value={p.risk} onChange={(v) => set({ risk: v as Profile["risk"] })} /></div>
          <div><p className="mb-2 font-semibold">{t("Simple or diversified?")}</p><Choice options={complexityOpts} value={p.complexity} onChange={(v) => set({ complexity: v as Profile["complexity"] })} /></div>
          {amounts}
          <button type="button" className="btn btn-primary self-start" disabled={busy || !(p.strategy || p.horizon || p.risk)} onClick={build}>{busy ? t("Building…") : t("Suggest a portfolio")}</button>
        </section>
      ) : (
        <section className="panel flex max-w-3xl flex-col gap-5 p-5 sm:p-7">
          <div className="flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-pine transition-[width]" style={{ width: `${((step + 1) / steps.length) * 100}%` }} /></div>
            <span className="data text-[0.85rem] text-muted">{t("Question {n} of {total}", { n: step + 1, total: steps.length })}</span>
          </div>
          <div>
            <h2 className="text-[1.3rem]">{t(steps[step].title)}</h2>
            {steps[step].help ? <p className="text-muted">{t(steps[step].help!)}</p> : null}
          </div>
          {steps[step].body}
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <button type="button" className="btn btn-quiet" disabled={step === 0} onClick={() => setStep((s) => s - 1)}><ArrowLeft size={15} aria-hidden />{t("Back")}</button>
            {step < steps.length - 1 ? (
              <button type="button" className="btn btn-primary" onClick={() => setStep((s) => s + 1)}>{t("Next")}<ArrowRight size={15} aria-hidden /></button>
            ) : (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={build}>{busy ? t("Building…") : t("Build my portfolio")}</button>
            )}
            {step < steps.length - 1 ? <button type="button" className="ml-auto text-[0.9rem] text-muted underline" disabled={busy} onClick={build}>{t("Skip the rest and build now")}</button> : null}
          </div>
        </section>
      )}

      {error ? <p role="alert" className="max-w-3xl rounded-xl bg-warn-bg px-4 py-3 text-warn-ink">{error}</p> : null}
      {busy ? <p role="status" className="text-muted">{t("Choosing an allocation and real ETFs from our database…")}</p> : null}
      {result ? <BuiltPortfolio result={result} home={country?.name ?? null} account={p.account} /> : null}
    </div>
  );
}

function BuiltPortfolio({ result, home, account }: { result: Result; home: string | null; account: Profile["account"] }) {
  const t = useT();
  const [portfolios, save] = useLocal<Portfolio[]>("portfolios", []);
  const [saved, setSaved] = useState<string | null>(null);
  const c = result.currency;
  const keep = () => {
    const id = Math.random().toString(36).slice(2, 10);
    const date = new Date().toISOString().slice(0, 10);
    const positions = result.holdings.filter((h) => h.quantity && h.nav).map((h) => ({ id: Math.random().toString(36).slice(2, 10), key: h.key, quantity: h.quantity!, price: h.nav!, date, side: "buy" as const }));
    const targets = Object.fromEntries(result.holdings.map((h) => [h.key, h.weight]));
    const name = `${t("Suggested portfolio")} ${date}`;
    // A monthly amount becomes a savings plan, with a reminder each month to record the purchases.
    const monthly = result.holdings.reduce((sum, h) => sum + (h.monthly ?? 0), 0);
    const now = new Date();
    const plan = monthly > 0 ? { amount: monthly, currency: c, day: 5, split: targets, since: thisMonth(now.getDate() <= 5 ? now : new Date(now.getFullYear(), now.getMonth() + 1, 1)), done: [] } : undefined;
    save([...portfolios, { id, name, positions, targets, threshold: 5, plan, note: result.hypothetical ? t("Built with the portfolio builder, on a hypothetical 10,000.") : t("Built with the portfolio builder.") }]);
    setSaved(id);
  };
  return (
    <section id="built" className="arrive flex scroll-mt-24 flex-col gap-6">
      <div>
        <h2 className="text-[1.6rem]">{t("Your suggested portfolio")}</h2>
        <p className="text-muted">{result.aiUsed ? t("Allocation from our rules, adjusted and explained by AI; every fund comes from our database.") : t("Allocation from our rules; every fund comes from our database. The AI was not available for an explanation.")}{home ? ` ${t("Funds chosen for an investor in {country}.", { country: home })}` : ""}</p>
      </div>
      <div className="flex h-4 w-full max-w-3xl overflow-hidden rounded-full" aria-hidden>
        {(Object.keys(result.classes) as AssetClass[]).filter((k) => result.classes[k] > 0).map((k) => <div key={k} className={CLASS_COLOR[k]} style={{ width: `${result.classes[k]}%` }} />)}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[0.9rem]">
        {(Object.keys(result.classes) as AssetClass[]).filter((k) => result.classes[k] > 0).map((k) => <li key={k} className="flex items-center gap-1.5"><span className={`size-2.5 rounded-full ${CLASS_COLOR[k]}`} />{t(CLASS_LABEL[k])} <b>{result.classes[k]}%</b></li>)}
        {result.blended_fee_pct !== null ? <li className="text-muted">{t("Blended yearly fee")} <b className="text-ink">{formatPct(result.blended_fee_pct)}</b></li> : null}
      </ul>
      {result.summary ? <p className="max-w-[75ch] whitespace-pre-line leading-relaxed">{result.summary}</p> : null}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-left text-[0.92rem]">
          <thead className="text-[0.8rem] text-muted"><tr><th className="py-2 pr-3">{t("Weight")}</th><th className="pr-3">{t("Role")}</th><th className="pr-3">{t("ETF")}</th><th className="pr-3 text-right">{t("Fee")}</th><th className="pr-3 text-right">{result.hypothetical ? t("On 10,000") : t("Now")}</th><th className="text-right">{t("Monthly")}</th></tr></thead>
          <tbody>
            {result.holdings.map((h) => (
              <tr key={h.key} className="border-t border-line align-top">
                <td className="data py-2.5 pr-3 font-semibold">{h.weight}%</td>
                <td className="pr-3 py-2.5"><span className="font-semibold">{t(h.sleeve_label)}</span>{h.why ? <span className="block text-[0.8rem] text-muted">{t(h.why)}</span> : null}</td>
                <td className="pr-3 py-2.5"><Link href={`/etfs/${h.key}`} className="font-semibold no-underline hover:text-pine">{h.name}</Link><span className="data block text-[0.8rem] text-muted">{[h.ticker, h.isin, h.issuer, h.income === "distributing" ? t("Distributing") : h.income === "accumulating" ? t("Accumulating") : null].filter(Boolean).join(" · ")}</span>
                  {account === "pea" ? <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[0.75rem] font-semibold ${h.outside_account ? "bg-warn-bg text-warn-ink" : "bg-pine/10 text-pine"}`}>{h.outside_account ? t("Outside the PEA") : t("PEA-eligible")}</span> : null}</td>
                <td className="data pr-3 py-2.5 text-right">{formatPct(h.fee_pct)}</td>
                <td className="data pr-3 py-2.5 text-right">{formatMoney(h.amount, c, t.lang)}</td>
                <td className="data py-2.5 text-right">{h.monthly !== null ? formatMoney(h.monthly, c, t.lang) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.missing.length ? <p className="text-[0.85rem] text-muted">{t("No fund in our database for: {list}. Its weight went to the largest line.", { list: result.missing.map((m) => t(m)).join(", ") })}</p> : null}

      <div className="grid gap-4 md:grid-cols-2">
        <section className="panel p-5"><h3 className="mb-2 text-[1.1rem]">{t("How to put it in place")}</h3>
          <ol className="list-decimal space-y-1.5 pl-5">{[...result.plan, ...result.ai_plan].map((s) => <li key={s}>{s}</li>)}</ol>
        </section>
        <section className="panel p-5"><h3 className="mb-2 text-[1.1rem]">{t("Why this mix, and its risks")}</h3>
          {result.aiUsed && result.risks.length ? <ul className="list-disc space-y-1.5 pl-5">{result.risks.map((r) => <li key={r}>{r}</li>)}</ul> : null}
          <p className="mb-1 mt-3 text-[0.85rem] font-semibold text-muted">{result.aiUsed ? t("Starting point from our rules, before the AI's adjustments") : t("From our rules")}</p>
          <ul className="list-disc space-y-1 pl-5 text-[0.9rem] text-muted">{result.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </section>
      </div>
      <p className="max-w-[80ch] rounded-xl bg-warn-bg px-4 py-3 text-[0.88rem] text-warn-ink">{result.disclaimer}</p>
      <div className="flex flex-wrap gap-2">
        {saved ? (
          <><span className="btn btn-quiet"><Check size={15} aria-hidden />{t("Saved to your portfolios")}</span><Link className="btn btn-primary no-underline" href={`/portfolio/doctor?p=${saved}`}>{t("Review and assess it")}</Link><Link className="btn btn-quiet no-underline" href="/portfolio">{t("Open the tracker")}</Link></>
        ) : <button type="button" className="btn btn-primary" onClick={keep}>{t("Save as a portfolio")}</button>}
      </div>
    </section>
  );
}
