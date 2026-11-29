import type { MetadataRoute } from "next";

const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

/**
 * SEO-tool and AI-training crawlers that read every page many times over and used up the hosting allowance in
 * November 2026 (AhrefsBot, ExaSearchBot, GPTBot and ClaudeBot together made about 85,000 requests in a day).
 * They are kept out entirely. Search engines and AI search bots that cite pages (OAI-SearchBot, Claude-SearchBot)
 * are not on this list. The Vercel firewall also denies known AI crawlers.
 */
const HEAVY_CRAWLERS = [
  "AhrefsBot", "SemrushBot", "MJ12bot", "DotBot", "DataForSeoBot", "BLEXBot", "PetalBot", "Bytespider",
  "ExaSearchBot", "ExaSearchBot-Images", "GPTBot", "ClaudeBot", "CCBot", "meta-externalagent", "Amazonbot",
];

/** Search engines may read every public page. Personal pages, the API and search results are left out. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: HEAVY_CRAWLERS, disallow: "/" },
      {
        userAgent: "*",
        allow: "/",
        // Search results and assistant answers are built per query, so a crawler following them never runs out
        // of addresses. The pages themselves (/holdings, /assistant) stay open.
        disallow: ["/api/", "/profile", "/login", "/auth/", "/watchlists", "/portfolio", "/compare?", "/screener?", "/assistant?", "/holdings?q="],
      },
    ],
    sitemap: `${site}/sitemap.xml`,
  };
}
