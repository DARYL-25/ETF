"use server";

import { z } from "zod";
import { getT } from "@/lib/i18n/server";
import { authConfigured, supabaseServer } from "@/lib/supabase/server";

export type NewsletterState = { status: "idle" | "done" | "error"; message?: string };

/** What the reader agrees to, stored with the address so the consent can be shown later. */
const CONSENT = "I agree to receive the ETF Intelligence newsletter about new features, updates and news. I can unsubscribe at any time.";

const schema = z.object({ email: z.email().max(254), source: z.string().max(60).optional() });

export async function subscribe(_: NewsletterState, form: FormData): Promise<NewsletterState> {
  const { lang } = await getT();
  // A hidden field people never see. Bots fill it in; they are thanked and nothing is stored.
  if (String(form.get("fax") ?? "").trim()) return { status: "done" };
  const parsed = schema.safeParse({ email: String(form.get("email") ?? "").trim(), source: String(form.get("source") ?? "") || undefined });
  if (!parsed.success) return { status: "error", message: "Enter a valid email address." };
  if (!authConfigured()) return { status: "error", message: "Sign-ups cannot be received right now. Please try again later." };
  const supabase = await supabaseServer();
  const { error } = await supabase.from("newsletter_subscribers").insert({ email: parsed.data.email, source: parsed.data.source ?? null, lang: lang === "fr" ? "fr" : "en", consent_text: CONSENT });
  // 23505: the address is already on the list, which is a success for the reader.
  if (error && error.code !== "23505") return { status: "error", message: "The sign-up did not go through. Please try again in a moment." };
  return { status: "done" };
}
