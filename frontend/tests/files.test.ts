import { describe, expect, it } from "vitest";
import { cannotPrint, chunks } from "@/lib/api";
import { parseBackup, toBackup } from "@/lib/domain/backup";
import { issueProblems } from "@/lib/domain/documents";
import { parseProductCsv } from "@/lib/domain/products";
import type { Workspace } from "@/lib/domain/types";
import { doc, payment, settings } from "./factory";

const inv = { ...doc(), status: "issued" as const, number: "A1" };
const workspace: Workspace = { settings, documents: [inv], payments: [payment(inv.id, 100)], customers: [], products: [], counters: { "invoice:A": 2 } };

describe("backup", () => {
  it("round-trips", () => expect(parseBackup(toBackup(workspace))).toEqual(workspace));
  it.each<[string, (w: Workspace) => void]>([
    ["changed amounts", (w) => { w.documents[0].totals.total += 1; }],
    ["duplicate numbers", (w) => { w.documents.push({ ...w.documents[0], id: "other" }); }],
    ["an orphan payment", (w) => { w.payments[0].documentId = "gone"; }],
    ["an unknown status", (w) => { w.documents[0].status = "accepted"; }],
    ["a malformed number", (w) => { w.documents[0].number = "free text!"; }],
    ["refunds above payments", (w) => { w.payments[0].kind = "refund"; }],
    ["a credit note without its invoice", (w) => { w.documents.push({ ...w.documents[0], id: "cn", type: "credit_note", refId: "gone" }); }],
    ["credit above the invoice", (w) => { for (const n of ["C1", "C2"]) w.documents.push({ ...w.documents[0], id: n, number: n, type: "credit_note", refId: w.documents[0].id }); }],
    ["broken counters", (w) => { w.counters.x = -1; }],
  ])("rejects %s", (_, damage) => {
    const copy = structuredClone(workspace);
    damage(copy);
    expect(() => parseBackup(toBackup(copy))).toThrow(/cannot be restored/);
  });
  it("rejects other files", () => {
    for (const t of ["", "{}", "[]", "null", '{"format":"invoicekit-backup","version":1,"workspace":{}}']) expect(() => parseBackup(t)).toThrow(/cannot be restored/);
  });
});

describe("PDF requests", () => {
  it("stay within the item and document limits", () => {
    const d = (n: number) => ({ ...inv, lines: Array(n).fill(inv.lines[0]) });
    expect(chunks([]).length).toBe(0);
    expect(chunks(Array(120).fill(d(1))).map((c) => c.length)).toEqual([50, 50, 20]);
    expect(chunks([d(500), d(500), d(1)]).map((c) => c.length)).toEqual([2, 1]);
  });
  it("stay under 4 MB, counting bytes rather than letters", () => {
    const d = { ...inv, notes: "₹".repeat(20_000) }; // 60 KB of text in 20,000 letters.
    const parts = chunks(Array(50).fill(d));
    expect(parts.flat().length).toBe(50);
    expect(parts.length).toBe(2);
    for (const p of parts) expect(new TextEncoder().encode(JSON.stringify(p)).length).toBeLessThanOrEqual(2_500_000);
  });
  it("name an unfinished draft instead of failing on the service", () => {
    const d = doc();
    expect(cannotPrint(d)).toBe(false);
    expect(cannotPrint({ ...d, date: "" })).toBe(true);
    expect(cannotPrint({ ...d, lines: [{ ...d.lines[0], quantity: 0 }] })).toBe(true);
    expect(cannotPrint({ ...d, lines: [] })).toBe(true);
  });
  it("are never needed for a document that could not be printed", () => {
    expect(issueProblems(doc({ notes: "a\n".repeat(61) })).join()).toMatch(/more than 60 lines/);
    expect(issueProblems(doc({ orderRef: "9".repeat(101) })).join()).toMatch(/longer than 100/);
    expect(issueProblems(doc({ notes: "a\n".repeat(60) }))).toEqual([]);
  });
});

describe("product CSV", () => {
  it("updates by SKU, adds new, and names bad rows", () => {
    const old = { id: "p1", name: "Old", sku: "S1", hsn: "", unit: "", price: 0, rateBp: null, updatedAt: "" };
    const r = parseProductCsv("Name,SKU,HSN,GST Rate,Price,Unit\nShirt,s1,6205,5%,1050,PCS\nCap,C1,65,5,1,\nBag,B1,4202,,,\n", [old]);
    expect(r.products.map((p) => [p.name, p.rateBp, p.price])).toEqual([["Shirt", 500, 105000], ["Bag", null, 0]]);
    expect(r.products[0].id).toBe("p1");
    expect(r.errors).toEqual(["Row 3 has an invalid HSN."]);
  });
});
