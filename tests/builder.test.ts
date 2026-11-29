import { describe, expect, it } from "vitest";
import { baselineAllocation, equityShare, keepRules, readStrategy, roundWeights, withinLimits, SLEEVES, type Profile } from "@/lib/portfolio/builder";

const sum = (ws: { weight: number }[]) => ws.reduce((s, w) => s + w.weight, 0);
const base = (p: Partial<Profile>) => baselineAllocation({ mode: "full", ...p } as Profile);

describe("portfolio builder rules", () => {
  it("always adds up to 100 and uses known building blocks", () => {
    for (const p of [{}, { risk: 1 }, { risk: 5, complexity: "diversified" }, { horizon: "lt3" }, { ethics: "shariah" }, { styles: ["dividend", "value"], complexity: "balanced" }] as Partial<Profile>[]) {
      const { weights } = base(p);
      expect(sum(weights)).toBe(100);
      for (const w of weights) expect(SLEEVES.some((s) => s.id === w.id) || w.id.startsWith("theme:")).toBe(true);
    }
  });

  it("takes more risk when young with a long horizon, less when the horizon is short", () => {
    expect(equityShare({ mode: "full", age: 25, horizon: "gt15" } as Profile).share).toBe(85);
    expect(equityShare({ mode: "full", age: 25, horizon: "lt3" } as Profile).share).toBe(25);
    expect(equityShare({ mode: "full", risk: 5, drawdown: "sell" } as Profile).share).toBe(80);
  });

  it("treats 'I don't know' as no answer", () => {
    expect(equityShare({ mode: "full", risk: "unknown", age: "unknown" } as Profile).share).toBe(60);
  });

  it("keeps the reader's asset-class limits", () => {
    const p = { mode: "full", risk: 5, assets: { equity: { max: 50 }, gold: { min: 10, max: 10 } } } as Profile;
    const { classes, weights } = baselineAllocation(p);
    expect(classes.equity).toBeLessThanOrEqual(50);
    expect(classes.gold).toBe(10);
    expect(withinLimits(weights, p)).toBe(true);
    expect(withinLimits([{ id: "world_all", weight: 100 }], p)).toBe(false);
  });

  it("uses one world fund for a simple portfolio and several for a diversified one", () => {
    expect(base({ risk: 5, complexity: "simple" }).weights.map((w) => w.id)).toEqual(["world_all", "bonds_global"]);
    expect(base({ risk: 5, complexity: "diversified" }).weights.length).toBeGreaterThanOrEqual(6);
  });

  it("keeps cash aside when the reader takes money out", () => {
    expect(base({ withdrawals: "regular" }).classes.money_market).toBeGreaterThanOrEqual(5);
  });

  it("reads themes, ethics and simplicity from a short description", () => {
    const p = readStrategy({ mode: "quick", strategy: "Simple halal portfolio with some healthcare and AI" } as Profile);
    expect(p.ethics).toBe("shariah");
    expect(p.complexity).toBe("simple");
    expect(p.themes).toEqual(expect.arrayContaining(["healthcare", "ai"]));
  });

  it("reads age and a wish to spread across providers in French", () => {
    const p = readStrategy({ mode: "quick", strategy: "J'ai 28 ans, diversifié entre plusieurs émetteurs" } as Profile);
    expect(p.age).toBe(28);
    expect(p.themes).toBeUndefined();
    expect(readStrategy({ mode: "quick", strategy: "J'ai 30 ans et j'aime l'IA" } as Profile).themes).toEqual(["ai"]);
    expect(p.complexity).toBe("diversified");
  });

  it("rejects AI allocations that break the reader's wishes", () => {
    const simple = { mode: "quick", complexity: "simple" } as Profile;
    expect(keepRules([{ id: "world_all", weight: 75 }, { id: "theme:ai", weight: 25 }], simple)).toEqual([{ id: "world_all", weight: 100 }]);
    expect(keepRules([{ id: "world_all", weight: 60 }, { id: "bonds_global", weight: 30 }, { id: "gold", weight: 10 }], simple)).toBeNull();
    const themed = keepRules([{ id: "world_dev", weight: 70 }, { id: "theme:ai", weight: 30 }], { mode: "full", themes: ["ai"], complexity: "balanced" } as Profile);
    expect(themed?.find((w) => w.id === "theme:ai")?.weight).toBe(10);
  });

  it("rounds to whole percentages and folds tiny lines into the largest", () => {
    const r = roundWeights([{ id: "a", weight: 70.4 }, { id: "b", weight: 27.3 }, { id: "c", weight: 2.3 }]);
    expect(sum(r)).toBe(100);
    expect(r.find((w) => w.id === "c")).toBeUndefined();
  });
});
