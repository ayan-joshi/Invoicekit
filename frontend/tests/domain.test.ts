import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/lib/domain/csv";
import { financialYear, parseOrderDate } from "@/lib/domain/dates";
import { balanceOf, buildCreditNote, displayStatus, issueProblems, numberProblem, resolvePrefix } from "@/lib/domain/documents";
import { gstinProblem } from "@/lib/domain/gstin";
import { buildGstr1, gstr1Csv } from "@/lib/domain/gstr1";
import { allocate, formatMoney, mulDiv, parseMoney, toDecimal } from "@/lib/domain/money";
import { findState } from "@/lib/domain/states";
import { computeLine, rateForDate, taxRuleProblems } from "@/lib/domain/tax";
import type { InvoiceDoc } from "@/lib/domain/types";
import { readLegacySettings } from "@/lib/store/legacy";
import { doc, gstin, line, payment, settings } from "./factory";

describe("money", () => {
  it("parses by digits, not floats", () => {
    expect(parseMoney("1,23,456.78")).toBe(12345678);
    expect(parseMoney("1.005")).toBe(101);
    expect(parseMoney("-5")).toBe(-500);
    for (const bad of ["", ".", "abc", "1e5", "1.2.3", "99999999999999999"]) expect(parseMoney(bad)).toBeNull();
  });
  it("formats with Indian grouping", () => {
    expect(formatMoney(12345678900)).toBe("₹12,34,56,789.00");
    expect(formatMoney(-5)).toBe("-₹0.05");
    expect(toDecimal(-105)).toBe("-1.05");
  });
  it("rounds half away from zero without overflow", () => {
    expect(mulDiv(5, 1, 2)).toBe(3);
    expect(mulDiv(-5, 1, 2)).toBe(-3);
    expect(mulDiv(9_007_199_254_740_991, 1000, 1000)).toBe(9_007_199_254_740_991);
  });
  it("allocates exactly", () => {
    for (const [total, w] of [[100, [1, 1, 1]], [1, [3, 3, 3]], [999, [0, 5, 7]], [50, [0, 0]]] as const) {
      expect(allocate(total, [...w]).reduce((a, b) => a + b, 0)).toBe(total);
    }
  });
});

describe("tax", () => {
  it("keeps tax-inclusive totals exact and CGST equal to SGST for every amount and rate", () => {
    for (const rateBp of [0, 25, 300, 500, 1200, 1800, 2800, 4000]) {
      for (let price = 1; price < 4000; price += 7) {
        for (const supplyType of ["intra", "inter"] as const) {
          const l = computeLine(line({ unitPrice: price, rateBp }), { supplyType, pricesIncludeTax: true });
          expect(l.total).toBe(price);
          expect(l.cgst).toBe(l.sgst);
          expect(l.taxable + l.cgst + l.sgst + l.igst).toBe(l.total);
        }
      }
    }
  });
  it("adds tax on exclusive prices", () => {
    const l = computeLine(line({ unitPrice: 10000, quantity: 2.5, discount: 5000, rateBp: 1800 }), { supplyType: "inter", pricesIncludeTax: false });
    expect([l.taxable, l.igst, l.total]).toEqual([20000, 3600, 23600]);
  });
  it("zero-rates exports only under an LUT", () => {
    const abroad = { placeOfSupply: "96" };
    expect(doc(abroad).totals.igst).toBe(5000);
    expect(doc({ ...abroad, seller: { ...settings.seller, lutNumber: "AD27" } }).totals.tax).toBe(0);
  });
  it("finds the rate on boundary days and never guesses", () => {
    expect(rateForDate("2025-09-21", settings.taxRules)).toBe(1200);
    expect(rateForDate("2025-09-22", settings.taxRules)).toBe(500);
    expect(rateForDate("2025-07-31", settings.taxRules)).toBeNull();
  });
  it("reports overlapping and reversed rules", () => {
    expect(taxRuleProblems([{ from: "2025-01-01", to: null, rateBp: 500 }, { from: "2025-05-01", to: null, rateBp: 500 }])[1]).toMatch(/Overlaps/);
    expect(taxRuleProblems([{ from: "2025-05-01", to: "2025-04-01", rateBp: 500 }])[0]).toBeTruthy();
  });
});

describe("identifiers and dates", () => {
  it("checks the GSTIN check digit", () => {
    expect(gstinProblem("27AAPFU0939F1ZV")).toBeNull();
    expect(gstinProblem("27AAPFU0939F1ZW")).toMatch(/typo/);
    expect(gstinProblem("99AAPFU0939F1ZV")).toBeTruthy();
  });
  it("resolves the financial year in prefixes", () => {
    expect(financialYear("2026-03-31")).toBe("25-26");
    expect(financialYear("2026-04-01")).toBe("26-27");
    expect(resolvePrefix("INV/{FY}/", "2099-12-01")).toBe("INV/99-00/");
  });
  it("enforces the 16 character limit", () => {
    expect(numberProblem("INV/26-27/001")).toBeNull();
    expect(numberProblem("INVOICE-2026-0001")).toBeTruthy();
    expect(numberProblem("INV#1")).toBeTruthy();
  });
  it("reads Shopify and Excel dates", () => {
    expect(parseOrderDate("2025-08-01 23:59:00 +0530")).toBe("2025-08-01");
    expect(parseOrderDate("13/08/2025 10:00")).toBe("2025-08-13");
    expect(parseOrderDate("2025-02-30")).toBeNull();
    expect(parseOrderDate("soon")).toBeNull();
  });
  it("maps province codes and names", () => {
    expect([findState("MH"), findState("tamil nadu"), findState("TS"), findState("CH"), findState("XX")]).toEqual(["27", "33", "36", "04", null]);
  });
});

describe("csv", () => {
  it("round-trips quotes, commas and newlines", () => {
    expect(parseCsv('\ufeffa,b\r\n"x ""y"", z","l1\nl2"\r\n')).toEqual([["a", "b"], ['x "y", z', "l1\nl2"]]);
    expect(parseCsv(toCsv([['q"', "a,b", 5]]))).toEqual([['q"', "a,b", "5"]]);
  });
  it("defuses spreadsheet formulas but not negative numbers", () => {
    expect(toCsv([["=HYPERLINK(1)", "-10.50"]])).toContain("'=HYPERLINK(1),-10.50");
  });
});

describe("documents", () => {
  it("lists what is missing", () => {
    expect(issueProblems(doc())).toEqual([]);
    expect(issueProblems(doc({ date: "2999-01-01" }))).toContain("The date cannot be in the future.");
    expect(issueProblems(doc({ lines: [line({ discount: 999999 })] })).join()).toMatch(/discount/);
    expect(issueProblems(doc({ buyer: { ...doc().buyer, gstin: gstin("29") }, lines: [line({ hsn: "" })] })).join()).toMatch(/HSN/);
  });

  it("credits in parts that add up to the invoice exactly", () => {
    const inv: InvoiceDoc = { ...doc({ placeOfSupply: "27", lines: [line({ quantity: 7, unitPrice: 9999, discount: 100 }), line({ quantity: 1, unitPrice: 333 })] }), status: "issued", number: "A1" };
    const [a, b] = inv.lines;
    const notes: InvoiceDoc[] = [];
    const credit = (q: [string, number][]) => {
      const n = buildCreditNote(inv, new Map(q), notes, { date: "2025-10-05", reason: "Return", settings });
      notes.push({ ...n, status: "issued", number: `C${notes.length}` });
    };
    for (let i = 0; i < 6; i++) credit([[a.id, 1]]);
    credit([[a.id, 1], [b.id, 1]]);
    const sum = (k: keyof InvoiceDoc["totals"]) => notes.reduce((x, n) => x + n.totals[k], 0);
    for (const k of ["taxable", "cgst", "sgst", "total"] as const) expect(sum(k)).toBe(inv.totals[k]);
    expect(balanceOf(inv, notes, []).due).toBe(0);
    expect(() => credit([[a.id, 1]])).toThrow(/still be credited/);
  });

  it("derives status from money, not a stored flag", () => {
    const inv = { ...doc({ dueDate: "2025-10-10" }), status: "issued" as const, number: "A1" };
    const st = (p: number, on: string) => displayStatus(inv, balanceOf(inv, [], p ? [payment(inv.id, p)] : []), on);
    expect(st(0, "2025-10-10")).toBe("unpaid");
    expect(st(0, "2025-10-11")).toBe("overdue");
    expect(st(5, "2025-10-05")).toBe("partial");
    expect(st(105000, "2025-12-01")).toBe("paid");
  });
});

describe("GSTR-1", () => {
  const issued = (d: InvoiceDoc, number: string): InvoiceDoc => ({ ...d, status: "issued", number });
  const small = issued(doc(), "INV/25-26/009");
  const b2b = issued(doc({ buyer: { ...doc().buyer, gstin: gstin("29") } }), "INV/25-26/010");
  const large = issued(doc({ lines: [line({ unitPrice: 150_000_00 })] }), "INV/25-26/011");
  const cancelled: InvoiceDoc = { ...doc(), status: "cancelled", number: "INV/25-26/012" };
  const cn = (inv: InvoiceDoc, n: string) => issued(buildCreditNote(inv, new Map([[inv.lines[0].id, 1]]), [], { date: "2025-10-20", reason: "r", settings }), n);
  const all = [small, b2b, large, cancelled, cn(small, "CN/1"), cn(b2b, "CN/2"), cn(large, "CN/3")];
  const r = buildGstr1(all, "2025-10-01", "2025-10-31");

  it("puts each document in its section and nets credits", () => {
    expect(r.b2b.map((x) => x.doc.number)).toEqual(["INV/25-26/010"]);
    expect(r.b2cl.map((x) => x.doc.number)).toEqual(["INV/25-26/011"]);
    expect(r.cdnr).toHaveLength(1);
    expect(r.cdnur).toHaveLength(1);
    expect(r.b2cs[0].taxable).toBe(0);
    expect(r.net.taxable).toBe(0);
  });
  it("counts the series including cancelled numbers", () => {
    expect(r.series.find((s) => s.type === "Invoice")).toMatchObject({ from: "INV/25-26/009", to: "INV/25-26/012", total: 4, cancelled: 1 });
  });
  it("exports every section", () => {
    for (const s of ["b2b", "b2cl", "b2cs", "exports", "cdnr", "cdnur", "hsn", "series"] as const) expect(gstr1Csv(r, s)).toContain("\r\n");
  });
});

it("reads InvoiceKit 1.x settings", () => {
  const data: Record<string, string> = {
    ik_company: JSON.stringify({ name: "Old", gstin: "x", seller_state: "Haryana", invoice_prefix: "OLD-", invoice_start_number: 48, hsn_code: "6211" }),
    ik_tax_rules: JSON.stringify([{ from: "2025-08-01", to: null, rate: 2.5 }]),
  };
  const r = readLegacySettings({ getItem: (k) => data[k] ?? null })!;
  expect(r.settings.seller.stateCode).toBe("06");
  expect(r.settings.taxRules[0].rateBp).toBe(250);
  expect(r.counters).toEqual({ "invoice:OLD-": 48 });
  expect(readLegacySettings({ getItem: () => null })).toBeNull();
  expect(readLegacySettings({ getItem: () => "{bad" })).toBeNull();
});
