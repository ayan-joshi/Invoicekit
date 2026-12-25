import { toCsv } from "./csv";
import { toDecimal } from "./money";
import { OUTSIDE_INDIA, stateName } from "./states";
import type { InvoiceDoc, Paise } from "./types";

/** Tax split by rate. */
export interface RateRow { rateBp: number; taxable: Paise; cgst: Paise; sgst: Paise; igst: Paise }

export interface DocRow extends RateRow { doc: InvoiceDoc }
export interface StateRow extends RateRow { place: string }
export interface HsnRow extends RateRow { segment: "B2B" | "B2C"; hsn: string; quantity: number; total: Paise }
export interface SeriesRow { type: "Invoice" | "Credit note"; from: string; to: string; total: number; cancelled: number }

export interface Gstr1 {
  b2b: DocRow[];
  /** Large inter-state invoices to unregistered buyers. */
  b2cl: DocRow[];
  /** Other sales to unregistered buyers by state, net of credit notes. */
  b2cs: StateRow[];
  exports: DocRow[];
  /** Credit notes to registered buyers. */
  cdnr: DocRow[];
  /** Credit notes against B2CL and export invoices. */
  cdnur: DocRow[];
  hsn: HsnRow[];
  series: SeriesRow[];
  net: Omit<RateRow, "rateBp">;
}

/** B2C large limit: Rs 2.5 lakh until July 2024, Rs 1 lakh from 1 August 2024 (Notification 12/2024). */
function b2clLimit(date: string): Paise {
  return date >= "2024-08-01" ? 1_00_000_00 : 2_50_000_00;
}

function byRate(doc: InvoiceDoc): RateRow[] {
  const rows = new Map<number, RateRow>();
  for (const l of doc.lines) {
    const r = rows.get(l.rateBp) ?? { rateBp: l.rateBp, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    r.taxable += l.taxable; r.cgst += l.cgst; r.sgst += l.sgst; r.igst += l.igst;
    rows.set(l.rateBp, r);
  }
  return [...rows.values()].sort((a, b) => a.rateBp - b.rateBp);
}

/** `documents` is the whole register: a credit note's section depends on its original invoice. */
export function buildGstr1(documents: InvoiceDoc[], from: string, to: string): Gstr1 {
  const byId = new Map(documents.map((d) => [d.id, d]));
  const numbered = documents
    .filter((d) => d.type !== "quote" && d.number && d.date >= from && d.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || a.number!.localeCompare(b.number!, "en", { numeric: true }));

  const out: Gstr1 = {
    b2b: [], b2cl: [], b2cs: [], exports: [], cdnr: [], cdnur: [], hsn: [], series: [],
    net: { taxable: 0, cgst: 0, sgst: 0, igst: 0 },
  };
  const small = new Map<string, StateRow>();
  const hsn = new Map<string, HsnRow>();
  const isLarge = (d: InvoiceDoc) => d.supplyType === "inter" && d.totals.total > b2clLimit(d.date);

  for (const doc of numbered) {
    if (doc.status === "cancelled") continue;
    const credit = doc.type === "credit_note";
    const sign = credit ? -1 : 1;
    const original = credit && doc.refId ? byId.get(doc.refId) ?? doc : doc;
    const rows = byRate(doc).map((r) => ({ ...r, doc }));

    if (doc.supplyType === "export") (credit ? out.cdnur : out.exports).push(...rows);
    else if (doc.buyer.gstin) (credit ? out.cdnr : out.b2b).push(...rows);
    else if (isLarge(original)) (credit ? out.cdnur : out.b2cl).push(...rows);
    else {
      for (const r of rows) {
        const key = `${doc.placeOfSupply}:${r.rateBp}`;
        const s = small.get(key) ?? { place: doc.placeOfSupply, rateBp: r.rateBp, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
        s.taxable += sign * r.taxable; s.cgst += sign * r.cgst; s.sgst += sign * r.sgst; s.igst += sign * r.igst;
        small.set(key, s);
      }
    }

    const segment = doc.buyer.gstin ? "B2B" : "B2C";
    for (const l of doc.lines) {
      const key = `${segment}:${l.hsn}:${l.rateBp}`;
      const h = hsn.get(key) ?? { segment, hsn: l.hsn, rateBp: l.rateBp, quantity: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
      // Shipping shares the item's HSN but is not a unit sold.
      if (l.sku || l.description !== "Shipping") h.quantity += sign * l.quantity;
      h.taxable += sign * l.taxable; h.cgst += sign * l.cgst; h.sgst += sign * l.sgst; h.igst += sign * l.igst;
      h.total += sign * l.total;
      hsn.set(key, h);
    }
    out.net.taxable += sign * doc.totals.taxable; out.net.cgst += sign * doc.totals.cgst;
    out.net.sgst += sign * doc.totals.sgst; out.net.igst += sign * doc.totals.igst;
  }

  out.b2cs = [...small.values()].sort((a, b) => a.place.localeCompare(b.place) || a.rateBp - b.rateBp);
  out.hsn = [...hsn.values()].sort((a, b) => a.segment.localeCompare(b.segment) || a.hsn.localeCompare(b.hsn) || a.rateBp - b.rateBp);
  out.series = seriesRows(numbered);
  return out;
}

function seriesRows(docs: InvoiceDoc[]): SeriesRow[] {
  const groups = new Map<string, InvoiceDoc[]>();
  for (const d of docs) {
    const key = `${d.type}:${d.number!.replace(/\d+$/, "")}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  return [...groups.values()].map((g) => {
    const sorted = g.map((d) => d.number!).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    return {
      type: g[0].type === "invoice" ? "Invoice" : "Credit note",
      from: sorted[0], to: sorted[sorted.length - 1], total: g.length,
      cancelled: g.filter((d) => d.status === "cancelled").length,
    };
  });
}

const place = (code: string) => (code === OUTSIDE_INDIA ? "96-Other Countries" : `${code}-${stateName(code)}`);
const taxes = (r: Omit<RateRow, "rateBp">) => [r.taxable, r.igst, r.cgst, r.sgst].map(toDecimal);
const TAX_HEAD = ["Taxable Value", "Integrated Tax", "Central Tax", "State/UT Tax"];

export type Gstr1Section = Exclude<keyof Gstr1, "net">;

export function gstr1Csv(report: Gstr1, section: Gstr1Section): string {
  const docHead = ["Number", "Date", "Buyer", "GSTIN", "Place of Supply", "Document Value", "Rate %", ...TAX_HEAD];
  const docRow = (r: DocRow) => [
    r.doc.number!, r.doc.date, r.doc.buyer.name, r.doc.buyer.gstin, place(r.doc.placeOfSupply),
    toDecimal(r.doc.totals.total), r.rateBp / 100, ...taxes(r),
  ];
  switch (section) {
    case "b2b": case "b2cl": case "exports":
      return toCsv([docHead, ...report[section].map(docRow)]);
    case "cdnr": case "cdnur":
      return toCsv([[...docHead, "Original Invoice", "Original Date"],
        ...report[section].map((r) => [...docRow(r), r.doc.refNumber ?? "", r.doc.refDate ?? ""])]);
    case "b2cs":
      return toCsv([["Place of Supply", "Rate %", ...TAX_HEAD], ...report.b2cs.map((r) => [place(r.place), r.rateBp / 100, ...taxes(r)])]);
    case "hsn":
      return toCsv([["Segment", "HSN/SAC", "Rate %", "Quantity", "Total Value", ...TAX_HEAD],
        ...report.hsn.map((r) => [r.segment, r.hsn, r.rateBp / 100, r.quantity, toDecimal(r.total), ...taxes(r)])]);
    case "series":
      return toCsv([["Document", "From", "To", "Total", "Cancelled", "Net Issued"],
        ...report.series.map((r) => [r.type, r.from, r.to, r.total, r.cancelled, r.total - r.cancelled])]);
  }
}
