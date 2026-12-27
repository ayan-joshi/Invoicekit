"use client";

import { clsx } from "clsx";
import { Archive, CheckCircle2, FileText, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useDownload } from "@/components/documents/useDownload";
import { Button, LinkButton } from "@/components/ui/Button";
import { Input, Select, StateSelect } from "@/components/ui/fields";
import { Card, Notice, PageHeader, Pills } from "@/components/ui/misc";
import { errorMessage } from "@/components/ui/toast";
import { nextNumber, useWorkspace } from "@/components/workspace";
import { sampleOrders } from "@/lib/demo";
import { formatDate, today } from "@/lib/domain/dates";
import { RuleError, sellerProblems } from "@/lib/domain/documents";
import { formatMoney } from "@/lib/domain/money";
import { CsvFormatError, parseShopifyCsv, planImport } from "@/lib/domain/shopify";
import type { ImportRow, ShopifyOrder } from "@/lib/domain/shopify";
import { stateName } from "@/lib/domain/states";
import type { InvoiceDoc } from "@/lib/domain/types";

const BATCH = 200;
const SHOWN = 100;
type View = ImportRow["state"];

export function ImportView() {
  const { data, issue, store } = useWorkspace();
  const { download, progress, busy } = useDownload();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; orders: ShopifyOrder[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dateMode, setDateMode] = useState<"order" | "fixed">("order");
  const [fixedDate, setFixedDate] = useState(today);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  /** Orders whose tick differs from the suggestion. */
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const [view, setView] = useState<View>("ready");
  const [saved, setSaved] = useState(0);
  const [running, setRunning] = useState(false);
  const [issued, setIssued] = useState<InvoiceDoc[]>([]);
  const [finished, setFinished] = useState(false);

  const rows = useMemo(() => {
    if (!file || finished) return [];
    const invoiced = new Map(data.documents.filter((d) => d.sourceKey && d.status !== "cancelled").map((d) => [d.sourceKey!, d.number ?? "a draft"]));
    const cancelled = new Map(data.documents.filter((d) => d.sourceKey && d.status === "cancelled").map((d) => [d.sourceKey!, d.number!]));
    return planImport(file.orders, { settings: data.settings, products: data.products, invoiced, cancelled, invoiceDate: dateMode === "order" ? "order" : fixedDate, stateOverrides: overrides });
  }, [file, finished, data.documents, data.settings, data.products, dateMode, fixedDate, overrides]);

  const ticked = (r: ImportRow) => r.preselected !== flipped.has(r.order.key);
  const count = (v: View) => rows.filter((r) => r.state === v).length;
  const chosen = rows.filter((r) => r.state === "ready" && ticked(r));
  const visible = rows.filter((r) => r.state === view);
  const ready = Object.keys(sellerProblems(data.settings.seller)).length === 0 && data.settings.taxRules.length > 0;

  async function read(f: File) {
    setError(null);
    try {
      if (f.size > 30_000_000) throw new CsvFormatError("This file is over 30 MB. Export a shorter date range.");
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer()); }
      catch { throw new CsvFormatError("This file is not UTF-8 text. Use the CSV as downloaded from Shopify, without re-saving it in Excel."); }
      const orders = parseShopifyCsv(text);
      setFile({ name: f.name, orders });
      setOverrides({}); setFlipped(new Set()); setIssued([]); setFinished(false); setView("ready");
    } catch (e) {
      setError(e instanceof CsvFormatError ? e.message : errorMessage(e));
    }
  }

  async function run() {
    setRunning(true); setError(null); setSaved(0);
    const items = chosen.map((r) => ({ doc: r.doc!, payment: r.payment ?? undefined }));
    const done: InvoiceDoc[] = [];
    try {
      // Each batch is all-or-nothing. If one fails, earlier ones stay and are skipped on retry.
      for (let i = 0; i < items.length; i += BATCH) {
        done.push(...(await issue(items.slice(i, i + BATCH))));
        setSaved(done.length);
      }
      setFinished(true);
    } catch (e) {
      setError(`${done.length ? `${done.length} invoices were created before a problem. ` : "No invoices were created. "}${e instanceof RuleError ? e.message : errorMessage(e)}`);
    } finally {
      setIssued((old) => [...old, ...done]);
      setRunning(false);
    }
  }

  if (finished) {
    return (
      <>
        <PageHeader title="Shopify import" />
        <Card>
          <div className="flex flex-col items-center py-6 text-center">
            <CheckCircle2 className="mb-3 h-10 w-10 text-emerald-700" aria-hidden />
            <h2 className="text-lg font-semibold">{issued.length} {issued.length === 1 ? "invoice" : "invoices"} created</h2>
            <p className="mt-1 text-sm text-ink-soft">{issued[0].number}{issued.length > 1 && ` to ${issued.at(-1)!.number}`}, {formatMoney(issued.reduce((a, d) => a + d.totals.total, 0))} in total. They are saved in Invoices.</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Button disabled={busy} onClick={() => download(issued, "zip")}><Archive className="h-4 w-4" aria-hidden /> Download ZIP</Button>
              <Button variant="secondary" disabled={busy} onClick={() => download(issued, "single")}><FileText className="h-4 w-4" aria-hidden /> One PDF</Button>
              <LinkButton variant="secondary" href="/invoices">View invoices</LinkButton>
              <Button variant="ghost" onClick={() => { setFile(null); setFinished(false); setIssued([]); }}>Import another file</Button>
            </div>
            {progress && <Progress label="Creating PDFs" done={progress.done} total={progress.total} />}
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Shopify import" description="Turn an order export into numbered GST invoices. The file is read in your browser; only invoices you choose to create are saved." />
      <div className="space-y-5">
        {!ready && <Notice tone="warning" action={<LinkButton size="sm" variant="secondary" href="/settings">Open settings</LinkButton>}>Add your business details and a GST rate first. They decide the tax on every order.</Notice>}
        {error && <Notice tone="error">{error}</Notice>}

        <div onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f && !running) void read(f); }}
          className={clsx("flex flex-col items-center gap-3 rounded-xl border-2 border-dashed bg-white px-6 text-center transition", file ? "py-5 sm:flex-row sm:text-left" : "py-12", dragging ? "border-brand bg-brand-soft" : "border-line")}>
          <Upload className="h-6 w-6 shrink-0 text-ink-faint" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{file ? file.name : "Drop your order export here"}</p>
            <p className="text-sm text-ink-soft">{file ? `${file.orders.length} orders` : "In Shopify: Orders, Export, then “CSV for Excel, Numbers or other spreadsheet programs”."}</p>
          </div>
          <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" tabIndex={-1} aria-label="Order export file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); }} />
          {store.demo && !file && <Button disabled={running} onClick={() => read(new File([sampleOrders()], "sample-orders.csv"))}>Use sample orders</Button>}
          <Button variant={file || store.demo ? "secondary" : "primary"} disabled={running} onClick={() => input.current?.click()}>{file ? "Choose another" : "Choose file"}</Button>
        </div>

        {file && (
          <>
            <Card>
              <div className="grid items-start gap-4 sm:grid-cols-3">
                <Select label="Date invoices on" value={dateMode} onChange={(e) => setDateMode(e.target.value as "order" | "fixed")}>
                  <option value="order">The order date</option><option value="fixed">One date for all</option>
                </Select>
                {dateMode === "fixed" && <Input label="Invoice date" type="date" max={today()} value={fixedDate} onChange={(e) => setFixedDate(e.target.value || today())} />}
                <p className="text-sm text-ink-soft sm:pt-7">Numbers start at <span className="font-medium text-ink">{nextNumber(data, "invoice", chosen[0]?.doc?.date ?? today())}</span>, oldest order first.</p>
              </div>
            </Card>
            <Card flush>
              <div className="border-b border-line px-4 py-2">
                <Pills label="Orders" value={view} onChange={setView} options={[{ value: "ready", label: "Ready", count: count("ready") }, { value: "blocked", label: "Needs a fix", count: count("blocked") }, { value: "skipped", label: "Skipped", count: count("skipped") }]} />
              </div>
              {visible.length === 0 ? <p className="px-5 py-10 text-center text-sm text-ink-soft">{view === "ready" ? "No orders are ready. Check the other tabs for the reasons." : "None."}</p> : (
                <ul className="divide-y divide-line">
                  {visible.slice(0, SHOWN).map((r) => (
                    <li key={r.order.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
                      {r.state === "ready" && <input type="checkbox" className="h-4 w-4 accent-brand" aria-label={`Include ${r.order.name}`} checked={ticked(r)}
                        onChange={() => { const n = new Set(flipped); if (!n.delete(r.order.key)) n.add(r.order.key); setFlipped(n); }} />}
                      <div className="min-w-0 flex-1">
                        <p className="truncate"><span className="font-medium">{r.order.name}</span> {r.order.billing.name || r.order.delivery.name}</p>
                        <p className="text-xs text-ink-faint">{r.order.date ? formatDate(r.order.date) : "No date"}{r.doc && `, ${stateName(r.doc.placeOfSupply)}, ${r.doc.supplyType === "intra" ? "CGST + SGST" : "IGST"}`}{r.doc && (!r.payment ? ", unpaid" : r.payment.amount < r.doc.totals.total ? `, ${formatMoney(r.payment.amount)} paid` : ", paid")}</p>
                        {r.reason && <p className={clsx("mt-0.5", r.state === "blocked" ? "text-red-700" : "text-ink-soft")}>{r.reason}</p>}
                        {r.warnings.map((w) => <p key={w} className="mt-0.5 text-amber-800">{w}</p>)}
                      </div>
                      {r.needsState && <StateSelect label={`State for ${r.order.name}`} hideLabel abroad className="w-full sm:w-56" value="" onChange={(code) => setOverrides({ ...overrides, [r.order.key]: code })} />}
                      <span className="text-right tabular-nums">{r.order.total !== null && formatMoney(r.order.total)}{r.doc && <span className="block text-xs text-ink-faint">GST {formatMoney(r.doc.totals.tax)}</span>}</span>
                    </li>
                  ))}
                </ul>
              )}
              {visible.length > SHOWN && <p className="border-t border-line px-4 py-3 text-sm text-ink-soft">Showing the first {SHOWN} of {visible.length}. The rest are included as suggested.</p>}
            </Card>
            <div className="sticky bottom-16 z-10 flex flex-col gap-3 rounded-xl border border-line bg-white p-4 shadow-lg sm:flex-row sm:items-center lg:bottom-4">
              <p className="flex-1 text-sm"><span className="font-semibold">{chosen.length} invoices, {formatMoney(chosen.reduce((a, r) => a + r.doc!.totals.total, 0))}</span><span className="block text-ink-soft">Numbers are permanent once created.</span></p>
              {running && <Progress label="Saving" done={saved} total={chosen.length + saved} />}
              <Button loading={running} disabled={!ready || chosen.length === 0} onClick={run}>Create {chosen.length} {chosen.length === 1 ? "invoice" : "invoices"}</Button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function Progress({ label, done, total }: { label: string; done: number; total: number }) {
  return (
    <div className="mt-4 w-full max-w-xs text-sm text-ink-soft sm:mt-0">
      <label>{label}: {done} of {total}<progress className="mt-1 block h-2 w-full accent-brand" value={done} max={total} /></label>
    </div>
  );
}
