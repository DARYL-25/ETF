"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Menu, X } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import { ThemeToggle } from "./theme-toggle";
import { NAV_GROUPS, type NavGroup as Group, type NavItem as Item } from "@/lib/nav";

const isActive = (path: string, href: string) => (href === "/portfolio" ? path === "/portfolio" : path === href || path.startsWith(`${href}/`));

/** Closes on a click outside, on Escape, and when the page changes. */
function useDismiss(open: boolean, close: () => void, ref: React.RefObject<HTMLElement | null>, panel?: React.RefObject<HTMLElement | null>) {
  const path = usePathname();
  useEffect(() => { close(); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { const target = e.target as Node; if (ref.current && !ref.current.contains(target) && !panel?.current?.contains(target)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open, close, ref, panel]);
}

function ItemLink({ item, path }: { item: Item; path: string }) {
  const t = useT();
  return (
    <Link href={item.href} aria-current={isActive(path, item.href) ? "page" : undefined} className="group block rounded-xl px-3 py-2 no-underline hover:bg-sunken aria-[current=page]:bg-sunken">
      <span className="flex items-center gap-2 font-semibold text-ink group-hover:text-pine">{t(item.label)}{item.isNew ? <span className="rounded-full bg-pine/15 px-1.5 text-[0.68rem] font-bold uppercase tracking-wide text-pine">{t("New")}</span> : null}</span>
      <span className="block text-[0.8rem] text-muted">{t(item.hint)}</span>
    </Link>
  );
}

/** A header menu that opens on hover or click and closes on its own. */
function Dropdown({ group }: { group: Group }) {
  const t = useT();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const close = () => setOpen(false);
  useDismiss(open, close, ref);
  const hover = (next: boolean) => {
    if (!matchMedia("(hover: hover)").matches) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(next), next ? 60 : 180);
  };
  const active = group.items.some((i) => isActive(path, i.href));
  const wide = group.items.length > 6;
  return (
    <div ref={ref} className="relative" onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-2 font-medium transition-colors hover:text-pine ${active || open ? "text-ink" : "text-muted"}`}>
        {t(group.label)}<ChevronDown size={14} aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`} />
        {active ? <span className="absolute inset-x-2.5 -bottom-[0.95rem] h-0.5 rounded bg-pine" aria-hidden /> : null}
      </button>
      {open ? (
        <div id={id} className={`panel absolute left-0 top-full z-50 mt-2 p-2 shadow-xl ${wide ? "grid w-[34rem] grid-cols-2" : "w-72"}`}>
          {group.items.map((item) => <ItemLink key={item.href} item={item} path={path} />)}
          {group.id === "more" ? <div className="mt-1 border-t border-line px-3 pt-2"><ThemeToggle /></div> : null}
        </div>
      ) : null}
    </div>
  );
}

export function DesktopNav() {
  const t = useT();
  return <nav aria-label={t("Main")} className="hidden items-center gap-0.5 xl:flex">{NAV_GROUPS.map((g) => <Dropdown key={g.id} group={g} />)}</nav>;
}

/** The full menu for phones and tablets: every feature, grouped, one tap away. */
export function MenuSheet({ variant = "header" }: { variant?: "header" | "tab" }) {
  const t = useT();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDismiss(open, close, ref, panel);
  useEffect(() => { document.documentElement.style.overflow = open ? "hidden" : ""; return () => { document.documentElement.style.overflow = ""; }; }, [open]);
  return (
    <div ref={ref} className={variant === "tab" ? "flex flex-1" : ""}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} aria-label={t("Menu")}
        className={variant === "tab" ? "flex flex-1 flex-col items-center gap-0.5 py-2 text-[0.72rem] font-medium text-muted" : "chip"}>
        {open ? <X size={variant === "tab" ? 19 : 15} aria-hidden /> : <Menu size={variant === "tab" ? 19 : 15} aria-hidden />}{variant === "tab" ? <span>{t("Menu")}</span> : null}
      </button>
      {/* Rendered in <body>: the phone tab bar has a backdrop blur, which would make "fixed" relative to the bar and squash the sheet to nothing. */}
      {open ? createPortal(
        <div ref={panel} className={`fixed inset-x-0 z-40 overflow-y-auto border-line bg-surface p-4 shadow-xl ${variant === "tab" ? "bottom-[3.6rem] top-16 border-t" : "bottom-0 top-[4.1rem] border-t"}`}>
          <div className="mx-auto grid max-w-3xl gap-5 sm:grid-cols-2">
            {NAV_GROUPS.map((g) => (
              <section key={g.id}>
                <h2 className="mb-1 flex items-center gap-2 px-3 text-[0.8rem] font-bold uppercase tracking-wide text-muted"><g.icon size={14} aria-hidden />{t(g.label)}</h2>
                {g.items.map((item) => <ItemLink key={item.href} item={item} path={path} />)}
              </section>
            ))}
            <div className="px-3 sm:col-span-2"><ThemeToggle /></div>
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
