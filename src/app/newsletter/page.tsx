import type { Metadata } from "next";
import { Bell, Sparkles, Wrench } from "lucide-react";
import { PageTitle } from "@/components/etf-bits";
import { NewsletterForm } from "@/components/newsletter-form";
import { alternatesFor, getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Newsletter"), description: t("Get new features, updates and news from ETF Intelligence by email."), alternates: await alternatesFor("/newsletter") };
}

export default async function Page() {
  const t = await getT();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageTitle title={t("Newsletter")}>{t("Be the first to know about new features, updates to the data and news from ETF Intelligence.")}</PageTitle>
      <ul className="flex flex-col gap-3">
        {([[Sparkles, t("New features as they launch")], [Wrench, t("Updates to the data and the tools")], [Bell, t("News about ETFs that matters to private investors")]] as const).map(([Icon, label]) => (
          <li key={label} className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-xl bg-sunken text-pine"><Icon size={18} aria-hidden /></span>{label}</li>
        ))}
      </ul>
      <section className="panel p-5 sm:p-7"><NewsletterForm source="newsletter-page" large /></section>
    </div>
  );
}
