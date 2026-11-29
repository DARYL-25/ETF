import { BookOpen, Briefcase, MoreHorizontal, Search } from "lucide-react";

export type NavItem = { href: string; label: string; hint: string; isNew?: boolean };
export type NavGroup = { id: string; label: string; icon: typeof Search; items: NavItem[] };

/** Every feature of the site, grouped the way readers look for them. The header, the phone menu and the footer share it. */
export const NAV_GROUPS: NavGroup[] = [
  { id: "find", label: "Find ETFs", icon: Search, items: [
    { href: "/find", label: "FindMyETF", hint: "A few questions, then the ETFs that fit" },
    { href: "/assistant", label: "Ask the AI", hint: "Describe what you need in plain words" },
    { href: "/screener", label: "Screener", hint: "Filter and sort every ETF" },
    { href: "/themes", label: "Themes", hint: "AI, defence, healthcare and more" },
    { href: "/indices", label: "Indices", hint: "Every fund on an index, side by side" },
    { href: "/compare", label: "Compare", hint: "Two to five ETFs and their overlap" },
    { href: "/holdings", label: "Which ETFs hold it", hint: "Search a company, see the funds" },
    { href: "/launches", label: "New ETFs", hint: "Recently launched funds" },
    { href: "/fees", label: "Fees by index", hint: "The cheapest way into each index" },
    { href: "/quadrants", label: "Fee and size quadrants", hint: "Cheap and large, at a glance" },
  ] },
  { id: "portfolio", label: "Portfolio", icon: Briefcase, items: [
    { href: "/portfolio/build", label: "Build a portfolio", hint: "Suggested by AI from your answers", isNew: true },
    { href: "/portfolio", label: "Portfolio tracker", hint: "Follow your portfolios" },
    { href: "/portfolio/doctor", label: "Review and AI assessment", hint: "Weaknesses, overlap, costs and options" },
    { href: "/dashboard", label: "Dashboard", hint: "Your portfolios, lists and copilot" },
    { href: "/watchlists", label: "Watchlists", hint: "Funds you follow, with alerts" },
    { href: "/tools/simulator", label: "Simulator", hint: "What regular investing could become" },
    { href: "/tools/true-cost", label: "True cost", hint: "Fees, spreads and taxes together" },
    { href: "/tools", label: "All tools", hint: "Every calculator and tool" },
  ] },
  { id: "learn", label: "Learn", icon: BookOpen, items: [
    { href: "/academy", label: "Lessons", hint: "ETF basics to advanced, with quizzes" },
    { href: "/academy/glossary", label: "Glossary", hint: "Every term explained" },
    { href: "/academy/calculators", label: "Calculators", hint: "Compound growth, fees and more" },
    { href: "/tax", label: "Tax notes", hint: "Rules by country, from official sources" },
    { href: "/tax/envelopes", label: "Tax accounts", hint: "PEA, assurance-vie, ISA, pillar 3a…" },
    { href: "/methodology", label: "Methodology", hint: "How we rank and review" },
  ] },
  { id: "more", label: "More", icon: MoreHorizontal, items: [
    { href: "/newsletter", label: "Newsletter", hint: "New features and news by email", isNew: true },
    { href: "/pricing", label: "Pricing", hint: "Free and Premium" },
    { href: "/data", label: "Data and updates", hint: "Where figures come from, and when" },
    { href: "/list-your-etf", label: "List your ETFs", hint: "For issuers of any size" },
    { href: "/profile", label: "Account", hint: "Your settings and data" },
  ] },
];
