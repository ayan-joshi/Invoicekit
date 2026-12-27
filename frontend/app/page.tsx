import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { LeaveDemo } from "@/components/LeaveDemo";
import { Logo } from "@/components/Logo";
import { PublicFooter } from "@/components/PublicPage";
import { LinkButton } from "@/components/ui/Button";

const FEATURES: [string, string][] = [
  ["Tax worked out per order", "CGST and SGST, UTGST or IGST from the delivery state. Shipping and discounts are taxed the way GST expects, and every invoice totals exactly what the customer paid."],
  ["Rates that follow the calendar", "Sold at 12% until September and 5% after? Set both once. Each order gets the rate for its date, or the rate of its own SKU."],
  ["Numbers you can defend", "Consecutive, never reused, restarted each financial year. Import the same file twice and orders already invoiced are skipped."],
  ["Returns handled properly", "Credit notes for full or partial returns, linked to the original invoice and capped at what is left to credit."],
  ["Know who still owes you", "Record payments, see what is overdue, and send a WhatsApp or email reminder. Unpaid invoices can carry a UPI QR code."],
  ["GSTR-1 in tables", "B2B, B2C, credit notes, HSN summary and document ranges for any month or quarter, as CSV for your accountant."],
];
const STEPS: [string, string][] = [
  ["Add your business", "GSTIN, address, logo and GST rate. Once."],
  ["Drop in the Shopify export", "See every order, its tax, and anything that needs a fix, before a number is used."],
  ["Create and download", "One ZIP with a PDF per order, or a single file for printing."],
];

export default function LandingPage() {
  return (
    <div className="bg-white">
      <LeaveDemo />
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
        <Logo />
        <div className="flex items-center gap-1 sm:gap-2">
          <Link href="/login" className="inline-flex min-h-[44px] items-center px-3 text-sm text-ink-soft hover:text-ink">Sign in</Link>
          <LinkButton href="/dashboard">Open app</LinkButton>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-20 pt-10 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pt-20">
          <div>
            <h1 className="text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">GST invoices for every Shopify order</h1>
            <p className="mt-5 max-w-lg text-lg text-ink-soft">Upload the order export. Get numbered, compliant PDFs, a register of who has paid, and the figures for your GST return.</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <LinkButton href="/dashboard" className="px-6">Create invoices <ArrowRight className="h-4 w-4" aria-hidden /></LinkButton>
              <LinkButton href="/demo" prefetch={false} variant="secondary" className="px-6">Try the demo shop</LinkButton>
            </div>
            <p className="mt-5 text-sm text-ink-faint">Free to use. No sign-up needed. The demo has a short guide and sample orders to try.</p>
          </div>
          <SampleInvoice />
        </section>

        <section className="border-y border-line bg-canvas">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
            <h2 className="max-w-xl text-2xl font-semibold tracking-tight sm:text-3xl">Built around what goes wrong with invoicing in India</h2>
            <dl className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(([t, d]) => <div key={t} className="border-t-2 border-brand pt-4"><dt className="font-semibold">{t}</dt><dd className="mt-2 text-sm leading-relaxed text-ink-soft">{d}</dd></div>)}
            </dl>
          </div>
        </section>

        <section id="how" className="mx-auto max-w-6xl scroll-mt-8 px-4 py-16 sm:px-6 lg:py-20">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">How it works</h2>
          <ol className="mt-10 grid gap-8 sm:grid-cols-3">
            {STEPS.map(([t, d], i) => <li key={t}><span className="text-3xl font-semibold tabular-nums text-brand">{i + 1}</span><h3 className="mt-2 font-semibold">{t}</h3><p className="mt-1 text-sm text-ink-soft">{d}</p></li>)}
          </ol>
          <LinkButton href="/demo" prefetch={false} variant="secondary" className="mt-10">See it with sample orders <ArrowRight className="h-4 w-4" aria-hidden /></LinkButton>
        </section>

        <section className="bg-brand text-white">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-16 sm:px-6 lg:grid-cols-2">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Your records stay yours</h2>
            <div className="space-y-4 text-white/85">
              <p>Order exports are read in your browser and never uploaded. Invoices are saved in this browser, or in your account if you sign in.</p>
              <p>To make a PDF, the invoice is sent to our PDF service, turned into a file and discarded. Download a full backup whenever you like.</p>
              <LinkButton href="/dashboard" variant="secondary" className="mt-2 border-white">Open InvoiceKit</LinkButton>
            </div>
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}

function SampleInvoice() {
  return (
    <figure aria-label="Sample invoice" className="relative mx-auto w-full max-w-md rounded-lg border border-line bg-white p-5 text-xs shadow-[0_24px_60px_-20px_rgba(15,52,96,.35)] sm:p-7">
      <div className="flex justify-between border-b-2 border-brand pb-4">
        <div><p className="text-sm font-semibold">Aryan Traders</p><p className="text-ink-faint">Mumbai, Maharashtra (27)</p></div>
        <div className="text-right"><p className="text-sm font-semibold text-brand">TAX INVOICE</p><p className="tabular-nums">INV/26-27/048</p></div>
      </div>
      <div className="flex justify-between py-4"><div><p className="text-ink-faint">Billed to</p><p className="font-medium">Asha Rao, Bengaluru</p></div><div className="text-right"><p className="text-ink-faint">Place of supply</p><p className="font-medium">Karnataka (29)</p></div></div>
      <table className="w-full tabular-nums">
        <thead><tr className="border-y border-line text-left text-ink-faint"><th className="py-2 font-medium">Item</th><th className="py-2 text-right font-medium">Taxable</th><th className="py-2 text-right font-medium">IGST 5%</th><th className="py-2 text-right font-medium">Total</th></tr></thead>
        <tbody>
          <tr className="border-b border-line"><td className="py-2.5">Cotton shirt</td><td className="text-right">1,000.00</td><td className="text-right">50.00</td><td className="text-right">1,050.00</td></tr>
          <tr className="border-b border-line"><td className="py-2.5">Shipping</td><td className="text-right">95.24</td><td className="text-right">4.76</td><td className="text-right">100.00</td></tr>
        </tbody>
      </table>
      <div className="flex items-baseline justify-end gap-6 pt-4"><span className="text-ink-faint">Total</span><span className="text-lg font-semibold tabular-nums">₹1,150.00</span></div>
      <figcaption className="mt-3 text-ink-faint">Sample</figcaption>
    </figure>
  );
}
