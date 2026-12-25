import { describe, expect, it } from "vitest";
import { issueProblems } from "@/lib/domain/documents";
import { parseShopifyCsv, planImport } from "@/lib/domain/shopify";
import type { ImportOptions } from "@/lib/domain/shopify";
import { settings } from "./factory";

const COLS = ["Name", "Financial Status", "Currency", "Subtotal", "Shipping", "Taxes", "Total", "Created at", "Lineitem quantity", "Lineitem name", "Lineitem price", "Lineitem sku", "Lineitem discount", "Billing Name", "Billing Province", "Billing Country", "Shipping Name", "Shipping Province", "Shipping Country", "Cancelled at", "Refunded Amount", "Id", "Payment Method", "Outstanding Balance"];
const BASE: Record<string, string> = {
  Name: "#1001", "Financial Status": "paid", Currency: "INR", Subtotal: "1050.00", Shipping: "0.00", Taxes: "50.00", Total: "1050.00",
  "Created at": "2025-10-01 10:00:00 +0530", "Lineitem quantity": "1", "Lineitem name": "Shirt", "Lineitem price": "1050.00", "Lineitem sku": "S1", "Lineitem discount": "0.00",
  "Billing Name": "Asha", "Billing Province": "MH", "Billing Country": "IN", "Shipping Name": "Asha", "Shipping Province": "KA", "Shipping Country": "IN",
};
const csv = (...rows: Record<string, string>[]) => [COLS.join(","), ...rows.map((r) => COLS.map((c) => `"${(r[c] ?? "").replaceAll('"', '""')}"`).join(","))].join("\n");
const plan = (row: Record<string, string>, o: Partial<ImportOptions> = {}, extra: Record<string, string>[] = []) =>
  planImport(parseShopifyCsv(csv({ ...BASE, ...row }, ...extra)), { settings, products: [], invoiced: new Map(), cancelled: new Map(), invoiceDate: "order", stateOverrides: {}, ...o })[0];

describe("Shopify import", () => {
  it("rejects files that are not order exports", () => {
    expect(() => parseShopifyCsv("a,b\n1,2")).toThrow(/Missing columns/);
    expect(() => parseShopifyCsv(COLS.join(","))).toThrow(/no orders/);
  });

  it("uses the delivery state for place of supply", () => {
    const r = plan({});
    expect(r.state).toBe("ready");
    expect(r.doc!.placeOfSupply).toBe("29");
    expect(r.doc!.supplyType).toBe("inter");
    expect(r.payment!.amount).toBe(105000);
    expect(issueProblems(r.doc!)).toEqual([]);
  });

  it("taxes shipping at the main item's rate and matches what was paid", () => {
    const { doc } = plan({ Shipping: "100.00", Total: "1150.00" });
    expect(doc!.lines[1]).toMatchObject({ description: "Shipping", rateBp: 500, total: 10000 });
    expect(doc!.totals).toMatchObject({ total: 115000, roundOff: 0 });
  });

  it("spreads order discounts over all rows of a multi-line order", () => {
    const r = plan({ Subtotal: "900.00", Total: "900.00", "Lineitem price": "600.00" }, {},
      [{ Name: "#1001", "Lineitem quantity": "2", "Lineitem name": "Cap", "Lineitem price": "200.00" }]);
    expect(r.doc!.lines.map((l) => l.discount)).toEqual([6000, 4000]);
    expect(r.doc!.totals.total).toBe(90000);
  });

  it("handles tax-exclusive stores and free-shipping discounts", () => {
    expect(plan({ Subtotal: "1000.00", "Lineitem price": "1000.00" }).doc!).toMatchObject({ pricesIncludeTax: false, totals: { taxable: 100000, total: 105000 } });
    expect(plan({ Shipping: "80.00" }).doc!.lines).toHaveLength(1);
  });

  it("blocks instead of guessing", () => {
    expect(plan({ Total: "1200.00" }).reason).toMatch(/tip or duties/);
    expect(plan({ "Created at": "2025-01-01" }).reason).toMatch(/No GST rate/);
    expect(plan({ Currency: "USD" }).state).toBe("blocked");
    expect(plan({ Subtotal: "1000.00", "Lineitem price": "1000.00", Taxes: "180.00", Total: "1180.00" }).reason).toMatch(/customer paid/);
    const noState = plan({ "Billing Province": "", "Shipping Province": "" });
    expect(noState.needsState).toBe(true);
    expect(plan({ "Billing Province": "", "Shipping Province": "" }, { stateOverrides: { "shopify:#1001": "07" } }).doc!.placeOfSupply).toBe("07");
  });

  it("skips cancelled, voided and already invoiced orders", () => {
    expect(plan({ "Cancelled at": "2025-10-02" }).state).toBe("skipped");
    expect(plan({ "Financial Status": "voided" }).state).toBe("skipped");
    expect(plan({ Id: "99" }, { invoiced: new Map([["shopify:99", "INV-1"]]) }).reason).toBe("Already invoiced as INV-1");
  });

  it("leaves cash on delivery unpaid and flags refunds", () => {
    expect(plan({ "Financial Status": "pending" }).payment).toBeNull();
    expect(plan({ "Financial Status": "partially_refunded", "Refunded Amount": "100.00" }).warnings.join()).toMatch(/credit note/);
  });

  it("uses catalogue HSN and rate by SKU", () => {
    const { doc } = plan({}, { products: [{ id: "p", name: "x", sku: "s1", hsn: "7117", unit: "PCS", price: 0, rateBp: 300, updatedAt: "" }] });
    expect(doc!.lines[0]).toMatchObject({ hsn: "7117", rateBp: 300, unit: "PCS" });
  });

  it("orders invoices by date, not file order", () => {
    const rows = planImport(parseShopifyCsv(csv({ ...BASE, Name: "#10" }, { ...BASE, Name: "#9" }, { ...BASE, Name: "#8", "Created at": "2025-10-02" })),
      { settings, products: [], invoiced: new Map(), cancelled: new Map(), invoiceDate: "order", stateOverrides: {} });
    expect(rows.map((r) => r.order.name)).toEqual(["#9", "#10", "#8"]);
  });

  it("exports outside India with IGST", () => {
    const { doc } = plan({ "Shipping Country": "US", "Shipping Province": "CA", "Billing Country": "US" });
    expect(doc).toMatchObject({ supplyType: "export", placeOfSupply: "96" });
  });
});
