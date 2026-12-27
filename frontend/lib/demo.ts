import { addDays, today } from "./domain/dates";
import { buildCreditNote, buildDocument, DEFAULT_SETTINGS, EMPTY_PARTY, newId } from "./domain/documents";
import { gstinCheckDigit } from "./domain/gstin";
import type { Customer, InvoiceDoc, LineInput, Party, Payment, Product, Settings } from "./domain/types";
import type { IssueItem, Store } from "./store/types";

const FLAG = "ik_demo";
/** Kept apart from real records, which live in the "invoicekit" database. */
export const DEMO_DB = "invoicekit-demo";

/** Per tab, so a demo never replaces a real workspace open in another one. */
export function isDemo(): boolean {
  try { return sessionStorage.getItem(FLAG) === "1"; } catch { return false; } // Browsers that block storage throw here.
}
export const setDemo = (on: boolean) => (on ? sessionStorage.setItem(FLAG, "1") : sessionStorage.removeItem(FLAG));

const TOUR = "ik_demo_step";
export const TOUR_HIDDEN = -1;
export function getTourStep(): number {
  try { return Number(sessionStorage.getItem(TOUR) ?? 0); } catch { return 0; }
}
export const setTourStep = (n: number) => sessionStorage.setItem(TOUR, String(n));

/** An order export as Shopify writes it, for trying the import: four orders to invoice, one without a state, one cancelled. */
export function sampleOrders(): string {
  const on = today();
  const head = ["Name", "Email", "Financial Status", "Currency", "Subtotal", "Shipping", "Taxes", "Total", "Discount Amount", "Created at", "Lineitem quantity", "Lineitem name", "Lineitem price", "Lineitem sku", "Lineitem discount",
    ...["Billing", "Shipping"].flatMap((t) => ["Name", "Address1", "City", "Zip", "Province", "Country"].map((f) => `${t} ${f}`)), "Cancelled at", "Payment Method", "Refunded Amount", "Outstanding Balance", "Id"];
  const orders: [name: string, city: string, zip: string, province: string, product: number, quantity: number, status: string][] = [
    ["Meera Joshi", "Mumbai", "400050", "MH", 0, 1, "paid"], ["Arjun Nair", "Bengaluru", "560001", "KA", 2, 2, "paid"],
    ["Divya Raman", "Chennai", "600002", "TN", 4, 1, "pending"], ["Kabir Singh", "New Delhi", "110003", "DL", 3, 1, "paid"],
    ["Imran Khan", "Hyderabad", "500034", "", 1, 1, "paid"], ["Sourav Das", "Kolkata", "700016", "WB", 0, 1, "voided"],
  ];
  const rows = orders.map(([name, city, zip, province, product, quantity, status], i) => {
    const [title, sku, , rupees, rateBp] = PRODUCTS[product];
    const total = rupees * quantity;
    const tax = total - total / (1 + rateBp / 10000);
    const at = `${on} 00:0${i}:00 +0530`;
    const place = [name, `${12 + i} Sample Street`, city, zip, province, "IN"];
    return [`#${2001 + i}`, `customer${i + 1}@example.com`, status, "INR", total.toFixed(2), "0.00", tax.toFixed(2), total.toFixed(2), "0.00", at, quantity, title, rupees.toFixed(2), sku, "0.00",
      ...place, ...place, status === "voided" ? at : "", "UPI", "0.00", status === "pending" ? total.toFixed(2) : "0.00", 7100000002001 + i];
  });
  return [head, ...rows].map((r) => r.join(",")).join("\n");
}

const gstin = (state: string, pan: string) => `${state}${pan}1Z${gstinCheckDigit(`${state}${pan}1Z`)}`;

const PRODUCTS: [name: string, sku: string, hsn: string, rupees: number, rateBp: number][] = [
  ["Laptop backpack", "BAG-01", "4202", 2360, 1800],
  ["Travel duffel", "DUF-01", "4202", 3540, 1800],
  ["Cotton shirt", "SHT-01", "6205", 1050, 500],
  ["Linen kurta", "KUR-01", "6211", 1575, 500],
  ["Steel bottle", "BTL-01", "7323", 590, 1800],
];
const PEOPLE: [name: string, state: string, city: string, pincode: string, pan?: string][] = [
  ["Meera Joshi", "27", "Mumbai", "400050"], ["Arjun Nair", "29", "Bengaluru", "560001"], ["Kabir Singh", "07", "New Delhi", "110003"],
  ["Divya Raman", "33", "Chennai", "600002"], ["Northwind Retail LLP", "24", "Ahmedabad", "380009", "ABCFN1234K"], ["Sourav Das", "19", "Kolkata", "700016"],
  ["Pooja Mehra", "08", "Jaipur", "302001"], ["Saffron Stores Pvt Ltd", "27", "Pune", "411001", "AABCS4321L"],
];

/** A small business with nine months of invented sales. Goes through the store like real work does. */
export async function seedDemo(store: Store): Promise<void> {
  const on = today();
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    seller: { ...DEFAULT_SETTINGS.seller, name: "Sample Traders", gstin: gstin("27", "ABCDE1234F"), address: "42 Sample Road\nMumbai 400069", stateCode: "27", email: "hello@example.com", upiId: "sample@nobank" },
    taxRules: [{ from: "2025-04-01", to: null, rateBp: 1800 }], defaultHsn: "4202", paymentTermsDays: 15, pricesIncludeTax: true,
  };
  const now = new Date().toISOString();
  const products: Product[] = PRODUCTS.map(([name, sku, hsn, rupees, rateBp]) => ({ id: newId(), name, sku, hsn, unit: "PCS", price: rupees * 100, rateBp, updatedAt: now }));
  const customers: Customer[] = PEOPLE.map(([name, stateCode, city, pincode, pan], i) => ({
    ...EMPTY_PARTY, id: newId(), name, stateCode, city, pincode, gstin: pan ? gstin(stateCode, pan) : "", address1: `${12 + i} Sample Street`,
    email: `customer${i + 1}@example.com`, notes: "", updatedAt: now,
  }));

  const line = (p: Product, quantity: number): LineInput => ({ id: newId(), description: p.name, sku: p.sku, hsn: p.hsn, quantity, unit: p.unit, unitPrice: p.price, discount: 0, rateBp: p.rateBp! });
  const make = (type: InvoiceDoc["type"], date: string, c: Customer, lines: LineInput[], more: Partial<InvoiceDoc> = {}) => {
    const buyer = Object.fromEntries(Object.keys(EMPTY_PARTY).map((k) => [k, c[k as keyof Party]])) as unknown as Party;
    return buildDocument({
      id: newId(), type, status: "draft", number: null, date, dueDate: addDays(date, 15), seller: settings.seller, buyer, shipTo: null,
      placeOfSupply: c.stateCode, pricesIncludeTax: true, notes: "", terms: "", customerId: c.id, sourceKey: null, orderRef: null, refId: null, refNumber: null, refDate: null,
      reason: "", createdAt: now, updatedAt: now, ...more, lines,
    });
  };
  const pay = (d: InvoiceDoc, amount: number, date: string): Payment => ({ id: newId(), documentId: d.id, kind: "payment", amount, date, method: "UPI", reference: "", createdAt: now });

  // Oldest first, a little busier each month. Some of the last few are unpaid or part paid.
  const count = 34;
  const items: IssueItem[] = Array.from({ length: count }, (_, i) => {
    const date = addDays(on, -Math.round(262 * (1 - i / count) ** 1.3));
    const lines = [line(products[(i * 3) % products.length], 1 + (i % 3))];
    if (i % 4 === 1) lines.push(line(products[(i * 3 + 2) % products.length], 1));
    const doc = make("invoice", date, customers[(i * 5) % customers.length], lines, { orderRef: `#${1001 + i}` });
    const age = count - i;
    if ([1, 2, 4, 7].includes(age)) return { doc };
    return { doc, payment: pay(doc, age === 3 ? Math.round(doc.totals.total / 200) * 100 : doc.totals.total, date) };
  });

  await store.saveSettings(settings);
  await store.putProducts(products);
  for (const c of customers) await store.putCustomer(c);
  const issued = await store.issue(items);

  const returned = issued[20];
  const note = buildCreditNote(returned, new Map([[returned.lines[0].id, 1]]), [], { date: addDays(returned.date, 3), reason: "Item returned", settings });
  await store.issue([{ doc: note }, { doc: make("quote", addDays(on, -2), customers[4], [line(products[1], 10)]) }]);
  await store.saveDraft(make("invoice", on, customers[7], [line(products[0], 4)]));
}
