import { NextResponse, type NextRequest } from "next/server";
import { buildPortfolio, profileSchema } from "@/lib/portfolio/builder";
import { DISCLAIMER } from "@/lib/assistant/advisor";
import { aiConfig } from "@/lib/ai/provider";
import { getLens } from "@/lib/lens-server";
import { lensCountry } from "@/lib/lens";
import { makeT, pickLang } from "@/lib/i18n";

// Each build can call the AI once, so a visitor gets a reasonable number per hour.
const hits = new Map<string, { count: number; start: number }>();
const LIMIT = 15;

/** Suggests a model portfolio from the reader's answers: allocation, one real ETF per block, and how to put it in place. */
export async function POST(request: NextRequest) {
  const lang = pickLang(request.cookies.get("lang")?.value, request.headers.get("accept-language"));
  const t = makeT(lang);
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now - entry.start > 3_600_000) hits.set(ip, { count: 1, start: now });
  else if (++entry.count > LIMIT) return NextResponse.json({ error: t("Too many portfolios this hour. Try again later.") }, { status: 429 });

  const parsed = profileSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: t("Some answers could not be read. Check them and try again.") }, { status: 400 });
  // The country the reader chose in the builder wins over the one they picked when entering the site.
  const lens = parsed.data.country !== undefined ? lensCountry(parsed.data.country) : await getLens();
  const result = await buildPortfolio(parsed.data, lens, lang, aiConfig());
  return NextResponse.json({
    ...result,
    reasons: result.reasons.map((r) => t(r.text, r.vars)),
    plan: result.plan.map((s) => t(s.text, s.vars)),
    disclaimer: t(DISCLAIMER),
  });
}
