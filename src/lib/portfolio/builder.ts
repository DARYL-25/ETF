import { z } from "zod";
import { query } from "@/lib/db/client";
import { aiChat, type AiConfig, type AiTurn } from "@/lib/ai/provider";
import { plainText } from "@/lib/ai/plain";
import { findBestEtfs, type Ranked } from "@/lib/assistant/rank";
import type { Intent } from "@/lib/assistant/intent";
import type { LensCountry } from "@/lib/lens";
import { themeBySlug } from "@/lib/etfs/themes";

/**
 * The portfolio builder. A starting allocation comes from transparent rules (age, horizon, risk, withdrawals and
 * any limits the reader set). The AI may adjust it inside the reader's hard limits and explains it; when it breaks
 * a limit or is unavailable, the rule-based allocation stands. Every building block is then filled with a real ETF
 * ranked from our database. Nothing here is personal investment advice, and every result says so.
 */

const unknown = z.literal("unknown");
const pct = z.number().min(0).max(100);
const range = z.object({ min: pct.optional(), max: pct.optional() });

export const profileSchema = z.object({
  mode: z.enum(["quick", "full"]),
  strategy: z.string().max(1500).optional(),
  goals: z.array(z.enum(["growth", "retirement", "income", "purchase", "education", "preserve", "other"])).max(7).or(unknown).optional(),
  horizon: z.enum(["lt3", "3to7", "7to15", "gt15"]).or(unknown).optional(),
  age: z.number().int().min(14).max(110).or(unknown).optional(),
  risk: z.number().int().min(1).max(5).or(unknown).optional(),
  drawdown: z.enum(["sell", "wait", "buy"]).or(unknown).optional(),
  withdrawals: z.enum(["none", "regular", "occasional"]).or(unknown).optional(),
  assets: z.object({ equity: range, bonds: range, money_market: range, gold: range, real_estate: range }).partial().or(z.literal("ai")).optional(),
  regions: z.object({ us: pct, europe: pct, switzerland: pct, japan: pct, asia_pacific: pct, emerging: pct }).partial().or(z.literal("ai")).optional(),
  themes: z.array(z.string().max(40)).max(8).or(z.literal("ai")).optional(),
  /** The AI may add themes of its own on top of the ones chosen. */
  themesAi: z.boolean().optional(),
  /** Where the investor lives (ISO code). Funds known not to be offered there are left out. */
  country: z.string().regex(/^[A-Z]{2}$/).or(z.literal("")).optional(),
  /** The account the portfolio goes in: some, like a French PEA, only hold certain funds. */
  account: z.enum(["standard", "pea", "assurance_vie", "pillar3a"]).or(unknown).optional(),
  avoid: z.array(z.string().max(40)).max(8).optional(),
  styles: z.array(z.enum(["growth", "dividend", "value", "quality", "low_volatility", "small_caps", "blend"])).max(7).or(unknown).optional(),
  ethics: z.enum(["none", "esg", "shariah"]).or(unknown).optional(),
  complexity: z.enum(["simple", "balanced", "diversified"]).or(unknown).optional(),
  initial: z.number().min(0).max(1e9).optional(),
  monthly: z.number().min(0).max(1e7).optional(),
});
export type Profile = z.infer<typeof profileSchema>;

export type AssetClass = "equity" | "bonds" | "money_market" | "gold" | "real_estate";
type Sleeve = { id: string; label: string; cls: AssetClass; searches: Partial<Pick<Intent, "index" | "assetClass" | "categories" | "keywords">>[] };

const S = (id: string, label: string, cls: AssetClass, ...searches: Sleeve["searches"]): Sleeve => ({ id, label, cls, searches });

/** The building blocks a portfolio is made of, each with the database searches that find funds for it. */
export const SLEEVES: Sleeve[] = [
  S("world_all", "World shares, developed and emerging", "equity", { index: "ftse-all-world" }, { index: "msci-acwi" }),
  S("world_dev", "Developed-market shares", "equity", { index: "msci-world" }),
  S("us", "US shares", "equity", { index: "sp-500" }),
  S("us_tech", "US large technology (Nasdaq-100)", "equity", { index: "nasdaq-100" }),
  S("europe", "European shares", "equity", { index: "stoxx-europe-600" }, { index: "msci-europe" }),
  S("switzerland", "Swiss shares", "equity", { categories: ["switzerland"], assetClass: "equity" }, { index: "smi" }),
  S("japan", "Japanese shares", "equity", { categories: ["japan"], assetClass: "equity" }),
  S("asia_pacific", "Asia-Pacific shares", "equity", { categories: ["asia-pacific"], assetClass: "equity" }),
  S("emerging", "Emerging-market shares", "equity", { index: "msci-emerging-markets" }, { categories: ["emerging"], assetClass: "equity" }),
  S("small_caps", "Small companies worldwide", "equity", { index: "msci-world-small-cap" }, { categories: ["small-cap", "global"] }, { categories: ["small-cap"] }),
  S("dividend", "High-dividend shares worldwide", "equity", { categories: ["high-dividend", "global"] }, { categories: ["dividend", "global"] }),
  S("value", "Value shares worldwide", "equity", { categories: ["value", "global"] }, { categories: ["value"] }),
  S("quality", "Quality shares worldwide", "equity", { categories: ["quality", "global"] }, { categories: ["quality"] }),
  S("low_volatility", "Low-volatility shares worldwide", "equity", { categories: ["min-vol", "global"] }, { categories: ["min-vol"] }),
  S("world_esg", "World shares with ESG screens", "equity", { index: "msci-world", categories: ["esg"] }, { categories: ["esg", "global"] }),
  S("world_shariah", "World shares, Shariah-compliant", "equity", { categories: ["shariah", "global"] }, { categories: ["shariah"] }),
  S("bonds_global", "Global bonds, currency hedged", "bonds", { categories: ["aggregate-bonds", "global"] }, { categories: ["aggregate-bonds"] }),
  S("bonds_government", "Government bonds", "bonds", { categories: ["government-bonds", "europe"] }, { categories: ["government-bonds"] }),
  S("bonds_corporate", "Investment-grade corporate bonds", "bonds", { categories: ["corporate-bonds", "europe"] }, { categories: ["corporate-bonds"] }),
  S("money_market", "Money market (near-cash)", "money_market", { assetClass: "money_market" }),
  S("gold", "Physical gold", "gold", { categories: ["gold"], assetClass: "commodities" }, { categories: ["gold"] }),
  S("real_estate", "Listed real estate", "real_estate", { categories: ["real-estate", "global"] }, { categories: ["real-estate"] }),
];
/** Theme and sector sleeves, one per theme on the site, for readers who want to emphasise them. */
export const THEME_SLUGS = ["technology", "healthcare", "financials", "energy", "infrastructure", "clean-energy", "ai", "semiconductors", "defense", "robotics", "cybersecurity", "biotech", "water", "consumer-luxury", "metals-mining", "nuclear-uranium", "electrification", "data-centers", "space"] as const;
const sleeveFor = (id: string): Sleeve | undefined =>
  SLEEVES.find((s) => s.id === id) ?? (id.startsWith("theme:") && (THEME_SLUGS as readonly string[]).includes(id.slice(6)) ? S(id, themeBySlug(id.slice(6))?.label ?? id.slice(6).replaceAll("-", " "), "equity", { categories: [id.slice(6)] }) : undefined);

export type Weight = { id: string; weight: number; why?: string };
const CLASSES: AssetClass[] = ["equity", "bonds", "money_market", "gold", "real_estate"];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const known = <T,>(v: T | "unknown" | undefined): T | undefined => (v === "unknown" ? undefined : v);
const wants = (text: string | undefined, re: RegExp) => Boolean(text && re.test(text));

/** Fills in what quick mode only says in words, so the rules have something to work with. */
export function readStrategy(p: Profile): Profile {
  const s = p.strategy ?? "";
  if (!s) return p;
  const out: Profile = { ...p };
  // "AI" needs care: the French "j'ai" (I have) must not read as artificial intelligence.
  const themes = THEME_SLUGS.filter((slug) => (slug === "ai" ? /\b(ai|ia)\b|artificial intelligence|intelligence artificielle/i.test(s.replace(/\b(j|n|qu)['’]ai\b/gi, " ")) : new RegExp(`\\b${slug.replace("-", "[- ]?")}\\b`, "i").test(s)) || (slug === "technology" && /\b(tech|technolog)/i.test(s)) || (slug === "healthcare" && /\b(health|santé|sante)/i.test(s)));
  if (!out.themes && themes.length) out.themes = themes;
  if (!known(out.ethics)) out.ethics = wants(s, /\b(halal|shariah|islamic|islamique)\b/i) ? "shariah" : wants(s, /\b(esg|sustainab|durable|responsable|ethic|éthique)/i) ? "esg" : out.ethics;
  if (!known(out.withdrawals) && wants(s, /\b(income|revenu|dividend|rente|retrait|withdraw)/i)) out.withdrawals = "regular";
  if (!known(out.complexity)) out.complexity = wants(s, /\b(simple|one (fund|etf)|un seul|lazy|paresseux)/i) ? "simple" : wants(s, /(several|many|multiple|different|plusieurs|différents) (etf )?(providers|issuers|émetteurs|fournisseurs|etfs?)|diversifi\w* (across|among|entre)/i) ? "diversified" : out.complexity;
  if (!known(out.account)) out.account = wants(s, /\bpea\b/i) ? "pea" : wants(s, /assurance[- ]vie/i) ? "assurance_vie" : wants(s, /\b(3a|pilier 3|pillar 3|säule 3)/i) ? "pillar3a" : out.account;
  if (!known(out.age)) { const m = s.match(/\b(1[89]|[2-9]\d)\s*(ans|years?|yo|-year-old)\b/i); if (m) out.age = Number(m[1]); }
  if (!known(out.risk)) out.risk = wants(s, /\b(aggressive|agressif|high risk|risque élevé|max(imum)? growth)/i) ? 5 : wants(s, /\b(prudent|cautious|low risk|faible risque|conservative|sécurit)/i) ? 2 : out.risk;
  const styles = new Set(Array.isArray(out.styles) ? out.styles : []);
  if (wants(s, /\bdividend/i)) styles.add("dividend");
  if (wants(s, /\bvalue\b/i)) styles.add("value");
  if (wants(s, /\bquality|qualité/i)) styles.add("quality");
  if (wants(s, /\bsmall[- ]?caps?|petites capitalisations/i)) styles.add("small_caps");
  if (wants(s, /\bgrowth|croissance/i)) styles.add("growth");
  if (styles.size && !Array.isArray(out.styles)) out.styles = [...styles];
  if (out.assets === undefined && wants(s, /\bgold|\bor\b/i)) out.assets = { gold: { min: 5 } };
  return out;
}

/** How much goes to shares, from the stated risk, or else from age, capped by horizon and goals. */
export type Reason = { text: string; vars: Record<string, string> };
const R = (text: string, vars: Record<string, string | number> = {}): Reason => ({ text, vars: Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, String(v)])) });

export function equityShare(p: Profile): { share: number; reasons: Reason[] } {
  const reasons: Reason[] = [];
  const risk = known(p.risk), age = known(p.age), horizon = known(p.horizon), drawdown = known(p.drawdown);
  let share: number;
  if (risk) { share = [20, 40, 60, 80, 95][risk - 1]; reasons.push(R("Risk level {risk} of 5 sets shares at about {share}%.", { risk, share })); }
  else if (age) { share = clamp(110 - age, 30, 90); reasons.push(R("Without a stated risk level, age {age} suggests about {share}% in shares (a common rule of thumb: 110 minus age).", { age, share })); }
  else { share = 60; reasons.push(R("Without a risk level or age, the starting point is 60% in shares.")); }
  if (drawdown === "sell") { share -= 15; reasons.push(R("You would sell after a 30% fall, so shares are reduced: selling after a fall locks in the loss.")); }
  if (drawdown === "buy" && share < 95) { share += 10; reasons.push(R("You would buy more after a fall, so a little more is in shares.")); }
  const cap = horizon === "lt3" ? 25 : horizon === "3to7" ? 60 : horizon === "7to15" ? 85 : 100;
  if (share > cap) { share = cap; reasons.push(R(horizon === "lt3" ? "A horizon under 3 years caps shares at {cap}%: there may not be time to recover from a fall." : horizon === "3to7" ? "A horizon of 3 to 7 years caps shares at {cap}%: there may not be time to recover from a fall." : "A horizon of 7 to 15 years caps shares at {cap}%: there may not be time to recover from a fall.", { cap })); }
  const goals = known(p.goals) ?? [];
  if (goals.includes("preserve") && share > 40) { share = 40; reasons.push(R("Protecting capital caps shares at 40%.")); }
  if ((goals.includes("purchase") || goals.includes("education")) && horizon !== "gt15" && share > 60) { share = 60; reasons.push(R("Money set aside for a purchase or studies keeps shares at 60% at most.")); }
  return { share: clamp(share, 0, 100), reasons };
}

/** The rule-based allocation by asset class, then within each class. Always within the reader's limits. */
export function baselineAllocation(raw: Profile): { weights: Weight[]; classes: Record<AssetClass, number>; reasons: Reason[] } {
  const p = readStrategy(raw);
  const { share, reasons } = equityShare(p);
  const horizon = known(p.horizon), withdrawals = known(p.withdrawals), complexity = known(p.complexity) ?? "balanced", ethics = known(p.ethics) ?? "none";
  const styles = (known(p.styles) ?? []).filter((s) => s !== "blend");
  const limits = p.assets && p.assets !== "ai" ? p.assets : {};
  const cls: Record<AssetClass, number> = { equity: share, bonds: 0, money_market: 0, gold: 0, real_estate: 0 };
  if (horizon === "lt3") cls.money_market = Math.round((100 - share) * 0.6);
  if (withdrawals === "regular" || withdrawals === "occasional") { cls.money_market = Math.max(cls.money_market, 5); reasons.push(R("Because you plan to take money out, about 5% sits in a money-market fund to draw on without selling shares after a fall.")); }
  if (complexity === "diversified" && share >= 50) { cls.gold = 5; reasons.push(R("A diversified portfolio adds 5% physical gold, which has often moved differently from shares and bonds.")); }
  // The reader's own limits come last and always win.
  for (const c of CLASSES) {
    const l = limits[c];
    if (!l) continue;
    if (l.min !== undefined && cls[c] < l.min) cls[c] = l.min;
    if (l.max !== undefined && cls[c] > l.max) cls[c] = l.max;
  }
  const fixed = CLASSES.filter((c) => c !== "bonds").reduce((s, c) => s + cls[c], 0);
  if (fixed > 100) { const k = 100 / fixed; for (const c of CLASSES) cls[c] = Math.floor(cls[c] * k); }
  cls.bonds = Math.max(0, 100 - CLASSES.filter((c) => c !== "bonds").reduce((s, c) => s + cls[c], 0));
  if (limits.bonds?.max !== undefined && cls.bonds > limits.bonds.max) { cls.money_market += cls.bonds - limits.bonds.max; cls.bonds = limits.bonds.max; }

  const weights: Weight[] = [];
  const push = (id: string, w: number, why?: string) => { if (w > 0.5) weights.push({ id, weight: w, why }); };

  // Shares: one world fund for a simple portfolio, a core and satellites otherwise.
  const eq = cls.equity;
  const regions = p.regions && p.regions !== "ai" ? p.regions : null;
  const themes = Array.isArray(p.themes) ? p.themes.filter((x) => (THEME_SLUGS as readonly string[]).includes(x)) : [];
  let core = eq;
  const tilts: [string, number, string][] = [];
  if (complexity !== "simple") {
    for (const th of themes.slice(0, 4)) tilts.push([`theme:${th}`, Math.min(8, eq * 0.08), "A theme you asked to emphasise"]);
    if (styles.includes("growth")) tilts.push(["us_tech", eq * 0.12, "Growth style: large US technology companies"]);
    if (styles.includes("value")) tilts.push(["value", eq * 0.15, "Value style"]);
    if (styles.includes("quality")) tilts.push(["quality", eq * 0.15, "Quality style"]);
    if (styles.includes("low_volatility")) tilts.push(["low_volatility", eq * 0.15, "Low-volatility style"]);
    if (styles.includes("small_caps")) tilts.push(["small_caps", eq * 0.1, "Small companies"]);
    if (styles.includes("dividend")) tilts.push(["dividend", eq * 0.3, "Dividend style"]);
    const room = eq * 0.4;
    const total = tilts.reduce((s, x) => s + x[1], 0);
    if (total > room) for (const x of tilts) x[1] *= room / total;
    core = eq - tilts.reduce((s, x) => s + x[1], 0);
  }
  const ethicsCore = ethics === "shariah" ? "world_shariah" : ethics === "esg" ? "world_esg" : null;
  if (ethicsCore) push(ethicsCore, core, ethics === "shariah" ? "Shariah-compliant world shares, as you asked" : "World shares with ESG screens, as you asked");
  else if (regions && Object.values(regions).some((v) => (v ?? 0) > 0)) {
    const sum = Object.values(regions).reduce((s, v) => s + (v ?? 0), 0) || 1;
    for (const [r, v] of Object.entries(regions)) push(r, (core * (v ?? 0)) / sum, "Your regional weights");
  } else if (complexity === "simple") push(styles.includes("dividend") ? "dividend" : "world_all", core, "One fund holding thousands of companies worldwide");
  else if (complexity === "balanced") { push("world_dev", core * 0.85, "Core: developed-market shares"); push("emerging", core * 0.15, "Emerging markets, close to their share of world markets"); }
  else { push("us", core * 0.55, "US shares, near their share of world markets"); push("europe", core * 0.17, "European shares"); push("japan", core * 0.06, "Japanese shares"); push("asia_pacific", core * 0.04, "Other developed Asia-Pacific"); push("emerging", core * 0.11, "Emerging markets"); push("small_caps", core * 0.07, "Small companies, for wider diversification"); }
  for (const [id, w, why] of tilts) push(id, w, why);

  // Bonds and the rest.
  if (cls.bonds) {
    if (complexity === "simple") push("bonds_global", cls.bonds, "One bond fund spread across many issuers, hedged to limit currency swings");
    else { push("bonds_global", cls.bonds * 0.6, "Global bonds, hedged to limit currency swings"); push("bonds_government", cls.bonds * 0.4, "Government bonds, which have often held up when shares fall"); }
  }
  push("money_market", cls.money_market, "Near-cash for withdrawals and short-term needs");
  push("gold", cls.gold, "Physical gold as a diversifier");
  push("real_estate", cls.real_estate, "Listed real estate");
  return { weights: roundWeights(weights), classes: cls, reasons };
}

/** Whole percentages that add up to 100, with tiny lines folded into the largest one. */
export function roundWeights(ws: Weight[], minimum = 3): Weight[] {
  const merged = new Map<string, Weight>();
  for (const w of ws) { const x = merged.get(w.id); merged.set(w.id, x ? { ...x, weight: x.weight + w.weight } : { ...w }); }
  let list = [...merged.values()].filter((w) => w.weight > 0).sort((a, b) => b.weight - a.weight);
  const small = list.filter((w) => w.weight < minimum && w.id !== "money_market" && w.id !== "gold");
  if (list.length > 1 && small.length) { list = list.filter((w) => !small.includes(w)); list[0].weight += small.reduce((s, w) => s + w.weight, 0); }
  const total = list.reduce((s, w) => s + w.weight, 0) || 1;
  const out = list.map((w) => ({ ...w, weight: Math.floor((w.weight * 100) / total) }));
  let left = 100 - out.reduce((s, w) => s + w.weight, 0);
  for (let i = 0; left > 0; i = (i + 1) % out.length, left--) out[i].weight += 1;
  return out;
}

const MAX_SLEEVES = { simple: 2, balanced: 5, diversified: 10 } as const;

/** Themes the AI may use: those the reader chose, plus any theme when they let the AI complete the choice. */
export function allowedThemes(p: Profile): string[] {
  const chosen = Array.isArray(p.themes) ? p.themes.filter((x) => (THEME_SLUGS as readonly string[]).includes(x)) : [];
  return p.themesAi || p.themes === "ai" ? [...THEME_SLUGS] : chosen;
}

/**
 * Checks an AI allocation against rules the AI is told but may not follow: no theme the reader did not ask for,
 * at most 10% in any theme, at most as many funds as the simplicity they chose, and their asset-class limits.
 * Returns the cleaned weights, or null when the allocation cannot be used.
 */
export function keepRules(ws: Weight[], p: Profile): Weight[] | null {
  const allowed = new Set(allowedThemes(p));
  let out = ws.filter((w) => !w.id.startsWith("theme:") || allowed.has(w.id.slice(6)));
  out = out.map((w) => (w.id.startsWith("theme:") ? { ...w, weight: Math.min(w.weight, 10) } : w));
  const core = out.filter((w) => !w.id.startsWith("theme:") && sleeveFor(w.id)?.cls === "equity").sort((a, b) => b.weight - a.weight)[0];
  const lost = 100 - out.reduce((s, w) => s + w.weight, 0);
  if (lost > 0) { if (!core) return null; core.weight += lost; }
  const max = MAX_SLEEVES[known(p.complexity) ?? "diversified"];
  if (out.length > max) return null;
  out = roundWeights(out);
  return withinLimits(out, p) ? out : null;
}

/** True when an allocation keeps every asset-class limit the reader set. */
export function withinLimits(ws: Weight[], p: Profile): boolean {
  if (!p.assets || p.assets === "ai") return true;
  const by: Record<AssetClass, number> = { equity: 0, bonds: 0, money_market: 0, gold: 0, real_estate: 0 };
  for (const w of ws) { const s = sleeveFor(w.id); if (s) by[s.cls] += w.weight; }
  return CLASSES.every((c) => { const l = p.assets && p.assets !== "ai" ? p.assets[c] : undefined; return !l || ((l.min === undefined || by[c] >= l.min - 1) && (l.max === undefined || by[c] <= l.max + 1)); });
}

const aiOut = z.object({
  sleeves: z.array(z.object({ id: z.string(), weight: z.number().min(0).max(100), why: z.string().max(240).optional() })).min(1).max(12),
  summary: z.string().max(1600),
  risks: z.array(z.string().max(300)).max(6).default([]),
  plan: z.array(z.string().max(300)).max(8).default([]),
});

const SYSTEM = `You design model ETF portfolios for ETF Intelligence, a research site. You are not a financial adviser and this is not personal investment advice.
You get the reader's PROFILE (answers to a questionnaire or a short description; "unknown" means they do not know or have no preference), a rule-based BASELINE allocation, and the CATALOG of building blocks you may use.
Return only JSON, no other text:
{"sleeves":[{"id":"<catalog id>","weight":<whole percent>,"why":"<one short reason>"}],"summary":"<4 to 6 sentences>","risks":["<risk>"],"plan":["<step>"]}
Rules:
- Use only ids from CATALOG, or "theme:<slug>" with a slug from ALLOWED_THEMES (none when it is empty). Keep every theme in THEMES_CHOSEN; add another allowed theme only when the profile gives a reason for it.
- ACCOUNT "pea" is a French PEA: it holds share funds only, so put bonds, gold or cash only if the profile needs them and say they go in another account. Weights are whole numbers that add up to 100. Never use more than MAX_FUNDS sleeves.
- Keep every HARD_LIMITS bound. Start from BASELINE and change it only for a reason found in the profile, and say that reason in "why".
- MAX_FUNDS comes from the reader's wish for a simple or diversified portfolio: keep to it even if more funds would diversify further. At most 10% in any theme.
- A young reader with a long horizon can take more risk; a short horizon, a wish to protect capital or a stated low risk calls for less. Never put more than 25% in a single theme or sector.
- "summary": explain the logic for this reader in plain words. "risks": 2 to 4 honest risks of this allocation, including what happens if today's market leaders (such as large technology) stop leading. "plan": 3 to 6 practical steps to put it in place and maintain it (savings plan, rebalancing, checking the broker, tax).
- Never promise returns. Never say "you should buy". Plain text inside the strings, no markdown.`;

export type BuiltHolding = {
  sleeve: string; sleeve_label: string; asset_class: AssetClass; weight: number; why: string | null;
  key: string; name: string; isin: string | null; ticker: string | null; issuer: string | null; fee_pct: number | null; size_eur: number | null;
  currency: string | null; income: string | null; nav: number | null; nav_currency: string | null; amount: number | null; monthly: number | null; quantity: number | null;
  /** True when this fund cannot go in the account the reader chose (a PEA), so it needs another account. */
  outside_account: boolean;
};
export type BuildResult = {
  holdings: BuiltHolding[]; classes: Record<AssetClass, number>; blended_fee_pct: number | null; currency: string;
  summary: string; reasons: Reason[]; risks: string[]; plan: { text: string; vars: Record<string, string> }[]; ai_plan: string[];
  aiUsed: boolean; missing: string[]; hypothetical: boolean;
};

async function aiAdjust(p: Profile, base: Weight[], home: LensCountry | null, lang: "en" | "fr", config: AiConfig) {
  const catalog = SLEEVES.map((s) => ({ id: s.id, label: s.label, asset_class: s.cls }));
  const limits = p.assets && p.assets !== "ai" ? p.assets : "none";
  const user = JSON.stringify({ PROFILE: p, HOME_COUNTRY: home?.name ?? "not given", ACCOUNT: known(p.account) ?? "not given", BASELINE: base, HARD_LIMITS: limits, MAX_FUNDS: MAX_SLEEVES[known(p.complexity) ?? "diversified"], ALLOWED_THEMES: allowedThemes(p), THEMES_CHOSEN: Array.isArray(p.themes) ? p.themes : [], CATALOG: catalog });
  const system = `${SYSTEM}\nWrite the strings in ${lang === "fr" ? "French" : "English"}.`;
  const turns: AiTurn[] = [{ role: "user", text: user }];
  // One retry: when the first answer breaks a rule, the model is told which one and asked again.
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await aiChat({ system, turns, maxTokens: 2200, config });
    if (!reply.ok) return null;
    const json = reply.text.slice(reply.text.indexOf("{"), reply.text.lastIndexOf("}") + 1);
    try {
      const parsed = aiOut.parse(JSON.parse(json));
      const weights = keepRules(roundWeights(parsed.sleeves.filter((s) => sleeveFor(s.id)).map((s) => ({ id: s.id, weight: s.weight, why: s.why }))), p);
      if (weights) return { weights, summary: plainText(parsed.summary), risks: parsed.risks.map(plainText), plan: parsed.plan.map(plainText) };
    } catch { /* unreadable answer: retried below */ }
    turns.push({ role: "assistant", text: reply.text }, { role: "user", text: `That answer breaks the rules: use at most ${MAX_SLEEVES[known(p.complexity) ?? "diversified"]} sleeves, only themes from ALLOWED_THEMES, at most 10% per theme, keep HARD_LIMITS, and return only the JSON.` });
  }
  return null;
}

const SECTOR_WORDS = /\b(banks?|insurance|utilities|technology|tech|health ?care|oil|gas|energy|telecom\w*|media|retail|chemicals|construction|automobiles?|basic resources|industrials?|food|travel|real estate|financials?|personal|optimised|consumer|materials|semiconductors?|equal weight|leveraged|esg|sri|paris|climate)\b/i;

/** The best-ranked fund for one building block, avoiding issuers already used when the reader wants to spread them. */
async function pickFund(sleeve: Sleeve, p: Profile, home: LensCountry | null, usedIssuers: Set<string>): Promise<{ pick: Ranked; outside: boolean } | null> {
  const pea = known(p.account) === "pea";
  const income = known(p.withdrawals) === "regular" || (known(p.goals) ?? []).includes("income") || (Array.isArray(p.styles) && p.styles.includes("dividend"));
  const spread = known(p.complexity) === "diversified";
  // In a PEA, the funds built for it ("PEA" in the name) are tried first, and a fund that is not eligible is kept
  // only as a last resort, marked as belonging in another account.
  const peaFirst = pea && sleeve.cls === "equity";
  const searches = peaFirst ? [...(PEA_SEARCHES[sleeve.id] ?? []), ...sleeve.searches] : sleeve.searches;
  let fallback: { pick: Ranked; outside: boolean } | null = null;
  for (const search of searches) {
    const intent: Intent = {
      text: sleeve.label, index: search.index ?? null, investorCountry: home?.name ?? null, distribution: income ? "distributing" : null,
      hedged: null, replication: null, assetClass: search.assetClass ?? null, categories: search.categories ?? [], issuer: null, ucitsOnly: home?.code !== "US", keywords: search.keywords ?? [],
      registeredIn: home?.code ?? null, account: pea && sleeve.cls === "equity" ? "fr_pea" : null,
    };
    const found = await findBestEtfs(intent, 15);
    let rows = found.results.filter((r) => r.row.headline_fee_pct !== null);
    if (!rows.length) rows = found.results;
    if (!rows.length) continue;
    // A share class that is not listed on any exchange cannot be bought through a broker.
    const listed = rows.filter((r) => !/\bunlisted\b/i.test(r.row.name));
    if (listed.length) rows = listed;
    // A sleeve for a whole market must not land on a sector fund that follows a variant of the same index.
    if (!sleeve.id.startsWith("theme:") && sleeve.cls === "equity" && sleeve.id !== "world_esg" && sleeve.id !== "world_shariah") {
      const broad = rows.filter((r) => !SECTOR_WORDS.test(r.row.name));
      if (broad.length) rows = broad;
    }
    if (sleeve.cls === "bonds") {
      // Bonds swing less than currencies, so a share class hedged to the reader's currency (euro by default) is preferred.
      const cur = home?.currency ?? "EUR";
      const hedged = rows.filter((r) => new RegExp(`\\b${cur}\\b`, "i").test(r.row.name) && /\b(hdg|hedged|h)\b/i.test(r.row.name));
      const inCur = rows.filter((r) => new RegExp(`\\b${cur}\\b`, "i").test(r.row.name) || r.row.currency === cur);
      if (hedged.length) rows = hedged; else if (inCur.length) rows = inCur;
    }
    if (!income) {
      const acc = rows.filter((r) => r.row.distribution_policy === "accumulating");
      if (acc.length && known(p.withdrawals) !== "regular") rows = [...acc, ...rows.filter((r) => !acc.includes(r))];
    }
    const pick = (spread ? rows.find((r) => !usedIssuers.has(r.row.issuer_name ?? "")) : null) ?? rows[0];
    // A PEA holds share funds only, and only those Euronext or the issuer lists as eligible.
    const outside = pea && (sleeve.cls !== "equity" || found.accountMatched === false);
    if (!peaFirst || !outside) return { pick, outside };
    fallback ??= { pick, outside };
  }
  return fallback;
}

const PEA_SEARCHES: Record<string, Sleeve["searches"]> = {
  world_all: [{ keywords: ["PEA", "world"] }, { keywords: ["PEA", "monde"] }, { index: "msci-world" }],
  world_dev: [{ keywords: ["PEA", "world"] }, { keywords: ["PEA", "monde"] }],
  world_esg: [{ keywords: ["PEA", "world"] }, { keywords: ["PEA", "monde"] }],
  emerging: [{ keywords: ["PEA Emergent", "MSCI Emerging ESG"] }, { keywords: ["PEA Emergent (MSCI Emerging)"] }],
  us: [{ keywords: ["PEA", "S&P 500"] }],
  europe: [{ keywords: ["PEA", "Europe"] }],
  japan: [{ keywords: ["PEA", "Japan"] }, { keywords: ["PEA", "Japon"] }],
  asia_pacific: [{ keywords: ["PEA", "Asia"] }, { keywords: ["PEA", "Asie"] }],
};

export async function buildPortfolio(raw: Profile, home: LensCountry | null, lang: "en" | "fr", config: AiConfig | null): Promise<BuildResult> {
  const p = readStrategy(raw);
  const base = baselineAllocation(p);
  let weights = base.weights, summary = "", risks: string[] = [], aiPlan: string[] = [], aiUsed = false;
  if (config) {
    // The AI's allocation and its explanation go together: if the allocation still breaks a rule, neither is shown.
    const ai = await aiAdjust(p, base.weights, home, lang, config);
    if (ai) { weights = ai.weights; summary = ai.summary; risks = ai.risks; aiPlan = ai.plan; aiUsed = true; }
  }

  const fx = new Map((await query<{ c: string; rate: number }>("select distinct on (quote_currency) quote_currency as c, rate from public.fx_rates where base_currency = 'EUR' order by quote_currency, rate_date desc")).map((r) => [r.c, r.rate]));
  fx.set("EUR", 1);
  const currency = home?.currency && fx.has(home.currency) ? home.currency : "EUR";
  const hypothetical = !p.initial;
  const initial = p.initial || 10000;

  const used = new Set<string>();
  const holdings: BuiltHolding[] = [];
  const missing: string[] = [];
  for (const w of weights) {
    const sleeve = sleeveFor(w.id);
    if (!sleeve) continue;
    const picked = await pickFund(sleeve, p, home, used);
    if (!picked) { missing.push(sleeve.label); continue; }
    const r = picked.pick.row;
    if (r.issuer_name) used.add(r.issuer_name);
    const amount = (initial * w.weight) / 100;
    const navEur = r.nav && r.nav_currency && fx.get(r.nav_currency) ? r.nav / fx.get(r.nav_currency)! : null;
    const amountEur = amount / (fx.get(currency) ?? 1);
    holdings.push({
      sleeve: w.id, sleeve_label: sleeve.label, asset_class: sleeve.cls, weight: w.weight, why: w.why ?? null,
      key: r.etf_key ?? r.isin ?? "", name: r.name, isin: r.isin, ticker: r.ticker, issuer: r.issuer_name, fee_pct: r.headline_fee_pct, size_eur: r.fund_aum_eur ?? r.size_eur ?? null,
      currency: r.currency, income: r.distribution_policy, nav: r.nav, nav_currency: r.nav_currency,
      amount: Math.round(amount), monthly: p.monthly ? Math.round((p.monthly * w.weight) / 100) : null, quantity: navEur ? Number((amountEur / navEur).toFixed(4)) : null,
      outside_account: picked.outside,
    });
  }
  // A block with no fund in the database passes its weight to the largest line.
  const lost = 100 - holdings.reduce((s, h) => s + h.weight, 0);
  if (lost > 0 && holdings.length) holdings[0].weight += lost;

  const fees = holdings.filter((h) => h.fee_pct !== null);
  const feeWeight = fees.reduce((s, h) => s + h.weight, 0);
  const blended = feeWeight ? fees.reduce((s, h) => s + h.weight * h.fee_pct!, 0) / feeWeight : null;
  const classes: Record<AssetClass, number> = { equity: 0, bonds: 0, money_market: 0, gold: 0, real_estate: 0 };
  for (const h of holdings) classes[h.asset_class] += h.weight;
  return { holdings, classes, blended_fee_pct: blended, currency, summary, reasons: base.reasons, risks, plan: implementationPlan(p, holdings, currency, home), ai_plan: aiPlan, aiUsed, missing, hypothetical };
}

const money = (v: number, c: string) => `${Math.round(v).toLocaleString("en-GB")} ${c}`;

/** The steps to put the portfolio in place, from the reader's own amounts. Written here, not by the AI. */
export function implementationPlan(p: Profile, holdings: BuiltHolding[], currency: string, home: LensCountry | null): { text: string; vars: Record<string, string> }[] {
  const steps: { text: string; vars: Record<string, string> }[] = [];
  const names = holdings.map((h) => `${h.name}${h.ticker ? ` (${h.ticker})` : ""}`).join(", ");
  steps.push({ text: "Check that your broker offers each fund, and buy the listing in the currency you hold where possible: {names}.", vars: { names } });
  if (p.initial) steps.push({ text: "Invest the starting amount of {amount} in the proportions shown, in {n} orders.", vars: { amount: money(p.initial, currency), n: String(holdings.length) } });
  if (p.monthly) {
    if (holdings.length === 1) steps.push({ text: "Set up a monthly savings plan of {amount} in {fund}, and leave it running whatever the market does.", vars: { amount: money(p.monthly, currency), fund: holdings[0].name } });
    else if (holdings.length <= 3) steps.push({ text: "Set up a monthly savings plan of {amount}, split in the proportions shown.", vars: { amount: money(p.monthly, currency) } });
    else steps.push({ text: "Each month, put the {amount} into the one or two funds that sit furthest below their target. It keeps the mix on target with fewer orders.", vars: { amount: money(p.monthly, currency) } });
  } else steps.push({ text: "Adding a fixed amount every month (a savings plan) spreads your entry over time and builds the habit.", vars: {} });
  if (holdings.length > 1) steps.push({ text: "Once a year, or when a line drifts more than 5 points from its target, bring it back. Use new money first, so you sell less.", vars: {} });
  if (known(p.withdrawals) === "regular") steps.push({ text: "Take withdrawals from the money-market line and from distributions first, and refill it when shares are up, so you rarely sell after a fall.", vars: {} });
  const account = known(p.account);
  if (account === "pea") {
    steps.push({ text: "The share funds were chosen among those Euronext Paris or their issuer lists as eligible for a PEA. Confirm with your broker before buying.", vars: {} });
    if (holdings.some((h) => h.outside_account)) steps.push({ text: "Lines marked \"Outside the PEA\" cannot go in it: hold them in an ordinary securities account (CTO) or an assurance-vie.", vars: {} });
  } else if (account === "assurance_vie") steps.push({ text: "In an assurance-vie you can only buy the funds your insurer offers. Check your contract's fund list and use the closest fund it has for each line.", vars: {} });
  else if (account === "pillar3a") steps.push({ text: "A pillar 3a account can only hold the funds your 3a provider offers. Use the closest fund on its list for each line, and keep the rest in an ordinary account.", vars: {} });
  else if (home?.code === "FR") steps.push({ text: "In France, check which funds a PEA can hold: shares funds domiciled in the EU often can, bond and gold funds cannot.", vars: {} });
  if (home?.code === "CH") steps.push({ text: "In Switzerland, check that each fund is listed on SIX and look at the Swiss stamp duty and withholding tax on US funds.", vars: {} });
  steps.push({ text: "Save it as a portfolio here, then use Portfolio review to see what it holds and how it changes over time.", vars: {} });
  return steps;
}
