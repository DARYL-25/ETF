import type { Metadata } from "next";
import { PageTitle } from "@/components/etf-bits";
import { PortfolioBuilder } from "@/components/portfolio-builder";
import { alternatesFor, getT } from "@/lib/i18n/server";
import { getLens } from "@/lib/lens-server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t("Build a portfolio"),
    description: t("Answer a few questions, or describe what you want, and get a suggested ETF portfolio with real funds and a plan to put it in place."),
    alternates: await alternatesFor("/portfolio/build"),
  };
}

export default async function Page() {
  const t = await getT();
  const lens = await getLens();
  return (
    <div>
      <PageTitle title={t("Build a portfolio")}>{t("No portfolio yet? Describe what you want in a few words, or answer the full questionnaire. You get a suggested mix of real ETFs from our database, the reasons behind it, and a plan to put it in place. Research support, not investment advice.")}</PageTitle>
      <PortfolioBuilder home={lens?.name ?? null} currency={lens?.currency ?? "EUR"} />
    </div>
  );
}
