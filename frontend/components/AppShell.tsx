"use client";

import { clsx } from "clsx";
import { BarChart3, FileCheck2, FileMinus2, FileText, Home, Menu, Package, Plus, Settings, Upload, Users, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";
import { setDemo } from "@/lib/demo";
import { Logo } from "./Logo";
import { Button } from "./ui/Button";
import { Notice } from "./ui/misc";
import { useWorkspace } from "./workspace";

const NAV = [
  { group: null, items: [{ href: "/dashboard", label: "Home", icon: Home }, { href: "/import", label: "Shopify import", icon: Upload }] },
  { group: "Sales", items: [{ href: "/invoices", label: "Invoices", icon: FileText }, { href: "/quotes", label: "Quotes", icon: FileCheck2 }, { href: "/credit-notes", label: "Credit notes", icon: FileMinus2 }] },
  { group: "Records", items: [{ href: "/customers", label: "Customers", icon: Users }, { href: "/products", label: "Products", icon: Package }] },
  { group: "Business", items: [{ href: "/reports", label: "GST reports", icon: BarChart3 }, { href: "/settings", label: "Settings", icon: Settings }] },
];
const TABS = [NAV[0].items[0], NAV[1].items[0], null, NAV[0].items[1]];

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  const active = (href: string) => path === href || path.startsWith(`${href}/`);

  const nav = (
    <nav aria-label="Main" className="space-y-5">
      {NAV.map(({ group, items }) => (
        <div key={group ?? "top"}>
          {group && <p className="mb-1 px-3 text-xs font-medium text-ink-faint">{group}</p>}
          {items.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} onClick={() => setMenu(false)} aria-current={active(href) ? "page" : undefined}
              className={clsx("flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm transition lg:min-h-[36px]",
                active(href) ? "bg-brand-soft font-medium text-brand" : "text-ink-soft hover:bg-ink/5 hover:text-ink")}>
              <Icon className="h-[18px] w-[18px]" aria-hidden /> {label}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-dvh lg:pl-60">
      <a href="#main" className="sr-only z-50 rounded bg-white px-4 py-2 focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>
      <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col border-r border-line bg-white px-3 py-5 lg:flex">
        <Link href="/dashboard" className="mb-6 px-3"><Logo /></Link>
        <Link href="/invoices/new" className="mb-5 flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-brand text-sm font-medium text-white hover:bg-brand-dark">
          <Plus className="h-4 w-4" aria-hidden /> New invoice
        </Link>
        <div className="flex-1 overflow-y-auto">{nav}</div>
        <StorageStatus />
      </aside>

      <main id="main" className="mx-auto max-w-6xl px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-12 lg:pt-8"><DemoBanner />{children}</main>

      {menu && (
        <div className="fixed inset-0 z-30 overflow-y-auto bg-white px-4 pb-28 pt-5 lg:hidden">
          <div className="mb-5 px-3"><Logo /></div>
          {nav}
          <div className="mt-6"><StorageStatus onNavigate={() => setMenu(false)} /></div>
        </div>
      )}
      <nav aria-label="Quick" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        {TABS.map((t) => t ? (
          <Link key={t.href} href={t.href} onClick={() => setMenu(false)} aria-current={active(t.href) ? "page" : undefined}
            className={clsx("flex h-16 flex-col items-center justify-center gap-1 text-xs", active(t.href) && !menu ? "font-medium text-brand" : "text-ink-soft")}>
            <t.icon className="h-5 w-5" aria-hidden /> {t.label.replace("Shopify import", "Import")}
          </Link>
        ) : (
          <Link key="new" href="/invoices/new" onClick={() => setMenu(false)} aria-label="New invoice" className="grid h-16 place-items-center">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-brand text-white active:scale-95"><Plus className="h-6 w-6" aria-hidden /></span>
          </Link>
        ))}
        <button type="button" onClick={() => setMenu(!menu)} aria-expanded={menu} className={clsx("flex h-16 flex-col items-center justify-center gap-1 text-xs", menu ? "font-medium text-brand" : "text-ink-soft")}>
          {menu ? <X className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />} {menu ? "Close" : "More"}
        </button>
      </nav>
    </div>
  );
}

function DemoBanner() {
  const { store } = useWorkspace();
  if (!store.demo) return null;
  return (
    <div className="mb-5">
      {/* A full reload, so that the other workspace is opened. */}
      {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination */}
      <Notice tone="info" action={<Button size="sm" variant="secondary" onClick={() => { setDemo(false); window.location.assign("/dashboard"); }}>Exit demo</Button>}>
        This is a demo with invented records. Change anything you like. It is kept apart from your own invoices.
      </Notice>
    </div>
  );
}

/** Says plainly where records are kept: losing a browser profile must not be a surprise. */
function StorageStatus({ onNavigate }: { onNavigate?: () => void }) {
  const { store, email } = useWorkspace();
  return (
    <Link href="/settings#data" onClick={onNavigate} className="block rounded-lg border border-line px-3 py-2.5 text-xs text-ink-soft hover:bg-canvas">
      <span className="flex items-center gap-2 font-medium text-ink">
        <span className={clsx("h-2 w-2 rounded-full", store.kind === "cloud" ? "bg-emerald-600" : "bg-amber-500")} aria-hidden />
        {store.demo ? "Demo records" : store.kind === "cloud" ? "Saved to your account" : "Saved in this browser"}
      </span>
      <span className="mt-0.5 block truncate">{store.demo ? "Not your own data" : store.kind === "cloud" ? email : "Back up your data"}</span>
    </Link>
  );
}
