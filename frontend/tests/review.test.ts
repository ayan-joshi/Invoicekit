import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { buildCreditNote, buildDocument, copyAsDraft, issueProblems, redate, rateFromRules } from "@/lib/domain/documents";
import { isContainedIn } from "@/lib/domain/backup";
import { parseProductCsv } from "@/lib/domain/products";
import { parseShopifyCsv, planImport } from "@/lib/domain/shopify";
import type { ImportOptions } from "@/lib/domain/shopify";
import { NO_RATE } from "@/lib/domain/tax";
import { LocalStore } from "@/lib/store/local";
import { doc, line, settings } from "./factory";

const issued = (d: ReturnType<typeof doc>) => ({ ...d, status: "issued" as const, number: "A1" });
const order = (o: Record<string, string>, opts: Partial<ImportOptions> = {}) => {
  const r: Record<string, string> = { Name: "#1", Id: "5670001", "Financial Status": "paid", Subtotal: "1050", Shipping: "0", Taxes: "0", Total: "1050", "Created at": "2025-10-01", "Lineitem quantity": "1", "Lineitem name": "Shirt", "Lineitem price": "1050", "Billing Name": "A", "Billing Province": "MH", "Billing Country": "IN", "Shipping Name": "A", "Shipping Address1": "x", "Shipping Province": "KA", "Shipping Country": "IN", ...o };
  const text = `${Object.keys(r).join(",")}\n${Object.values(r).join(",")}`;
  return planImport(parseShopifyCsv(text), { settings, products: [], invoiced: new Map(), cancelled: new Map(), invoiceDate: "order", stateOverrides: {}, ...opts })[0];
};

describe("rates", () => {
  it("follow the date only when they came from the rules", () => {
    const lines = [line({ rateBp: 1200, autoRate: true }), line({ rateBp: 1800 })];
    expect(redate(lines, "2025-10-01", settings.taxRules).map((l) => l.rateBp)).toEqual([500, 1800]);
    const copy = copyAsDraft(issued(doc({ date: "2025-08-10", lines })), "invoice", settings);
    expect(copy.lines.map((l) => l.rateBp)).toEqual([500, 1800]);
  });
  it("cannot be issued while missing", () => {
    const d = doc({ lines: [line(rateFromRules("2020-01-01", settings.taxRules))] });
    expect(d.lines[0].rateBp).toBe(NO_RATE);
    expect(d.totals.tax).toBe(0);
    expect(issueProblems(d).join()).toMatch(/Choose a GST rate/);
  });
  it("come back when a zero-rated export becomes a domestic sale", () => {
    const seller = { ...settings.seller, lutNumber: "AD27" };
    const abroad = doc({ seller, placeOfSupply: "96" });
    expect(abroad.lines[0].rateBp).toBe(0);
    expect(buildDocument({ ...abroad, placeOfSupply: "29" }).totals.igst).toBe(5000);
  });
});

it("treats unparsable numbers as problems, not as older values", () => {
  for (const bad of [{ quantity: NaN }, { unitPrice: NaN }, { discount: NaN }]) expect(issueProblems(doc({ lines: [line(bad)] }))).not.toEqual([]);
});

it("leaves product fields alone when their column is absent", () => {
  const old = { id: "p", name: "Shirt", sku: "S1", hsn: "6205", unit: "PCS", price: 100, rateBp: 1800, updatedAt: "" };
  expect(parseProductCsv("Name,SKU,Price\nShirt,S1,900", [old]).products[0]).toMatchObject({ hsn: "6205", unit: "PCS", rateBp: 1800, price: 90000 });
  expect(parseProductCsv("Name,SKU,HSN\nShirt,S1,", [old]).products[0]).toMatchObject({ hsn: "", price: 100 });
});

describe("removing the browser copy", () => {
  const w = { settings, counters: { "invoice:A": 2 }, documents: [doc()], payments: [], customers: [], products: [] };
  it("needs identical records, whatever the key order", () => {
    const reordered = structuredClone(w);
    reordered.documents[0] = Object.fromEntries(Object.entries(reordered.documents[0]).reverse()) as typeof reordered.documents[0];
    expect(isContainedIn(w, { ...reordered, documents: [...reordered.documents, doc()], counters: { "invoice:A": 9 } })).toBe(true);
    expect(isContainedIn({ ...w, documents: [issued(w.documents[0])] }, w)).toBe(false);
    expect(isContainedIn({ ...w, counters: { "invoice:A": 5 } }, w)).toBe(false);
    expect(isContainedIn({ ...w, settings: { ...settings, defaultNotes: "x" } }, w)).toBe(false);
  });
  it("takes over old settings once, and never over newer numbering", async () => {
    const s = new LocalStore(new IDBFactory());
    const old = { settings: { ...settings, seller: { ...settings.seller, name: "" } }, counters: { "invoice:OLD-": 8 } };
    expect(await s.adopt(old)).toBe(true);
    await s.setNextNumber("invoice", "OLD-", 57);
    expect(await s.adopt(old)).toBe(false);
    expect((await s.load()).counters).toEqual({ "invoice:OLD-": 57 });
    const fresh = new LocalStore(new IDBFactory());
    await fresh.setNextNumber("invoice", "INV-", 57);
    expect(await fresh.adopt(old)).toBe(false);
  });
  it("tells other tabs about a takeover, but not when nothing changed", async () => {
    const factory = new IDBFactory();
    const [a, b] = [new LocalStore(factory), new LocalStore(factory)];
    let heard = 0;
    const stops = [a.subscribe(() => {}), b.subscribe(() => { heard++; })];
    const settle = () => new Promise((r) => setTimeout(r, 100));
    try {
      expect(await a.adopt({ settings, counters: {} })).toBe(true);
      await settle();
      expect(heard).toBe(1);
      expect(await a.adopt({ settings, counters: {} })).toBe(false);
      await settle();
      expect(heard).toBe(1); // Tabs answering each other here would reload forever.
    } finally {
      stops.forEach((stop) => stop());
    }
  });
  it("erases nothing that differs", async () => {
    const s = new LocalStore(new IDBFactory());
    await s.saveSettings(settings);
    const d = doc();
    await s.saveDraft(d);
    const account = await s.load();
    await s.issue([{ doc: d }]);
    expect(await s.eraseIfContainedIn(account)).toBe(false);
    expect((await s.load()).documents).toHaveLength(1);
    expect(await s.eraseIfContainedIn(await s.load())).toBe(true);
    expect((await s.load()).documents).toEqual([]);
  });
});

describe("Shopify import", () => {
  it("does not mistake a wrong rate for untaxed shipping", () => {
    const r = order({ Subtotal: "299", "Lineitem price": "299", Shipping: "149", Taxes: "53.76", Total: "501.76" }, { settings: { ...settings, taxRules: [{ from: "2025-01-01", to: null, rateBp: 1800 }] } });
    expect(r.state).toBe("blocked");
  });
  it("refuses IDs mangled by Excel", () => expect(() => order({ Id: "5.67E+12" })).toThrow(/Excel/));
  it("asks for the state instead of using the billing state", () => {
    expect(order({ "Shipping Province": "" }).needsState).toBe(true);
    expect(order({ "Shipping Name": "", "Shipping Address1": "", "Shipping Province": "" }).doc!.placeOfSupply).toBe("27");
  });
  it("records part payments", () => {
    expect(order({ "Financial Status": "partially_paid", "Outstanding Balance": "50" }).payment!.amount).toBe(100000);
    expect(order({ "Financial Status": "partially_paid" }).warnings.join()).toMatch(/Partly paid/);
  });
  it("handles stores that tax items but not shipping", () => {
    const r = order({ Subtotal: "1000", "Lineitem price": "1000", Shipping: "80", Taxes: "50", Total: "1130" });
    expect(r.state).toBe("ready");
    expect(r.doc!.totals.total).toBe(113000);
    expect(r.doc!.lines[1].total).toBe(8000);
    expect(r.warnings.join()).toMatch(/shipping/);
  });
  it("does not preselect an order whose invoice was cancelled", () => {
    expect(order({}, { cancelled: new Map([["shopify:5670001", "INV-1"]]) })).toMatchObject({ state: "ready", preselected: false });
    const old = { ...doc({ sourceKey: "shopify:5670001", orderRef: "#1" }), status: "cancelled" as const, number: "INV-1" };
    expect(copyAsDraft(old, "invoice", settings).sourceKey).toBe("shopify:5670001");
  });
});

it("credits the paid item of a rounded invoice that includes a gift", () => {
  const d = doc({ lines: [line({ unitPrice: 10040 }), line({ unitPrice: 5000, discount: 5000 })] });
  const inv = issued(buildDocument(d, "rupee"));
  expect(inv.totals.total).toBe(10000);
  const note = buildCreditNote(inv, new Map([[inv.lines[0].id, 1]]), [], { date: "2025-10-05", reason: "r", settings });
  expect(note.totals.total).toBe(10000);
});

it("keeps the credit reason when a credit note is cancelled", async () => {
  const s = new LocalStore(new IDBFactory());
  await s.saveSettings(settings);
  const [inv] = await s.issue([{ doc: doc() }]);
  const [cn] = await s.issue([{ doc: buildCreditNote(inv, new Map([[inv.lines[0].id, 1]]), [], { date: "2025-10-05", reason: "Goods returned", settings }) }]);
  await s.cancel(cn.id, "typo");
  expect((await s.load()).documents.find((d) => d.id === cn.id)).toMatchObject({ reason: "Goods returned", cancelReason: "typo" });
});
