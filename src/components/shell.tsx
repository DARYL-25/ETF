import { getT } from "@/lib/i18n/server";
import { use } from "react";
import Link from "next/link";
import { Bookmark, Briefcase, Home, Scale, SlidersHorizontal } from "lucide-react";
import { NavLink } from "./nav-link";
import { Palette } from "./palette";
import { LensPicker } from "./lens-picker";
import { LangSwitch } from "./lang-switch";
import { DesktopNav, MenuSheet } from "./site-nav";
import { NAV_GROUPS } from "@/lib/nav";
import { NewsletterForm } from "./newsletter-form";
import { getLens } from "@/lib/lens-server";
import { Wordmark as Brand } from "./logo";
import { PriceTape } from "./price-tape";
import { Suspense } from "react";
import { cookies } from "next/headers";

function Wordmark() {
  const t = use(getT());
  return (
    <Link href="/" className="flex flex-none items-center no-underline" aria-label={t("ETF Intelligence, home")}>
      <span className="sm:hidden"><Brand size={32} text="hidden" /></span>
      <span className="hidden sm:inline-flex"><Brand size={34} text="text-[1.3rem]" /></span>
    </Link>
  );
}

const LEGAL: [string, string][] = [["Terms of use", "/legal/terms"], ["Privacy", "/legal/privacy"], ["Legal notice", "/legal/notice"]];

export async function Shell({ children }: { children: React.ReactNode }) {
  const t = await getT();
  const lens = await getLens();
  // A session cookie is enough to pick the header's words; pages that show private data check the session properly.
  const signedIn = (await cookies()).getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"));
  const tab = "flex flex-1 flex-col items-center gap-0.5 py-2 text-[0.72rem] font-medium text-muted no-underline aria-[current=page]:text-pine";
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/85 backdrop-blur-xl">
        <div className="mx-auto flex h-[4.1rem] max-w-[84rem] items-center gap-4 px-4 lg:gap-5 lg:px-8">
          <Wordmark />
          <DesktopNav />
          <div className="ml-auto min-w-0 flex-1 sm:max-w-[13rem] lg:max-w-[20rem] xl:max-w-none xl:flex-none xl:w-[11.5rem] 2xl:w-[12rem]"><Palette /></div>
          <LensPicker current={lens?.code ?? null} />
          <div className="hidden md:block"><LangSwitch /></div>
          <Link href={signedIn ? "/profile" : "/login"} className="hidden whitespace-nowrap px-1 font-semibold text-ink no-underline hover:text-pine md:inline">{signedIn ? t("My account") : t("Sign in")}</Link>
          <Link href={signedIn ? "/dashboard" : "/portfolio/build"} className="btn btn-navy hidden whitespace-nowrap no-underline 2xl:inline-flex">{signedIn ? t("Dashboard") : t("Build a portfolio")}</Link>
          <div className="hidden lg:block xl:hidden"><MenuSheet /></div>
        </div>
      </header>
      <Suspense><PriceTape /></Suspense>
      <main className="mx-auto w-full max-w-[84rem] flex-1 px-4 py-7 lg:px-8 lg:py-10">{children}</main>
      <footer className="border-t border-line bg-surface pb-24 lg:pb-0">
        <div className="mx-auto flex max-w-[84rem] flex-col gap-10 px-4 py-12 text-[0.9rem] text-muted lg:flex-row lg:justify-between lg:px-8">
          <div className="flex max-w-[26rem] flex-col gap-3">
            <Link href="/" className="no-underline" aria-label={t("ETF Intelligence, home")}><Brand size={30} text="text-[1.15rem]" /></Link>
            <p className="leading-relaxed">{t("General information, not investment or tax advice. Prices are end-of-day values, never real time. Figures come from issuers and official lists and can contain errors, so check the issuer's documents before you act.")}</p>
            <p className="leading-relaxed"><b className="text-ink">{t("ETF issuer?")}</b> {t("If your funds are not listed yet, whatever your size,")} <Link href="/list-your-etf" className="prose-link">{t("ask us to add them")}</Link>.</p>
            <div className="mt-2 flex flex-col gap-2" id="newsletter">
              <b className="font-display text-ink">{t("Newsletter")}</b>
              <NewsletterForm source="footer" />
            </div>
            <div className="md:hidden"><LangSwitch /></div>
          </div>
          <div className="grid grid-cols-2 gap-x-10 gap-y-8 sm:grid-cols-4">
            {NAV_GROUPS.map((col) => (
              <div key={col.id} className="flex flex-col gap-2.5">
                <b className="font-display text-ink">{t(col.label)}</b>
                {col.items.map((item) => <Link key={item.href} href={item.href} className="no-underline hover:text-pine">{t(item.label)}</Link>)}
                {col.id === "more" ? LEGAL.map(([label, href]) => <Link key={href} href={href} className="no-underline hover:text-pine">{t(label)}</Link>) : null}
              </div>
            ))}
          </div>
        </div>
      </footer>
      <nav aria-label={t("Main, phone")} className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface/95 backdrop-blur lg:hidden">
        <NavLink href="/" label={t("Home")} className={tab}><Home size={19} aria-hidden /></NavLink>
        <NavLink href="/screener" label={t("Screener")} also={["/etfs"]} className={tab}><SlidersHorizontal size={19} aria-hidden /></NavLink>
        <NavLink href="/compare" label={t("Compare")} className={tab}><Scale size={19} aria-hidden /></NavLink>
        <NavLink href="/portfolio/build" label={t("Build")} also={["/portfolio"]} className={tab}><Briefcase size={19} aria-hidden /></NavLink>
        <NavLink href="/watchlists" label={t("Lists")} className={tab}><Bookmark size={19} aria-hidden /></NavLink>
        <MenuSheet variant="tab" />
      </nav>
    </div>
  );
}
