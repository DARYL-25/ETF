/**
 * A monthly savings plan on a portfolio the reader tracks: the same amount each month, split across its funds.
 * Nothing is bought automatically: when a month is due, the reader records what their broker actually executed
 * (exact price per share), and the purchases are added to the portfolio.
 */
export type SavingsPlan = {
  /** Total invested each month, in the currency the reader pays in. */
  amount: number;
  currency: string;
  /** Day of the month the broker runs the plan, 1 to 28. */
  day: number;
  /** Share of the amount per fund key, in percent; adds up to 100. */
  split: Record<string, number>;
  /** First month of the plan, YYYY-MM. */
  since: string;
  /** Months already recorded or skipped, YYYY-MM. */
  done: string[];
};

const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

/** Months whose plan date has passed and that are not recorded yet, oldest first. At most twelve. */
export function dueMonths(plan: SavingsPlan, now = new Date()): string[] {
  const out: string[] = [];
  const [y0, m0] = plan.since.split("-").map(Number);
  const cursor = new Date(y0, m0 - 1, 1);
  const done = new Set(plan.done);
  while (cursor <= now) {
    const runDate = new Date(cursor.getFullYear(), cursor.getMonth(), plan.day);
    if (runDate <= now && !done.has(ym(cursor))) out.push(ym(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return out.slice(-12);
}

/** The plan date of a month, YYYY-MM-DD. */
export const planDate = (plan: SavingsPlan, month: string) => `${month}-${String(plan.day).padStart(2, "0")}`;

/** The amount for each fund in a month, rounded to cents, the remainder on the largest share. */
export function splitAmount(plan: SavingsPlan): Record<string, number> {
  const keys = Object.keys(plan.split).filter((k) => plan.split[k] > 0);
  const total = keys.reduce((s, k) => s + plan.split[k], 0) || 1;
  const out = Object.fromEntries(keys.map((k) => [k, Math.floor(((plan.amount * plan.split[k]) / total) * 100) / 100]));
  const rest = Math.round((plan.amount - Object.values(out).reduce((s, v) => s + v, 0)) * 100) / 100;
  const largest = keys.sort((a, b) => plan.split[b] - plan.split[a])[0];
  if (largest) out[largest] = Math.round((out[largest] + rest) * 100) / 100;
  return out;
}

/** Equal shares across funds, or the portfolio's targets when it has them. */
export function defaultSplit(keys: string[], targets?: Record<string, number>): Record<string, number> {
  const withTargets = keys.filter((k) => (targets?.[k] ?? 0) > 0);
  if (withTargets.length) return Object.fromEntries(withTargets.map((k) => [k, targets![k]]));
  const each = keys.length ? Math.floor(100 / keys.length) : 0;
  return Object.fromEntries(keys.map((k, i) => [k, i === 0 ? 100 - each * (keys.length - 1) : each]));
}

export const thisMonth = (now = new Date()) => ym(now);
