"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { getTourStep, setDemo, setTourStep, TOUR_HIDDEN } from "@/lib/demo";
import { Button } from "./ui/Button";
import { useWorkspace } from "./workspace";

const STEPS: { href: string; page: string; title: string; text: string; why: string }[] = [
  { href: "/dashboard", page: "Home", title: "What InvoiceKit does",
    text: "It turns Shopify orders into GST invoices, then tracks who has paid. This page shows an invented shop: money owed, sales by month and what needs attention.",
    why: "You see late payments without keeping a spreadsheet." },
  { href: "/import", page: "Shopify import", title: "Turn orders into invoices",
    text: "Press “Use sample orders”. GST is worked out for each order from its delivery state. Look at the “Needs a fix” and “Skipped” tabs, then create the invoices.",
    why: "You see the tax and any problems before an invoice number is used. Import the same file again and nothing is invoiced twice." },
  { href: "/invoices", page: "Invoices", title: "Send, collect and correct",
    text: "Open any invoice to download its PDF, record a payment, send a reminder or create a credit note for a return.",
    why: "An issued invoice cannot be changed by accident. Corrections go through a credit note, so your records stay consistent." },
  { href: "/reports", page: "GST reports", title: "Get the figures for your GST return",
    text: "Choose a month or quarter. Sales, credit notes, HSN codes and invoice numbers are already in GSTR-1 tables, ready to download.",
    why: "Your accountant gets CSV files, not a folder of PDFs to type in." },
  { href: "/dashboard", page: "Home", title: "Use it for your own shop",
    text: "Add your business details and GST rate, then import your own order export. It is free and needs no sign-up.",
    why: "Your order file is read in your browser and never uploaded." },
];

/** Explains the product inside the demo. Sits above the page, so that everything can be tried while reading. */
export function DemoTour() {
  const { store } = useWorkspace();
  const path = usePathname();
  const router = useRouter();
  const [step, setStep] = useState(getTourStep);
  if (!store.demo) return null;

  const show = (n: number) => { setTourStep(n); setStep(n); };
  const go = (n: number) => { show(n); if (STEPS[n].href !== path) router.push(STEPS[n].href); };
  // A full reload, so that the other workspace is opened.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  const leave = () => { setDemo(false); window.location.assign("/dashboard"); };
  const s = STEPS[step];

  return (
    <section aria-label="Demo guide" className="mb-6 rounded-xl border border-brand/20 bg-brand-soft p-4 text-sm sm:p-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="w-full text-ink-soft sm:w-auto sm:flex-1">Demo with invented records, kept apart from your own.</p>
        {s ? <Button size="sm" variant="ghost" onClick={() => show(TOUR_HIDDEN)}>Hide guide</Button> : <Button size="sm" variant="ghost" onClick={() => go(0)}>Show guide</Button>}
        <Button size="sm" variant="secondary" onClick={leave}>Exit demo</Button>
      </div>
      {s && (
        <div className="mt-3 border-t border-brand/15 pt-4">
          <div aria-live="polite">
            <p className="text-xs font-medium text-brand">Step {step + 1} of {STEPS.length}</p>
            <h2 className="mt-1 text-base font-semibold">{s.title}</h2>
            <p className="mt-1 max-w-3xl">{s.text}</p>
            <p className="mt-2 max-w-3xl text-ink-soft"><span className="font-medium text-ink">Why it helps:</span> {s.why}</p>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {step > 0 && <Button size="sm" variant="secondary" onClick={() => go(step - 1)}>Back</Button>}
            {step < STEPS.length - 1
              ? <Button size="sm" onClick={() => go(step + 1)}>Next: {STEPS[step + 1].title}</Button>
              : <Button size="sm" onClick={leave}>Start with my own shop</Button>}
            {s.href !== path && <Link href={s.href} className="px-2 py-2 font-medium text-brand underline">Back to {s.page}</Link>}
          </div>
        </div>
      )}
    </section>
  );
}
