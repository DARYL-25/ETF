import { revalidateTag } from "next/cache";
import { timingSafeEqual } from "node:crypto";
import { PUBLIC_DATA_TAG } from "@/lib/db/client";

/**
 * Called by the data jobs after they load the database, so pages pick up new data at their next visit
 * instead of after the six-hour cache period. Visitors keep seeing the previous answers while the new
 * ones load. Off unless REVALIDATE_SECRET is set.
 */
export async function POST(req: Request) {
  const secret = process.env.REVALIDATE_SECRET;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
    return new Response("Not found", { status: 404 });
  }
  revalidateTag(PUBLIC_DATA_TAG, "max");
  return Response.json({ revalidated: PUBLIC_DATA_TAG });
}
