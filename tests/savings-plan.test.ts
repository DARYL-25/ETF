import { describe, expect, it } from "vitest";
import { defaultSplit, dueMonths, splitAmount, type SavingsPlan } from "@/lib/portfolio/savings-plan";
import { allowedThemes, keepRules, THEME_SLUGS } from "@/lib/portfolio/builder";

const plan = (patch: Partial<SavingsPlan> = {}): SavingsPlan => ({ amount: 300, currency: "EUR", day: 5, split: { A: 70, B: 30 }, since: "2026-09", done: [], ...patch });

describe("savings plan", () => {
  it("lists the months whose run date has passed and that are not recorded", () => {
    expect(dueMonths(plan(), new Date(2026, 10, 30))).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(dueMonths(plan({ done: ["2026-09", "2026-10"] }), new Date(2026, 10, 30))).toEqual(["2026-11"]);
    // The 5th of December has not come yet on the 3rd.
    expect(dueMonths(plan({ since: "2026-12" }), new Date(2026, 11, 3))).toEqual([]);
  });
  it("splits the amount to the cent", () => {
    const s = splitAmount(plan({ amount: 100, split: { A: 1, B: 1, C: 1 } }));
    expect(Object.values(s).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2);
    expect(splitAmount(plan())).toEqual({ A: 210, B: 90 });
  });
  it("splits by targets, or equally", () => {
    expect(defaultSplit(["A", "B"], { A: 80, B: 20 })).toEqual({ A: 80, B: 20 });
    expect(defaultSplit(["A", "B", "C"])).toEqual({ A: 34, B: 33, C: 33 });
  });
});

describe("themes the AI may use", () => {
  it("keeps to the chosen themes unless the reader lets the AI complete them", () => {
    expect(allowedThemes({ mode: "full", themes: ["healthcare"] })).toEqual(["healthcare"]);
    expect(allowedThemes({ mode: "full", themes: ["healthcare"], themesAi: true })).toEqual([...THEME_SLUGS]);
    const ws = [{ id: "world_all", weight: 85 }, { id: "theme:healthcare", weight: 8 }, { id: "theme:energy", weight: 7 }];
    expect(keepRules(ws, { mode: "full", themes: ["healthcare"] })?.map((w) => w.id)).toEqual(["world_all", "theme:healthcare"]);
    expect(keepRules(ws, { mode: "full", themes: ["healthcare"], themesAi: true })?.map((w) => w.id)).toEqual(["world_all", "theme:healthcare", "theme:energy"]);
  });
});
