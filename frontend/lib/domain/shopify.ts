import { parseCsvRecords } from "./csv";
import { parseOrderDate, today } from "./dates";
import { buildDocument, EMPTY_PARTY, hsnProblem, newId } from "./documents";
import { allocate, formatMoney, mulDiv, parseMoney } from "./money";
import { findState, OUTSIDE_INDIA } from "./states";
import { computeTotals, lineGross, NO_RATE, rateForDate } from "./tax";
import type { InvoiceDoc, LineInput, Paise, Party, Payment, Product, Settings } from "./types";

/** One order as Shopify exported it. Amounts are null when the cell is not a number. */
export interface ShopifyOrder {
  key: string;
  name: string;
  date: string | null;
  financialStatus: string;
  cancelled: boolean;
  currency: string;
  subtotal: Paise | null;
  shipping: Paise;
  taxes: Paise;
  total: Paise | null;
  refunded: Paise;
  /** Null when the export has no such column. */
  outstanding: Paise | null;
  paymentMethod: string;
  billing: Party;
  delivery: Party;
  lines: { name: string; sku: string; quantity: number; price: Paise | null; discount: Paise }[];
}

export class CsvFormatError extends Error {}

const REQUIRED = ["Name", "Subtotal", "Total", "Created at", "Lineitem name", "Lineitem price", "Lineitem quantity"];

export function parseShopifyCsv(text: string): ShopifyOrder[] {
  const { headers, records } = parseCsvRecords(text);
  const missing = REQUIRED.filter((h) => !headers.includes(h));
  if (missing.length) {
    throw new CsvFormatError(`This is not a Shopify order export. Missing columns: ${missing.join(", ")}.`);
  }
  const orders = new Map<string, ShopifyOrder>();
  for (const r of records) {
    if (!r.Name) continue;
    let order = orders.get(r.Name);
    if (!order) {
      if (r.Id && !/^\d+$/.test(r.Id)) {
        throw new CsvFormatError("The order IDs in this file were altered, usually by saving it in Excel. Use the CSV as downloaded from Shopify.");
      }
      order = {
        key: `shopify:${r.Id || r.Name}`,
        name: r.Name,
        date: parseOrderDate(r["Created at"]),
        financialStatus: (r["Financial Status"] ?? "").toLowerCase(),
        cancelled: !!r["Cancelled at"],
        currency: r.Currency || "INR",
        subtotal: parseMoney(r.Subtotal),
        shipping: parseMoney(r.Shipping ?? "") ?? 0,
        taxes: parseMoney(r.Taxes ?? "") ?? 0,
        total: parseMoney(r.Total),
        refunded: parseMoney(r["Refunded Amount"] ?? "") ?? 0,
        outstanding: parseMoney(r["Outstanding Balance"] ?? ""),
        paymentMethod: r["Payment Method"] ?? "",
        billing: party(r, "Billing"),
        delivery: party(r, "Shipping"),
        lines: [],
      };
      orders.set(r.Name, order);
    }
    // Further rows of the same order carry only line items.
    if (r["Lineitem name"]) {
      order.lines.push({
        name: r["Lineitem name"],
        sku: r["Lineitem sku"] ?? "",
        quantity: Number(r["Lineitem quantity"]) || 0,
        price: parseMoney(r["Lineitem price"]),
        discount: parseMoney(r["Lineitem discount"] ?? "") ?? 0,
      });
    }
  }
  if (orders.size === 0) throw new CsvFormatError("There are no orders in this file.");
  const list = [...orders.values()];
  if (new Set(list.map((o) => o.key)).size !== list.length) {
    throw new CsvFormatError("Different orders in this file share the same ID. Use the CSV as downloaded from Shopify.");
  }
  return list;
}

function party(r: Record<string, string>, kind: "Billing" | "Shipping"): Party {
  const get = (f: string) => (r[`${kind} ${f}`] ?? "").replace(/^'/, "");
  const country = get("Country");
  const abroad = country !== "" && !["in", "india"].includes(country.toLowerCase());
  const province = findState(get("Province Name")) ?? findState(get("Province")) ?? "";
  const company = get("Company");
  const person = get("Name") || `${get("First Name")} ${get("Last Name")}`.trim();
  return {
    ...EMPTY_PARTY,
    name: company && person && company !== person ? `${person}, ${company}` : person || company,
    email: r.Email ?? "",
    phone: get("Phone") || (r.Phone ?? "").replace(/^'/, ""),
    address1: get("Address1") || get("Street"),
    address2: get("Address2"),
    city: get("City"),
    pincode: get("Zip"),
    stateCode: abroad ? OUTSIDE_INDIA : province,
    country: abroad ? country : "India",
  };
}

export interface ImportOptions {
  settings: Settings;
  products: Product[];
  /** Live invoices already created for an order key -> their number. */
  invoiced: Map<string, string>;
  /** Orders whose only invoices were cancelled -> the cancelled number. */
  cancelled: Map<string, string>;
  /** "order" dates each invoice on its order date; otherwise a fixed YYYY-MM-DD. */
  invoiceDate: "order" | string;
  /** State chosen by the user for orders whose address had none. */
  stateOverrides: Record<string, string>;
}

export interface ImportRow {
  order: ShopifyOrder;
  /** ready = can be issued; skipped = left out on purpose; blocked = needs a fix. */
  state: "ready" | "skipped" | "blocked";
  /** Why it is skipped or blocked. */
  reason: string | null;
  /** The user can fix this row by choosing a state. */
  needsState: boolean;
  /** False when invoicing again needs a deliberate choice. */
  preselected: boolean;
  warnings: string[];
  doc: InvoiceDoc | null;
  payment: Payment | null;
}

export function planImport(orders: ShopifyOrder[], opts: ImportOptions): ImportRow[] {
  const bySku = new Map(opts.products.filter((p) => p.sku).map((p) => [p.sku.toLowerCase(), p]));
  return orders
    .map((o) => planOrder(o, opts, bySku))
    // Shopify lists newest first; invoice numbers should follow dates.
    .sort((a, b) => (a.order.date ?? "").localeCompare(b.order.date ?? "") ||
      a.order.name.localeCompare(b.order.name, "en", { numeric: true }));
}

function planOrder(order: ShopifyOrder, opts: ImportOptions, bySku: Map<string, Product>): ImportRow {
  const row: ImportRow = { order, state: "ready", reason: null, needsState: false, preselected: true, warnings: [], doc: null, payment: null };
  const stop = (state: "skipped" | "blocked", reason: string): ImportRow => ({ ...row, state, reason });

  const existing = opts.invoiced.get(order.key);
  if (existing !== undefined) return stop("skipped", `Already invoiced as ${existing}`);
  if (order.cancelled) return stop("skipped", "Cancelled in Shopify");
  if (order.financialStatus === "voided") return stop("skipped", "Payment voided");
  if (order.currency !== "INR") return stop("blocked", `Order is in ${order.currency}. Only INR orders can be invoiced.`);
  if (!order.date) return stop("blocked", "The order date is missing or unreadable.");
  if (order.lines.length === 0) return stop("blocked", "The order has no items.");
  if (order.subtotal === null || order.total === null) return stop("blocked", "The order amounts are missing.");
  if (order.total === 0) return stop("skipped", "Nothing was charged");
  if (order.lines.some((l) => l.price === null || !(l.quantity > 0))) return stop("blocked", "An item has no price or quantity.");

  const date = opts.invoiceDate === "order" ? order.date : opts.invoiceDate;
  if (date > today()) return stop("blocked", "The invoice date is in the future.");
  if (date < order.date) return stop("blocked", "The order is later than the chosen invoice date.");
  const ruleRate = rateForDate(order.date, opts.settings.taxRules);

  // Delivery state decides the place of supply for goods. Billing stands in only when the order
  // has no delivery address, never for an address whose state could not be read.
  const delivered = [order.delivery.name, order.delivery.address1, order.delivery.city, order.delivery.pincode].some(Boolean);
  const override = opts.stateOverrides[order.key];
  const place = override || (delivered ? order.delivery.stateCode : order.billing.stateCode);
  if (!place) return { ...stop("blocked", "The delivery address has no recognisable state."), needsState: true };

  const lines: LineInput[] = order.lines.map((l) => {
    const product = l.sku ? bySku.get(l.sku.toLowerCase()) : undefined;
    return {
      id: newId(), description: l.name, sku: l.sku, hsn: product?.hsn || opts.settings.defaultHsn,
      quantity: l.quantity, unit: product?.unit ?? "", unitPrice: l.price!, discount: 0,
      rateBp: product?.rateBp ?? ruleRate ?? NO_RATE, autoRate: product?.rateBp == null,
    };
  });
  if (lines.some((l) => l.rateBp === NO_RATE)) return stop("blocked", `No GST rate covers ${order.date}. Add a rule in Settings.`);
  const badHsn = lines.map((l) => hsnProblem(l.hsn)).find(Boolean);
  if (badHsn) return stop("blocked", badHsn);

  // Order-level discounts are spread over the items so they total Shopify's subtotal.
  const gross = lines.map(lineGross);
  const grossTotal = gross.reduce((a, b) => a + b, 0);
  const discountTotal = grossTotal - order.subtotal;
  if (discountTotal < 0) return stop("blocked", "Item prices add up to less than the order subtotal.");
  const own = order.lines.map((l, i) => Math.min(l.discount, gross[i]));
  const ownTotal = own.reduce((a, b) => a + b, 0);
  const useOwn = ownTotal <= discountTotal;
  const base = gross.map((g, i) => g - (useOwn ? own[i] : 0));
  allocate(discountTotal - (useOwn ? ownTotal : 0), base).forEach((d, i) => {
    lines[i].discount = d + (useOwn ? own[i] : 0);
  });

  const charge = readCharges(order.subtotal, order.shipping, order.taxes, order.total);
  if (!charge) {
    return stop("blocked", `The total ${formatMoney(order.total)} does not match subtotal, shipping and tax. It may include a tip or duties.`);
  }
  if (charge.shipping > 0) {
    // Delivery is part of a composite supply: it takes the rate and HSN of the main item.
    const main = lines.reduce((a, b) => (lineGross(b) - b.discount > lineGross(a) - a.discount ? b : a));
    lines.push({
      id: newId(), description: "Shipping", sku: "", hsn: main.hsn, quantity: 1, unit: "",
      unitPrice: charge.shipping, discount: 0, rateBp: main.rateBp, autoRate: main.autoRate,
    });
  }

  const billing = order.billing.name ? order.billing : order.delivery;
  const buyer = { ...billing, name: billing.name || order.billing.email || "Customer", stateCode: billing.stateCode || place };
  const shipTo = order.delivery.name && !sameAddress(order.delivery, billing) ? { ...order.delivery, stateCode: order.delivery.stateCode || place } : null;
  const now = new Date().toISOString();
  const input = {
    id: newId(), type: "invoice" as const, status: "draft" as const, number: null, date, dueDate: null,
    seller: opts.settings.seller, buyer, shipTo, placeOfSupply: place, pricesIncludeTax: charge.inclusive, lines,
    notes: opts.settings.defaultNotes, terms: opts.settings.defaultTerms, customerId: null,
    sourceKey: order.key, orderRef: order.name, refId: null, refNumber: null, refDate: null, reason: "",
    createdAt: now, updatedAt: now,
  };
  let exact = buildDocument(input);
  let gap = order.total - exact.totals.total;
  const freight = charge.shipping > 0 && !charge.inclusive ? exact.lines[exact.lines.length - 1] : null;
  // Shopify's tax must be the tax on the items alone. Otherwise the difference comes from a wrong rate.
  const itemTax = exact.totals.tax - (freight ? freight.total - freight.taxable : 0);
  if (freight && Math.abs(gap) > 100 && Math.abs(itemTax - order.taxes) <= lines.length && Math.abs(gap + (freight.total - freight.taxable)) <= 100) {
    // The store taxed the items but not delivery. GST is still due on it, out of what was paid.
    const unitPrice = mulDiv(charge.shipping, 10_000, 10_000 + freight.rateBp);
    exact = buildDocument({ ...input, lines: lines.map((l) => (l.id === freight.id ? { ...l, unitPrice } : l)) });
    gap = order.total - exact.totals.total;
    row.warnings.push(`Shopify charged no GST on shipping, so ${formatMoney(charge.shipping)} is treated as including it.`);
  }
  if (Math.abs(gap) > 100) {
    return stop("blocked", `Your GST rates give ${formatMoney(exact.totals.total)} but the customer paid ${formatMoney(order.total)}. Check the rate for these items.`);
  }
  row.doc = gap === 0 ? exact : { ...exact, totals: computeTotals(exact.lines, order.total) };

  if (order.refunded > 0 || order.financialStatus.includes("refunded")) {
    row.warnings.push(`${formatMoney(order.refunded)} was refunded. Issue a credit note after invoicing.`);
  }
  if (lines.some((l) => !l.hsn)) row.warnings.push("No HSN code");
  const was = opts.cancelled.get(order.key);
  if (was !== undefined) {
    row.preselected = false;
    row.warnings.push(`Its invoice ${was} was cancelled. Tick to invoice it again.`);
  }
  let received = 0;
  if (["paid", "partially_refunded", "refunded"].includes(order.financialStatus)) received = order.total;
  else if (order.financialStatus === "partially_paid") {
    if (order.outstanding !== null && order.outstanding < order.total) received = order.total - Math.max(0, order.outstanding);
    else row.warnings.push("Partly paid in Shopify. Record what was received after invoicing.");
  }
  if (received > 0) {
    row.payment = {
      id: newId(), documentId: row.doc.id, kind: "payment", amount: received, date: order.date,
      method: order.paymentMethod || "Shopify", reference: order.name, createdAt: now,
    };
  }
  return row;
}

/**
 * Works out from the totals whether store prices include tax and how much shipping was
 * really paid (a shipping discount lowers Total but not the Shipping column).
 */
export function readCharges(
  subtotal: Paise, shipping: Paise, taxes: Paise, total: Paise,
): { inclusive: boolean; shipping: Paise } | null {
  const near = (x: Paise) => Math.abs(total - x) <= 1;
  if (near(subtotal + shipping)) return { inclusive: true, shipping };
  if (taxes > 0 && near(subtotal + shipping + taxes)) return { inclusive: false, shipping };
  if (near(subtotal)) return { inclusive: true, shipping: 0 };
  if (taxes > 0 && near(subtotal + taxes)) return { inclusive: false, shipping: 0 };
  return null;
}

function sameAddress(a: Party, b: Party): boolean {
  const k = (p: Party) => [p.name, p.address1, p.address2, p.city, p.pincode].join("|").toLowerCase();
  return k(a) === k(b);
}
