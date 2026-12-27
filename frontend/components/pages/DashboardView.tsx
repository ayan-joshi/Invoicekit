"use client";

import { clsx } from "clsx";
import { ArrowRight, Check, Plus, Upload } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { SalesChart } from "@/components/SalesChart";
import { LinkButton } from "@/components/ui/Button";
import { Card, PageHeader, StatusBadge } from "@/components/ui/misc";
import { useWorkspace } from "@/components/workspace";
import { daysBetween, financialYear, financialYearStart, formatDate, today } from "@/lib/domain/dates";
import { displayStatus, sellerProblems } from "@/lib/domain/documents";
import { formatMoney } from "@/lib/domain/money";

export function DashboardView() {
  const { data, balances } = useWorkspace();
  const on = today();

  const s = useMemo(() => {
    const fy = financialYearStart(on);
    const months = lastMonths(on, 12).map((month) => ({ month, value: 0 }));
    const byMonth = new Map(months.map((m) => [m.month, m]));
    let sales = 0, due = 0, overdue = 0, dueCount = 0;
    const late: { id: string; number: string; name: string; due: number; days: number }[] = [];
    for (const d of data.documents) {
      if (d.type === "quote" || d.status !== "issued") continue;
      const net = d.type === "credit_note" ? -d.totals.taxable : d.totals.taxable;
      if (d.date >= fy) sales += net;
      const m = byMonth.get(d.date.slice(0, 7));
      if (m) m.value += net;
      const b = balances.get(d.id);
      if (d.type !== "invoice" || !b || b.due <= 0) continue;
      due += b.due; dueCount++;
      if (d.dueDate && d.dueDate < on) {
        overdue += b.due;
        late.push({ id: d.id, number: d.number!, name: d.buyer.name, due: b.due, days: daysBetween(d.dueDate, on) });
      }
    }
    const received = data.payments.filter((p) => p.date.slice(0, 7) === on.slice(0, 7)).reduce((a, p) => a + (p.kind === "refund" ? -p.amount : p.amount), 0);
    return { months, sales, due, dueCount, overdue, received, late: late.sort((a, b) => b.days - a.days) };
  }, [data.documents, data.payments, balances, on]);

  const recent = useMemo(() => [...data.documents].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6), [data.documents]);
  const drafts = data.documents.filter((d) => d.status === "draft").length;
  const refunds = data.documents.filter((d) => d.status === "issued" && (balances.get(d.id)?.due ?? 0) < 0).length;

  const steps = [
    { done: Object.keys(sellerProblems(data.settings.seller)).length === 0, href: "/settings", title: "Add your business details", text: "GSTIN, address and state appear on every invoice." },
    { done: data.settings.taxRules.length > 0, href: "/settings#tax", title: "Set your GST rate", text: "Used for Shopify orders and new items." },
    { done: data.documents.some((d) => d.type === "invoice" && d.number), href: "/import", title: "Create your first invoices", text: "Import a Shopify export, or write one by hand." },
  ];
  const next = steps.findIndex((x) => !x.done);

  return (
    <>
      <PageHeader title={data.settings.seller.name || "Welcome to InvoiceKit"} description={next >= 0 ? "Three steps to your first GST invoice." : `Financial year ${financialYear(on)}`}
        actions={next < 0 && <><LinkButton variant="secondary" href="/import"><Upload className="h-4 w-4" aria-hidden /> Import orders</LinkButton><LinkButton href="/invoices/new"><Plus className="h-4 w-4" aria-hidden /> New invoice</LinkButton></>} />

      {next >= 0 && (
        <Card className="mb-5" flush>
          <ol className="divide-y divide-line">
            {steps.map((x, i) => (
              <li key={x.title} className="flex items-center gap-4 px-4 py-4 sm:px-5">
                <span className={clsx("grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-medium", x.done ? "bg-emerald-100 text-emerald-800" : i === next ? "bg-brand text-white" : "bg-canvas text-ink-faint")}>
                  {x.done ? <Check className="h-4 w-4" aria-label="Done" /> : i + 1}
                </span>
                <div className="min-w-0 flex-1"><p className="font-medium">{x.title}</p><p className="text-sm text-ink-soft">{x.text}</p></div>
                {i === next && <LinkButton size="sm" href={x.href}>Start</LinkButton>}
              </li>
            ))}
          </ol>
        </Card>
      )}

      {data.documents.length === 0 && <p className="text-sm text-ink-soft">Want to look around first? <Link href="/demo" prefetch={false} className="font-medium text-brand underline">Open the demo shop</Link>. It does not touch your own records.</p>}

      {data.documents.length > 0 && (
        <>
          <dl className="mb-5 grid grid-cols-2 overflow-hidden rounded-xl border border-line bg-white shadow-card lg:grid-cols-4">
            {[
              { k: "Awaiting payment", v: s.due, note: `${s.dueCount} ${s.dueCount === 1 ? "invoice" : "invoices"}` },
              { k: "Overdue", v: s.overdue, note: `${s.late.length} ${s.late.length === 1 ? "invoice" : "invoices"}`, bad: s.overdue > 0 },
              { k: "Received this month", v: s.received, note: "Payments less refunds" },
              { k: "Sales this year", v: s.sales, note: "Before GST, less credits" },
            ].map((x, i) => (
              <div key={x.k} className={clsx("border-line p-4 sm:p-5", i % 2 === 1 && "border-l", i > 1 && "border-t lg:border-t-0", i === 2 && "lg:border-l")}>
                <dt className="text-sm text-ink-soft">{x.k}</dt>
                <dd className={clsx("mt-1 break-words text-lg font-semibold tabular-nums sm:text-2xl", x.bad && "text-red-700")}>{formatMoney(x.v)}</dd>
                <dd className="mt-0.5 text-xs text-ink-faint">{x.note}</dd>
              </div>
            ))}
          </dl>
          <div className="grid items-start gap-5 lg:grid-cols-[3fr_2fr]">
            <Card title="Net sales" description="Last 12 months, before GST"><SalesChart months={s.months} /></Card>
            <Card title="Needs attention" flush>
              {s.late.length + drafts + refunds === 0 ? <p className="px-5 pb-5 text-sm text-ink-soft">Nothing is overdue and no drafts are waiting.</p> : (
                <ul className="divide-y divide-line border-t border-line text-sm">
                  {refunds > 0 && <Row href="/invoices" title={`${refunds} ${refunds === 1 ? "refund" : "refunds"} due`} note="Credited more than was owed" />}
                  {s.late.slice(0, 5).map((l) => <Row key={l.id} href={`/documents/${l.id}`} title={l.name} note={`${l.number}, ${l.days} ${l.days === 1 ? "day" : "days"} late`} value={formatMoney(l.due)} />)}
                  {s.late.length > 5 && <Row href="/invoices" title={`${s.late.length - 5} more overdue`} note="See all invoices" />}
                  {drafts > 0 && <Row href="/invoices" title={`${drafts} ${drafts === 1 ? "draft" : "drafts"} not issued`} note="Finish or delete them" />}
                </ul>
              )}
            </Card>
          </div>
          <Card className="mt-5" title="Recent activity" flush>
            <ul className="divide-y divide-line border-t border-line text-sm">
              {recent.map((d) => (
                <li key={d.id}><Link href={`/documents/${d.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-canvas sm:px-5">
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{d.buyer.name || "No customer"}</span><span className="text-xs text-ink-faint">{d.number ?? "Draft"}, {formatDate(d.date)}</span></span>
                  <StatusBadge status={displayStatus(d, balances.get(d.id), on)} /><span className="w-28 text-right tabular-nums">{formatMoney(d.totals.total)}</span>
                </Link></li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </>
  );
}

function Row({ href, title, note, value }: { href: string; title: string; note: string; value?: string }) {
  return (
    <li><Link href={href} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas sm:px-5">
      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{title}</span><span className="text-xs text-ink-faint">{note}</span></span>
      {value && <span className="tabular-nums">{value}</span>}<ArrowRight className="h-4 w-4 text-ink-faint" aria-hidden />
    </Link></li>
  );
}

function lastMonths(date: string, count: number): string[] {
  const [y, m] = date.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => {
    const n = y * 12 + (m - 1) - (count - 1 - i);
    return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
  });
}
