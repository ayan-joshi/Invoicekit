import { printProblems } from "./limits";
import { addDays, financialYear, isDate, today } from "./dates";
import { gstinProblem } from "./gstin";
import { MAX_PAISE, formatMoney, mulDiv } from "./money";
import { isStateCode, OUTSIDE_INDIA } from "./states";
import { computeLine, computeTotals, lineGross, NO_RATE, rateForDate, supplyTypeFor } from "./tax";
import type {
  DocType, InvoiceDoc, Line, LineInput, Paise, Party, Payment, Seller, Settings, TaxRule,
} from "./types";

export const EMPTY_PARTY: Party = {
  name: "", gstin: "", email: "", phone: "", address1: "", address2: "",
  city: "", pincode: "", stateCode: "", country: "India",
};

export const EMPTY_SELLER: Seller = {
  name: "", gstin: "", address: "", stateCode: "", email: "", phone: "", website: "",
  shippedFrom: "", transportMode: "", upiId: "", bankDetails: "", lutNumber: "",
};

export const DEFAULT_SETTINGS: Settings = {
  seller: EMPTY_SELLER,
  logo: null,
  accentColor: "#0f3460",
  taxRules: [],
  defaultHsn: "",
  prefixes: { invoice: "INV/{FY}/", credit_note: "CN/{FY}/", quote: "QT/{FY}/" },
  paymentTermsDays: 15,
  pricesIncludeTax: true,
  defaultNotes: "",
  defaultTerms: "",
};

export const DOC_LABEL: Record<DocType, string> = {
  invoice: "Invoice", credit_note: "Credit note", quote: "Quote",
};

/** An error whose message is written for the user. */
export class RuleError extends Error {}

// --- numbering -------------------------------------------------------------

export function resolvePrefix(prefix: string, date: string): string {
  return prefix.replaceAll("{FY}", financialYear(date));
}

export function seriesKey(type: DocType, prefix: string, date: string): string {
  return `${type}:${resolvePrefix(prefix, date)}`;
}

export function formatNumber(resolvedPrefix: string, n: number): string {
  return resolvedPrefix + String(n).padStart(3, "0");
}

/** CGST Rule 46(b): at most 16 characters, only letters, digits, "-" and "/". */
export function numberProblem(number: string): string | null {
  if (!/^[A-Za-z0-9/-]+$/.test(number)) return 'Use only letters, digits, "-" and "/" in the prefix.';
  if (number.length > 16) return `"${number}" is longer than the 16 characters GST allows. Shorten the prefix.`;
  return null;
}

// --- validation ------------------------------------------------------------

export function sellerProblems(s: Seller): Partial<Record<keyof Seller, string>> {
  const p: Partial<Record<keyof Seller, string>> = {};
  if (!s.name.trim()) p.name = "Enter your business name.";
  const g = gstinProblem(s.gstin);
  if (g) p.gstin = g;
  if (!s.address.trim()) p.address = "Enter your registered address.";
  if (!isStateCode(s.stateCode)) p.stateCode = "Choose your state.";
  else if (!g && s.gstin.slice(0, 2) !== s.stateCode) p.stateCode = "This does not match the state in your GSTIN.";
  if (s.email && !isEmail(s.email)) p.email = "Check this email address.";
  if (s.upiId && !/^[\w.-]{2,}@[A-Za-z]\w+$/.test(s.upiId)) p.upiId = "A UPI ID looks like name@bank.";
  return p;
}

export function isEmail(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

export function partyProblems(p: Party): Partial<Record<keyof Party, string>> {
  const out: Partial<Record<keyof Party, string>> = {};
  if (!p.name.trim()) out.name = "Enter a name.";
  if (p.gstin) {
    const g = gstinProblem(p.gstin);
    if (g) out.gstin = g;
    else if (p.stateCode && p.gstin.slice(0, 2) !== p.stateCode) out.stateCode = "This does not match the state in the GSTIN.";
  }
  if (!isStateCode(p.stateCode) && p.stateCode !== OUTSIDE_INDIA) out.stateCode ??= "Choose a state.";
  if (p.email && !isEmail(p.email)) out.email = "Check this email address.";
  return out;
}

/** GST registration has required HSN on B2B invoices since 2021; format is 4, 6 or 8 digits. */
export function hsnProblem(hsn: string): string | null {
  return !hsn || /^(\d{4}|\d{6}|\d{8})$/.test(hsn) ? null : "HSN/SAC codes have 4, 6 or 8 digits.";
}

export function lineProblem(l: LineInput): string | null {
  if (!l.description.trim()) return "Describe the item.";
  if (!(l.quantity > 0) || l.quantity > 1_000_000) return "Enter a quantity above 0.";
  if (Math.abs(l.quantity * 1000 - Math.round(l.quantity * 1000)) > 1e-6) return "Use at most 3 decimals in the quantity.";
  if (!Number.isInteger(l.unitPrice) || l.unitPrice < 0) return "Check the price.";
  if (!Number.isInteger(l.discount)) return "Check the discount.";
  if (l.rateBp === NO_RATE) return "Choose a GST rate.";
  const gross = lineGross(l);
  if (gross > MAX_PAISE) return "This amount is too large.";
  if (l.discount < 0 || l.discount > gross) return "The discount is more than the line amount.";
  if (!Number.isInteger(l.rateBp) || l.rateBp < 0 || l.rateBp > 10_000) return "Check the GST rate.";
  return hsnProblem(l.hsn);
}

/** Everything that must be right before a document gets a number. */
export function issueProblems(d: InvoiceDoc): string[] {
  const out: string[] = [];
  if (Object.keys(sellerProblems(d.seller)).length) out.push("Complete your business details in Settings.");
  const buyer = partyProblems(d.buyer);
  for (const m of Object.values(buyer)) out.push(`Customer: ${m}`);
  if (!isDate(d.date)) out.push("Enter a valid date.");
  else if (d.type !== "quote" && d.date > today()) out.push("The date cannot be in the future.");
  if (d.dueDate && d.dueDate < d.date) out.push("The due date is before the document date.");
  if (!isStateCode(d.placeOfSupply) && d.placeOfSupply !== OUTSIDE_INDIA) out.push("Choose the place of supply.");
  if (d.lines.length === 0) out.push("Add at least one item.");
  d.lines.forEach((l, i) => {
    const p = lineProblem(l);
    if (p) out.push(`Item ${i + 1}: ${p}`);
  });
  if (d.type === "invoice" && d.buyer.gstin && d.lines.some((l) => !l.hsn)) out.push("Add an HSN/SAC code to every item. GST requires it for business customers.");
  if (d.totals.total <= 0) out.push("The total must be more than zero.");
  if (d.totals.total > MAX_PAISE) out.push("The total is too large.");
  if (d.type === "credit_note" && !d.refId) out.push("A credit note must refer to an invoice.");
  if (d.type === "credit_note" && d.refDate && d.date < d.refDate) out.push("The date is before the invoice date.");
  out.push(...printProblems(d));
  return out;
}

// --- building --------------------------------------------------------------

export function newId(): string {
  return crypto.randomUUID();
}

export function emptyLine(settings: Settings, date: string): LineInput {
  return {
    id: newId(), description: "", sku: "", hsn: settings.defaultHsn, quantity: 1, unit: "",
    unitPrice: 0, discount: 0, ...rateFromRules(date, settings.taxRules),
  };
}

/** Line fields for a rate that follows the document date. */
export function rateFromRules(date: string, rules: TaxRule[]): Pick<LineInput, "rateBp" | "autoRate" | "nominalRateBp"> {
  return { rateBp: rateForDate(date, rules) ?? NO_RATE, autoRate: true, nominalRateBp: undefined };
}

/** Moves lines to another date: rates taken from the rules are looked up again, chosen ones stay. */
export function redate<T extends LineInput>(lines: T[], date: string, rules: TaxRule[]): T[] {
  return lines.map((l) => (l.autoRate ? { ...l, ...rateFromRules(date, rules) } : l));
}

export type DocInput = Omit<InvoiceDoc, "lines" | "totals" | "supplyType"> & { lines: LineInput[] };

/** The only way documents get tax figures. */
export function buildDocument(input: DocInput, rounding: "none" | "rupee" | Paise = "none"): InvoiceDoc {
  const supplyType = supplyTypeFor(input.seller.stateCode, input.placeOfSupply);
  const ctx = {
    supplyType,
    pricesIncludeTax: input.pricesIncludeTax,
    zeroRated: supplyType === "export" && input.seller.lutNumber !== "",
  };
  const lines = input.lines.map((l) => computeLine(l, ctx));
  return { ...input, supplyType, lines, totals: computeTotals(lines, rounding) };
}

export function newDraft(type: DocType, settings: Settings): InvoiceDoc {
  const date = today();
  const now = new Date().toISOString();
  return buildDocument({
    id: newId(), type, status: "draft", number: null, date,
    dueDate: type === "credit_note" ? null : addDays(date, settings.paymentTermsDays),
    seller: settings.seller, buyer: EMPTY_PARTY, shipTo: null, placeOfSupply: "",
    pricesIncludeTax: settings.pricesIncludeTax, lines: [emptyLine(settings, date)],
    notes: settings.defaultNotes, terms: settings.defaultTerms,
    customerId: null, sourceKey: null, orderRef: null, refId: null, refNumber: null, refDate: null,
    reason: "", createdAt: now, updatedAt: now,
  });
}

/**
 * A fresh draft with the same customer and items. Used for repeat billing and quote -> invoice.
 * Replacing a cancelled invoice keeps its order, so that order is not invoiced again on import.
 */
export function copyAsDraft(source: InvoiceDoc, type: DocType, settings: Settings, fromQuote = false): InvoiceDoc {
  const base = newDraft(type, settings);
  return buildDocument({
    ...base,
    buyer: source.buyer, shipTo: source.shipTo, placeOfSupply: source.placeOfSupply,
    pricesIncludeTax: source.pricesIncludeTax, customerId: source.customerId,
    lines: redate(source.lines, base.date, settings.taxRules).map((l) => ({ ...l, id: newId(), sourceLineId: undefined })),
    notes: source.notes, terms: source.terms,
    ...(source.status === "cancelled" && { sourceKey: source.sourceKey, orderRef: source.orderRef }),
    ...(fromQuote && { refId: source.id, refNumber: source.number, refDate: source.date }),
  }, source.totals.roundOff ? "rupee" : "none");
}

// --- credit notes ----------------------------------------------------------

/** Quantity of each invoice line not yet credited. */
export function creditableQuantities(invoice: InvoiceDoc, creditNotes: InvoiceDoc[]): Map<string, number> {
  const left = new Map(invoice.lines.map((l) => [l.id, Math.round(l.quantity * 1000)]));
  for (const cn of creditNotes) {
    if (cn.refId !== invoice.id || cn.type !== "credit_note" || cn.status !== "issued") continue;
    for (const l of cn.lines) {
      if (l.sourceLineId) left.set(l.sourceLineId, (left.get(l.sourceLineId) ?? 0) - Math.round(l.quantity * 1000));
    }
  }
  return new Map([...left].map(([id, q]) => [id, Math.max(0, q) / 1000]));
}

/** Why `note` credits more than is left on `invoice`, or null. */
export function creditProblem(note: InvoiceDoc, invoice: InvoiceDoc, earlier: InvoiceDoc[]): string | null {
  const left = creditableQuantities(invoice, earlier);
  for (const l of note.lines) {
    const rest = (left.get(l.sourceLineId ?? "") ?? 0) - l.quantity;
    if (rest < -1e-9) return `"${l.description}" has already been credited.`;
    left.set(l.sourceLineId!, rest);
  }
  const { credited } = balanceOf(invoice, earlier, []);
  return credited + note.totals.total > invoice.totals.total ? "This would credit more than the invoice total." : null;
}

/**
 * Credits `quantities` of the invoice's lines. Amounts are taken from the issued invoice, not
 * recomputed, and partial credits always add up to exactly the original line.
 */
export function buildCreditNote(
  invoice: InvoiceDoc, quantities: Map<string, number>, earlier: InvoiceDoc[],
  opts: { date: string; reason: string; settings: Settings },
): InvoiceDoc {
  const prior = earlier.filter((c) => c.type === "credit_note" && c.refId === invoice.id && c.status === "issued");
  const available = creditableQuantities(invoice, prior);
  const lines: Line[] = [];
  let clears = true;

  for (const l of invoice.lines) {
    const qty = quantities.get(l.id) ?? 0;
    const left = available.get(l.id) ?? 0;
    if (!Number.isFinite(qty)) throw new RuleError(`Check the quantity of "${l.description}".`);
    if (qty > left) throw new RuleError(`Only ${left} of "${l.description}" can still be credited.`);
    if (qty < left && l.total > 0) clears = false;
    if (qty <= 0) continue;
    const done = prior.flatMap((c) => c.lines).filter((c) => c.sourceLineId === l.id);
    // Cumulative rounding: credited-so-far plus this part is always the exact share.
    const upTo = Math.round((l.quantity - left + qty) * 1000);
    const part = (pick: (x: Line) => Paise): Paise =>
      Math.max(0, mulDiv(pick(l), upTo, Math.round(l.quantity * 1000)) - done.reduce((a, c) => a + pick(c), 0));
    const taxable = part((x) => x.taxable);
    const cgst = part((x) => x.cgst);
    const sgst = part((x) => x.sgst);
    const igst = part((x) => x.igst);
    lines.push({
      ...l, id: newId(), sourceLineId: l.id, quantity: qty, discount: part((x) => x.discount),
      taxable, cgst, sgst, igst, total: taxable + cgst + sgst + igst,
    });
  }

  // The invoice's round-off is returned with the credit that clears it.
  const exact = computeTotals(lines, "none").total;
  const roundOff = clears && lines.length ? invoice.totals.roundOff : 0;
  const now = new Date().toISOString();
  return {
    ...invoice,
    id: newId(), type: "credit_note", status: "draft", number: null,
    date: opts.date, dueDate: null, seller: opts.settings.seller, lines,
    totals: computeTotals(lines, exact + roundOff),
    notes: "", terms: "", sourceKey: null, reason: opts.reason,
    refId: invoice.id, refNumber: invoice.number, refDate: invoice.date,
    createdAt: now, updatedAt: now,
  };
}

// --- balances --------------------------------------------------------------

export interface Balance {
  credited: Paise;
  /** Payments less refunds. */
  paid: Paise;
  /** Positive: customer owes. Negative: a refund is due. */
  due: Paise;
}

export function balanceOf(doc: InvoiceDoc, documents: InvoiceDoc[], payments: Payment[]): Balance {
  const credited = documents
    .filter((d) => d.type === "credit_note" && d.refId === doc.id && d.status === "issued")
    .reduce((a, d) => a + d.totals.total, 0);
  const paid = payments
    .filter((p) => p.documentId === doc.id)
    .reduce((a, p) => a + (p.kind === "refund" ? -p.amount : p.amount), 0);
  return { credited, paid, due: doc.totals.total - credited - paid };
}

/** Same as balanceOf for every invoice, in one pass. */
export function balancesByInvoice(documents: InvoiceDoc[], payments: Payment[]): Map<string, Balance> {
  const map = new Map<string, Balance>();
  for (const d of documents) {
    if (d.type === "invoice") map.set(d.id, { credited: 0, paid: 0, due: d.totals.total });
  }
  for (const d of documents) {
    const b = d.type === "credit_note" && d.status === "issued" && d.refId ? map.get(d.refId) : undefined;
    if (b) { b.credited += d.totals.total; b.due -= d.totals.total; }
  }
  for (const p of payments) {
    const b = map.get(p.documentId);
    const amount = p.kind === "refund" ? -p.amount : p.amount;
    if (b) { b.paid += amount; b.due -= amount; }
  }
  return map;
}

export function paymentProblem(p: Payment, balance: Balance): string | null {
  if (!Number.isInteger(p.amount) || p.amount <= 0) return "Enter an amount above zero.";
  if (!isDate(p.date)) return "Enter a valid date.";
  if (p.date > today()) return "The date cannot be in the future.";
  if (p.kind === "payment" && p.amount > balance.due) return `This is more than the ${formatMoney(Math.max(0, balance.due))} due.`;
  if (p.kind === "refund" && p.amount > balance.paid) return `Only ${formatMoney(Math.max(0, balance.paid))} has been received.`;
  return null;
}

export type DisplayStatus =
  | "draft" | "unpaid" | "partial" | "overdue" | "paid" | "credited" | "refund_due"
  | "cancelled" | "issued" | "accepted" | "declined" | "expired";

export function displayStatus(doc: InvoiceDoc, balance: Balance | undefined, on = today()): DisplayStatus {
  if (doc.status === "draft" || doc.status === "cancelled") return doc.status;
  if (doc.type === "quote") return doc.status === "issued" && doc.dueDate && doc.dueDate < on ? "expired" : doc.status;
  if (doc.type === "credit_note" || !balance) return "issued";
  if (balance.due < 0) return "refund_due";
  if (balance.due === 0) return balance.credited >= doc.totals.total ? "credited" : "paid";
  if (doc.dueDate && doc.dueDate < on) return "overdue";
  return balance.paid > 0 || balance.credited > 0 ? "partial" : "unpaid";
}
