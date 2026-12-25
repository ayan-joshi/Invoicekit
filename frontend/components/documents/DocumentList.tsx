"use client";

import { Archive, ChevronLeft, ChevronRight, FileDown, FileText, Plus, Search, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useMemo, useState } from "react";
import { saveText } from "@/lib/api";
import { toCsv } from "@/lib/domain/csv";
import { formatDate, today } from "@/lib/domain/dates";
import { displayStatus, newId } from "@/lib/domain/documents";
import type { DisplayStatus } from "@/lib/domain/documents";
import { formatMoney, toDecimal } from "@/lib/domain/money";
import type { DocType, InvoiceDoc } from "@/lib/domain/types";
import { Button, LinkButton } from "../ui/Button";
import { Card, EmptyState, PageHeader, Pills, statusLabel, StatusBadge } from "../ui/misc";
import { errorMessage, useToast } from "../ui/toast";
import { useWorkspace } from "../workspace";
import { useDownload } from "./useDownload";

const PAGE = 50;
type Filter = "all" | "open" | DisplayStatus;

const COPY: Record<DocType, { title: string; empty: string; filters: Filter[] }> = {
  invoice: { title: "Invoices", empty: "Create one for a customer, or turn a Shopify export into invoices.", filters: ["all", "open", "overdue", "paid", "refund_due", "draft", "cancelled"] },
  quote: { title: "Quotes", empty: "Send a price first, then turn it into an invoice when the customer accepts.", filters: ["all", "issued", "accepted", "declined", "expired", "draft"] },
  credit_note: { title: "Credit notes", empty: "To credit a return or correct a price, open the invoice and choose Credit note.", filters: ["all", "issued", "cancelled"] },
};
const OPEN: DisplayStatus[] = ["unpaid", "partial", "overdue"];

export function DocumentList({ type }: { type: DocType }) {
  const { data, balances, addPayment } = useWorkspace();
  const router = useRouter();
  const toast = useToast();
  const { download, progress, busy } = useDownload();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [marking, setMarking] = useState(false);
  const search = useDeferredValue(query);
  const copy = COPY[type];

  const rows = useMemo(() => {
    const on = today();
    return data.documents
      .filter((d) => d.type === type)
      .map((doc) => ({ doc, status: displayStatus(doc, balances.get(doc.id), on), due: balances.get(doc.id)?.due ?? 0 }))
      .sort((a, b) => b.doc.date.localeCompare(a.doc.date) || (b.doc.number ?? "~").localeCompare(a.doc.number ?? "~", "en", { numeric: true }));
  }, [data.documents, balances, type]);

  const matches = (f: Filter, s: DisplayStatus) => f === "all" || (f === "open" ? OPEN.includes(s) : f === s);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(({ doc, status }) =>
      matches(filter, status) && (!from || doc.date >= from) && (!to || doc.date <= to) &&
      (!q || [doc.number, doc.orderRef, doc.buyer.name, doc.buyer.phone, doc.buyer.email, doc.buyer.gstin].some((v) => v?.toLowerCase().includes(q))));
  }, [rows, search, filter, from, to]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const current = Math.min(page, pages - 1);
  const visible = filtered.slice(current * PAGE, (current + 1) * PAGE);
  const chosen = filtered.filter((r) => selected.has(r.doc.id));
  const target = chosen.length ? chosen : filtered;
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0); setSelected(new Set()); };
  const allOnPage = visible.length > 0 && visible.every((r) => selected.has(r.doc.id));

  function toggle(ids: string[], on: boolean) {
    const next = new Set(selected);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    setSelected(next);
  }

  async function markPaid() {
    const unpaid = chosen.filter((r) => OPEN.includes(r.status));
    setMarking(true);
    let done = 0;
    try {
      for (const r of unpaid) {
        await addPayment({ id: newId(), documentId: r.doc.id, kind: "payment", amount: r.due, date: today(), method: "Other", reference: "", createdAt: new Date().toISOString() });
        done++;
      }
      setSelected(new Set());
      toast(`${done} marked as paid today`);
    } catch (e) {
      toast(`${done} of ${unpaid.length} marked as paid. ${errorMessage(e)}`, "error");
    } finally {
      setMarking(false);
    }
  }

  function exportCsv() {
    saveText(`${copy.title.toLowerCase().replace(" ", "-")}-${today()}.csv`, toCsv([
      ["Number", "Date", "Due date", "Status", "Order", "Customer", "GSTIN", "Place of supply", "Taxable", "CGST", "SGST/UTGST", "IGST", "Round off", "Total", "Balance due"],
      ...target.map(({ doc: d, status, due }) => [d.number ?? "", d.date, d.dueDate ?? "", statusLabel(status), d.orderRef ?? "", d.buyer.name, d.buyer.gstin, d.placeOfSupply,
        ...[d.totals.taxable, d.totals.cgst, d.totals.sgst, d.totals.igst, d.totals.roundOff, d.totals.total, d.type === "invoice" && d.status === "issued" ? due : 0].map(toDecimal)]),
    ]));
  }

  const createActions = type === "invoice" ? (
    <><LinkButton href="/import" variant="secondary"><Upload className="h-4 w-4" aria-hidden /> Import orders</LinkButton><LinkButton href="/invoices/new"><Plus className="h-4 w-4" aria-hidden /> New invoice</LinkButton></>
  ) : type === "quote" ? <LinkButton href="/quotes/new"><Plus className="h-4 w-4" aria-hidden /> New quote</LinkButton> : null;

  if (rows.length === 0) {
    return <><PageHeader title={copy.title} /><Card><EmptyState icon={FileText} title={`No ${copy.title.toLowerCase()} yet`} action={createActions ?? <LinkButton href="/invoices" variant="secondary">Go to invoices</LinkButton>}>{copy.empty}</EmptyState></Card></>;
  }

  return (
    <>
      <PageHeader title={copy.title} actions={createActions} />
      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Pills label="Status" value={filter} onChange={reset(setFilter)}
          options={copy.filters.map((f) => ({ value: f, label: f === "all" ? "All" : f === "open" ? "Awaiting payment" : statusLabel(f), count: rows.filter((r) => matches(f, r.status)).length }))} />
      </div>
      <div className="mb-4 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[1fr_auto]">
        <div className="relative min-w-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" aria-hidden />
          <input type="search" aria-label={`Search ${copy.title.toLowerCase()}`} placeholder="Number, order, customer, phone or GSTIN" value={query} onChange={(e) => reset(setQuery)(e.target.value)} className="control pl-9" />
        </div>
        <div className="flex min-w-0 items-center gap-2 text-sm text-ink-faint">
          <input type="date" aria-label="From date" value={from} max={to || undefined} onChange={(e) => reset(setFrom)(e.target.value)} className="control min-w-0" /> to
          <input type="date" aria-label="To date" value={to} min={from || undefined} onChange={(e) => reset(setTo)(e.target.value)} className="control min-w-0" />
        </div>
      </div>

      <Card flush>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 text-sm">
          <span className="mr-auto tabular-nums text-ink-soft" aria-live="polite">
            {progress ? `Creating PDFs: ${progress.done} of ${progress.total}` : chosen.length ? `${chosen.length} selected` : `${filtered.length} ${filtered.length === 1 ? "document" : "documents"}, ${formatMoney(filtered.filter((r) => r.doc.status !== "cancelled").reduce((a, r) => a + r.doc.totals.total, 0))}`}
          </span>
          {type === "invoice" && chosen.some((r) => OPEN.includes(r.status)) && <Button size="sm" variant="secondary" loading={marking} onClick={markPaid}>Mark paid</Button>}
          <Button size="sm" variant="ghost" onClick={exportCsv} disabled={!target.length}><FileDown className="h-4 w-4" aria-hidden /> CSV</Button>
          <Button size="sm" variant="ghost" disabled={busy || !target.length} onClick={() => download(target.map((r) => r.doc), "single")}><FileText className="h-4 w-4" aria-hidden /> One PDF</Button>
          <Button size="sm" variant="ghost" disabled={busy || !target.length} onClick={() => download(target.map((r) => r.doc), "zip")}><Archive className="h-4 w-4" aria-hidden /> ZIP</Button>
        </div>

        {visible.length === 0 ? (
          <EmptyState icon={Search} title="Nothing matches" action={<Button variant="secondary" onClick={() => { setQuery(""); setFilter("all"); setFrom(""); setTo(""); }}>Clear filters</Button>}>Try another search or a wider date range.</EmptyState>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full">
                <thead className="border-b border-line">
                  <tr>
                    <th className="w-10 pl-4"><input type="checkbox" aria-label="Select page" className="accent-brand" checked={allOnPage} onChange={(e) => toggle(visible.map((r) => r.doc.id), e.target.checked)} /></th>
                    <th className="th">Number</th><th className="th">Date</th><th className="th">Customer</th><th className="th">Status</th><th className="th text-right">Total</th>{type === "invoice" && <th className="th text-right">Due</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {visible.map(({ doc, status, due }) => (
                    <tr key={doc.id} className="cursor-pointer hover:bg-canvas" onClick={(e) => { if (!(e.target as HTMLElement).closest("a,input")) router.push(`/documents/${doc.id}`); }}>
                      <td className="pl-4"><input type="checkbox" aria-label={`Select ${doc.number ?? "draft"}`} className="accent-brand" checked={selected.has(doc.id)} onChange={(e) => toggle([doc.id], e.target.checked)} /></td>
                      <td className="td font-medium"><Link href={`/documents/${doc.id}`} className="hover:underline">{doc.number ?? "Draft"}</Link>{doc.orderRef && <span className="block text-xs font-normal text-ink-faint">Order {doc.orderRef}</span>}</td>
                      <td className="td whitespace-nowrap text-ink-soft">{formatDate(doc.date)}</td>
                      <td className="td max-w-[16rem] truncate">{doc.buyer.name || <span className="text-ink-faint">No customer</span>}</td>
                      <td className="td"><StatusBadge status={status} /></td>
                      <td className="td num">{formatMoney(doc.totals.total)}</td>
                      {type === "invoice" && <td className="td num text-ink-soft">{doc.status === "issued" && due !== 0 ? formatMoney(due) : "–"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line md:hidden">
              {visible.map(({ doc, status }) => (
                <li key={doc.id}>
                  <Link href={`/documents/${doc.id}`} className="flex items-center justify-between gap-3 px-4 py-3 active:bg-canvas">
                    <span className="min-w-0"><span className="block truncate font-medium">{doc.buyer.name || "No customer"}</span><span className="block truncate text-xs text-ink-faint">{doc.number ?? "Draft"}, {formatDate(doc.date)}</span></span>
                    <span className="shrink-0 text-right"><span className="mb-1 block text-sm font-medium tabular-nums">{formatMoney(doc.totals.total)}</span><StatusBadge status={status} /></span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-2 text-sm text-ink-soft">
            <span className="tabular-nums">Page {current + 1} of {pages}</span>
            <Button size="sm" variant="ghost" aria-label="Previous page" disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft className="h-4 w-4" aria-hidden /></Button>
            <Button size="sm" variant="ghost" aria-label="Next page" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}><ChevronRight className="h-4 w-4" aria-hidden /></Button>
          </div>
        )}
      </Card>
    </>
  );
}
