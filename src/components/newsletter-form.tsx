"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Mail } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import { subscribe, type NewsletterState } from "@/app/newsletter/actions";

/** Email sign-up for news about new features and updates. Used in the footer and on /newsletter. */
export function NewsletterForm({ source, large = false }: { source: string; large?: boolean }) {
  const t = useT();
  const [state, action, pending] = useActionState<NewsletterState, FormData>(subscribe, { status: "idle" });
  if (state.status === "done") return <p role="status" className="rounded-xl bg-sunken px-3.5 py-2.5 text-ink">{t("You're on the list. We'll write when there is something new.")}</p>;
  return (
    <form action={action} className="flex flex-col gap-2">
      <div className={`flex gap-2 ${large ? "max-w-lg" : ""}`}>
        <label className="relative flex-1">
          <span className="sr-only">{t("Email")}</span>
          <Mail size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input type="email" name="email" required maxLength={254} autoComplete="email" placeholder={t("Your email")} className="field pl-9" />
        </label>
        <input type="hidden" name="source" value={source} />
        <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden"><label>Fax<input name="fax" tabIndex={-1} autoComplete="off" /></label></div>
        <button type="submit" className="btn btn-primary whitespace-nowrap" disabled={pending}>{pending ? t("Signing up…") : t("Subscribe")}</button>
      </div>
      {state.status === "error" && state.message ? <p role="alert" className="text-[0.85rem] text-down">{t(state.message)}</p> : null}
      <p className="text-[0.78rem] text-muted">{t("New features, updates and news, a few times a month at most. Unsubscribe at any time.")} <Link href="/legal/privacy" className="prose-link">{t("Privacy")}</Link></p>
    </form>
  );
}
