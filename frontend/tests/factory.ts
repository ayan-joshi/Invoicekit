import { buildDocument, DEFAULT_SETTINGS, EMPTY_PARTY, newId } from "@/lib/domain/documents";
import type { DocInput } from "@/lib/domain/documents";
import { gstinCheckDigit } from "@/lib/domain/gstin";
import type { InvoiceDoc, LineInput, Payment, Settings } from "@/lib/domain/types";

export const gstin = (state: string) => {
  const base = `${state}AAPFU0939F1Z`;
  return base + gstinCheckDigit(base);
};

export const settings: Settings = {
  ...DEFAULT_SETTINGS,
  seller: { ...DEFAULT_SETTINGS.seller, name: "Aryan Traders", gstin: gstin("27"), address: "42 Nehru Nagar, Mumbai", stateCode: "27" },
  taxRules: [{ from: "2025-08-01", to: "2025-09-21", rateBp: 1200 }, { from: "2025-09-22", to: null, rateBp: 500 }],
  defaultHsn: "621112",
};

export const line = (o: Partial<LineInput> = {}): LineInput => ({
  id: newId(), description: "Shirt", sku: "S1", hsn: "621112", quantity: 1, unit: "", unitPrice: 105000, discount: 0, rateBp: 500, ...o,
});

export const doc = (o: Partial<DocInput> = {}): InvoiceDoc => buildDocument({
  id: newId(), type: "invoice", status: "draft", number: null, date: "2025-10-01", dueDate: null,
  seller: settings.seller, buyer: { ...EMPTY_PARTY, name: "Asha", stateCode: "29" }, shipTo: null, placeOfSupply: "29",
  pricesIncludeTax: true, lines: [line()], notes: "", terms: "", customerId: null, sourceKey: null, orderRef: null,
  refId: null, refNumber: null, refDate: null, reason: "", createdAt: "2025-10-01T00:00:00Z", updatedAt: "2025-10-01T00:00:00Z", ...o,
});

export const payment = (documentId: string, amount: number, kind: Payment["kind"] = "payment"): Payment => ({
  id: newId(), documentId, kind, amount, date: "2025-10-02", method: "UPI", reference: "", createdAt: "2025-10-02T00:00:00Z",
});
