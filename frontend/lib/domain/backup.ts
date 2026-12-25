import { balanceOf, creditProblem, DEFAULT_SETTINGS, numberProblem, RuleError } from "./documents";
import type { DocStatus, DocType, InvoiceDoc, Line, Workspace } from "./types";

const FORMAT = "invoicekit-backup";

export function toBackup(w: Workspace): string {
  return JSON.stringify({ format: FORMAT, version: 1, exportedAt: new Date().toISOString(), workspace: w });
}

/** Checks a backup before it replaces anything: shape, arithmetic, and references. */
export function parseBackup(text: string): Workspace {
  const bad = (why: string) => new RuleError(`This backup cannot be restored: ${why}.`);
  let file: { format?: string; version?: number; workspace?: Workspace };
  try { file = JSON.parse(text); } catch { throw bad("it is not a valid file"); }
  if (file?.format !== FORMAT || file.version !== 1 || !file.workspace) throw bad("it was not made by InvoiceKit");
  const w = file.workspace;
  for (const k of ["documents", "payments", "customers", "products"] as const) {
    if (!Array.isArray(w[k]) || w[k].some((x) => typeof x?.id !== "string")) throw bad(`its ${k} are damaged`);
  }
  if (typeof w.settings?.seller?.name !== "string" || typeof w.counters !== "object" || !w.counters) throw bad("its settings are damaged");
  if (!Object.values(w.counters).every((n) => Number.isInteger(n) && n > 0)) throw bad("its numbering is damaged");
  const numbers = new Set<string>();
  const ids = new Set<string>();
  for (const d of w.documents) {
    if (!sound(d)) throw bad(`${d.number ?? "a draft"} has amounts that do not add up`);
    const key = `${d.type}:${d.number}`;
    if (ids.has(d.id) || (d.number && numbers.has(key))) throw bad(`${d.number ?? "a draft"} appears twice`);
    ids.add(d.id); numbers.add(key);
  }
  if (w.payments.some((p) => !ids.has(p.documentId) || !Number.isInteger(p.amount) || p.amount <= 0)) throw bad("a payment is damaged");
  for (const d of w.documents) {
    const name = d.number ?? "a draft";
    if (d.type === "credit_note" && d.status !== "draft" && !w.documents.some((i) => i.id === d.refId && i.type === "invoice" && i.number)) throw bad(`the invoice for ${name} is missing`);
    const mine = w.payments.filter((p) => p.documentId === d.id);
    if (mine.length && (d.type !== "invoice" || d.status === "draft")) throw bad(`${name} cannot have payments`);
    if (d.type !== "invoice" || d.status === "draft") continue;
    const { credited, paid } = balanceOf(d, w.documents, mine);
    const notes = w.documents.filter((n) => n.refId === d.id && n.type === "credit_note" && n.status === "issued");
    if (notes.some((n, i) => creditProblem(n, d, notes.slice(0, i))) || paid < 0 || (d.status === "cancelled" && (credited || paid))) throw bad(`the payments or credit notes of ${name} do not add up`);
  }
  return { ...w, settings: { ...DEFAULT_SETTINGS, ...w.settings } };
}

/** Same content whatever the key order, which databases do not keep. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/** Whether erasing `copy` loses nothing: `kept` holds every record in it, unchanged. */
export function isContainedIn(copy: Workspace, kept: Workspace): boolean {
  return canonical(copy.settings) === canonical(kept.settings) &&
    Object.entries(copy.counters).every(([series, next]) => next <= (kept.counters[series] ?? 0)) &&
    (["documents", "payments", "customers", "products"] as const).every((k) => {
      const records = new Map(kept[k].map((x) => [x.id, canonical(x)]));
      return copy[k].every((x) => records.get(x.id) === canonical(x));
    });
}

const STATUSES: Record<DocType, DocStatus[]> = {
  invoice: ["draft", "issued", "cancelled"],
  credit_note: ["draft", "issued", "cancelled"],
  quote: ["draft", "issued", "accepted", "declined", "cancelled"],
};

function sound(d: InvoiceDoc): boolean {
  if (!STATUSES[d.type]?.includes(d.status) || (d.number !== null && numberProblem(d.number))) return false;
  if (!Array.isArray(d.lines) || (d.status !== "draft" && !d.lines.length) || !d.totals || !d.buyer || !d.seller || (d.status === "draft") !== (d.number === null)) return false;
  const sum = (pick: (l: Line) => number) => d.lines.reduce((a, l) => a + pick(l), 0);
  const t = d.totals;
  return Object.values(t).every(Number.isInteger) &&
    d.lines.every((l) => l.total === l.taxable + l.cgst + l.sgst + l.igst) &&
    sum((l) => l.taxable) === t.taxable && sum((l) => l.cgst) === t.cgst && sum((l) => l.sgst) === t.sgst && sum((l) => l.igst) === t.igst &&
    t.tax === t.cgst + t.sgst + t.igst && t.total === t.taxable + t.tax + t.roundOff;
}
