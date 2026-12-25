"use client";

import { FileDown } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/fields";
import { Card, Notice, PageHeader, Pills } from "@/components/ui/misc";
import { useWorkspace } from "@/components/workspace";
import { saveText } from "@/lib/api";
import { parseCsv } from "@/lib/domain/csv";
import { addDays, financialYear, monthLabel, today } from "@/lib/domain/dates";
import { buildGstr1, gstr1Csv } from "@/lib/domain/gstr1";
import type { Gstr1Section } from "@/lib/domain/gstr1";
import { formatMoney } from "@/lib/domain/money";

const SECTIONS: [Gstr1Section, string, string][] = [
  ["b2b", "B2B", "Invoices to GST-registered customers."],
  ["b2cs", "B2C small", "All other sales to consumers, by state and rate, less credit notes."],
  ["b2cl", "B2C large", "Inter-state consumer invoices above ₹1 lakh (₹2.5 lakh before August 2024)."],
  ["exports", "Exports", "Supplies outside India."],
  ["cdnr", "Credit notes, registered", "Credit notes to GST-registered customers."],
  ["cdnur", "Credit notes, others", "Credit notes against B2C large and export invoices."],
  ["hsn", "HSN summary", "Net quantity and tax by HSN code."],
  ["series", "Documents issued", "Number ranges used, with cancellations."],
];

/** Months and quarters from the first document to now, newest first. */
function periods(first: string, on: string) {
  const out: { id: string; label: string; from: string; to: string }[] = [];
  let [y, m] = on.split("-").map(Number);
  while (`${y}-${String(m).padStart(2, "0")}` >= first.slice(0, 7)) {
    const from = `${y}-${String(m).padStart(2, "0")}-01`;
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
    out.push({ id: from.slice(0, 7), label: monthLabel(from), from, to: addDays(next, -1) });
    if ((m - 1) % 3 === 0) {
      const end = m + 3 > 12 ? `${y + 1}-01-01` : `${y}-${String(m + 3).padStart(2, "0")}-01`;
      const q = m === 1 ? 4 : (m - 1) / 3;
      out.push({ id: `q${from}`, label: `Quarter ${q}, ${financialYear(from)}`, from, to: addDays(end, -1) });
    }
    if (--m === 0) { m = 12; y--; }
  }
  return out;
}

export function ReportsView() {
  const { data } = useWorkspace();
  const options = useMemo(() => periods(data.documents.reduce((a, d) => (d.date && d.date < a ? d.date : a), today()), today()), [data.documents]);
  const [id, setId] = useState(options[0].id);
  const [section, setSection] = useState<Gstr1Section>("b2cs");
  const period = options.find((o) => o.id === id) ?? options[0];
  const report = useMemo(() => buildGstr1(data.documents, period.from, period.to), [data.documents, period]);
  const table = useMemo(() => parseCsv(gstr1Csv(report, section)), [report, section]);
  const drafts = data.documents.filter((d) => d.status === "draft" && d.type !== "quote" && d.date >= period.from && d.date <= period.to).length;
  const noHsn = report.hsn.some((h) => !h.hsn);
  const [, title, about] = SECTIONS.find(([k]) => k === section)!;
  const save = (s: Gstr1Section) => saveText(`gstr1-${s}-${period.from}-to-${period.to}.csv`, gstr1Csv(report, s));

  return (
    <>
      <PageHeader title="GST reports" description="Your outward supplies arranged by GSTR-1 table, ready to hand to your accountant or check against the portal."
        actions={<Select label="Period" hideLabel value={period.id} onChange={(e) => setId(e.target.value)}>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</Select>} />
      <div className="space-y-5">
        {drafts > 0 && <Notice tone="warning">{drafts} {drafts === 1 ? "draft is" : "drafts are"} dated in this period and not included.</Notice>}
        {noHsn && <Notice tone="warning">Some items have no HSN code. GSTR-1 asks for one; add them in Products or set a default in Settings for future invoices.</Notice>}
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line shadow-card lg:grid-cols-4">
          {([["Net taxable value", report.net.taxable], ["IGST", report.net.igst], ["CGST", report.net.cgst], ["SGST/UTGST", report.net.sgst]] as const).map(([k, v]) => (
            <div key={k} className="bg-white p-4 sm:p-5"><dt className="text-sm text-ink-soft">{k}</dt><dd className="mt-1 text-lg font-semibold tabular-nums sm:text-xl">{formatMoney(v)}</dd></div>
          ))}
        </dl>
        <Pills label="Section" value={section} onChange={setSection} options={SECTIONS.map(([value, label]) => ({ value, label, count: report[value].length }))} />
        <Card title={title} description={about} flush actions={<Button size="sm" variant="secondary" disabled={!report[section].length} onClick={() => save(section)}><FileDown className="h-4 w-4" aria-hidden /> CSV</Button>}>
          {table.length < 2 ? <p className="px-5 pb-8 pt-3 text-sm text-ink-soft">Nothing in this section for {period.label}.</p> : (
            <div className="overflow-x-auto border-t border-line">
              <table className="w-full">
                <thead className="border-b border-line"><tr>{table[0].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-line">
                  {table.slice(1, 201).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={`td whitespace-nowrap ${/^-?\d+\.\d\d$/.test(c) ? "num" : ""}`}>{c}</td>)}</tr>)}
                </tbody>
              </table>
              {table.length > 201 && <p className="border-t border-line px-4 py-3 text-sm text-ink-soft">Showing 200 of {table.length - 1} rows. The CSV has all of them.</p>}
            </div>
          )}
        </Card>
        <p className="text-xs text-ink-faint">A working summary of documents created in InvoiceKit, not a filed return. Sales made elsewhere are not included.</p>
      </div>
    </>
  );
}
