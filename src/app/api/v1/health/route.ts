import { NextResponse } from "next/server";
import { queryLive, usingEmbeddedDatabase } from "@/lib/db/client";

export const dynamic = "force-dynamic";

/** Whether the site can read its database right now (no cache), for monitoring and the daily data report. */
export async function GET() {
  const started = Date.now();
  try {
    const [{ etfs }] = await queryLive<{ etfs: number }>("select count(*)::int as etfs from public.universe_etfs");
    return NextResponse.json({ ok: true, etfs, database: usingEmbeddedDatabase() ? "embedded" : "postgres", ms: Date.now() - started }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message.slice(0, 200), ms: Date.now() - started }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
