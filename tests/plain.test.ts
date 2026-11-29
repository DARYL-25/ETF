import { describe, expect, it } from "vitest";
import { plainText } from "@/lib/ai/plain";

describe("plainText", () => {
  it("drops markdown tables and keeps the sentences around them", () => {
    const md = "**Cheapest funds:**\n\n| ETF | TER |\n|-----|-----|\n| A | 0.04 % |\n\nBoth track the same index.";
    expect(plainText(md)).toBe("Cheapest funds:\n\nBoth track the same index.");
  });

  it("removes headings, emphasis and code marks, and keeps list dashes", () => {
    expect(plainText("## Summary\n* **IWDA** is *larger*\n- `SWDA` trades in GBP")).toBe("Summary\n- IWDA is larger\n- SWDA trades in GBP");
  });

  it("removes markdown escapes", () => {
    expect(plainText("\\*Fund size from the database.")).toBe("*Fund size from the database.");
  });

  it("leaves plain text and percentages alone", () => {
    expect(plainText("Fees run from 0.12% to 0.20%. 3 * 4 = 12.")).toBe("Fees run from 0.12% to 0.20%. 3 * 4 = 12.");
  });
});
