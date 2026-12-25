import { parseCsvRecords } from "./csv";
import { hsnProblem, newId } from "./documents";
import { parseMoney } from "./money";
import type { Product } from "./types";

export const PRODUCT_CSV_HEAD = ["Name", "SKU", "HSN", "GST Rate", "Price", "Unit"];

/** Reads a catalogue CSV. Rows whose SKU already exists update that product. */
export function parseProductCsv(text: string, existing: Product[]): { products: Product[]; errors: string[] } {
  const { headers, records } = parseCsvRecords(text);
  if (!headers.includes("Name") || !headers.includes("SKU")) {
    return { products: [], errors: [`The first row must have the columns ${PRODUCT_CSV_HEAD.join(", ")}.`] };
  }
  const bySku = new Map(existing.filter((p) => p.sku).map((p) => [p.sku.toLowerCase(), p]));
  const out = new Map<string, Product>();
  const errors: string[] = [];
  records.forEach((r, i) => {
    if (!Object.values(r).some(Boolean)) return;
    const old = bySku.get((r.SKU ?? "").toLowerCase());
    // A column missing from the file leaves that field as it was.
    const keep = <T,>(column: string, value: T, before: T | undefined, empty: T): T => (headers.includes(column) ? value : before ?? empty);
    const rate = (r["GST Rate"] ?? "").replace("%", "");
    const rateBp = rate ? parseMoney(rate) : null;
    const price = r.Price ? parseMoney(r.Price) : 0;
    const problem = !r.Name ? "has no name" : hsnProblem(r.HSN ?? "") ? "has an invalid HSN" : rate && (rateBp === null || rateBp < 0 || rateBp > 10_000) ? "has an invalid GST rate"
      : price === null || price < 0 ? "has an invalid price" : null;
    if (problem) { errors.push(`Row ${i + 2} ${problem}.`); return; }
    const p: Product = { id: old?.id ?? newId(), name: r.Name, sku: r.SKU ?? "", hsn: keep("HSN", r.HSN, old?.hsn, ""), unit: keep("Unit", r.Unit, old?.unit, ""),
      price: keep("Price", price!, old?.price, 0), rateBp: keep("GST Rate", rateBp, old?.rateBp, null), updatedAt: new Date().toISOString() };
    out.set(p.sku.toLowerCase() || p.id, p);
  });
  return { products: [...out.values()], errors };
}
