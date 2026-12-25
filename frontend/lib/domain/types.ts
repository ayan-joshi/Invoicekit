/**
 * Domain model. Every money value is an integer number of paise and every
 * tax rate an integer number of basis points (18% = 1800), so arithmetic is exact.
 */

export type Paise = number;

export type DocType = "invoice" | "credit_note" | "quote";
/** Quotes use accepted/declined; invoices and credit notes only draft/issued/cancelled. */
export type DocStatus = "draft" | "issued" | "accepted" | "declined" | "cancelled";
/** intra = CGST+SGST/UTGST, inter = IGST, export = zero-rated supply outside India. */
export type SupplyType = "intra" | "inter" | "export";

export interface Party {
  name: string;
  gstin: string;
  email: string;
  phone: string;
  address1: string;
  address2: string;
  city: string;
  pincode: string;
  /** Two-digit GST state code, or "96" for outside India. */
  stateCode: string;
  country: string;
}

export interface Seller {
  name: string;
  gstin: string;
  address: string;
  stateCode: string;
  email: string;
  phone: string;
  website: string;
  shippedFrom: string;
  transportMode: string;
  upiId: string;
  bankDetails: string;
  /** Letter of Undertaking ARN. When set, exports are zero-rated without IGST. */
  lutNumber: string;
}

/** What the user types; the tax engine turns this into a Line. */
export interface LineInput {
  id: string;
  description: string;
  sku: string;
  hsn: string;
  /** Up to 3 decimals. */
  quantity: number;
  unit: string;
  unitPrice: Paise;
  /** Discount on the whole line, in the same tax-inclusive/exclusive terms as unitPrice. */
  discount: Paise;
  /** NO_RATE (-1) while nothing has been chosen; such a line cannot be issued. */
  rateBp: number;
  /** The rate came from the date rules and follows the document date. */
  autoRate?: boolean;
  /** The rate that applies again if the supply stops being zero-rated (export under LUT). */
  nominalRateBp?: number;
  /** On credit notes: the invoice line being credited. */
  sourceLineId?: string;
}

export interface Line extends LineInput {
  taxable: Paise;
  cgst: Paise;
  /** SGST, or UTGST for union territories without a legislature. */
  sgst: Paise;
  igst: Paise;
  total: Paise;
}

export interface Totals {
  taxable: Paise;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  tax: Paise;
  roundOff: Paise;
  total: Paise;
}

export interface InvoiceDoc {
  id: string;
  type: DocType;
  status: DocStatus;
  /** Null until issued. Allocated by the store, never by the UI. */
  number: string | null;
  /** YYYY-MM-DD */
  date: string;
  dueDate: string | null;
  seller: Seller;
  buyer: Party;
  /** Delivery address when it differs from the billing address. */
  shipTo: Party | null;
  placeOfSupply: string;
  supplyType: SupplyType;
  pricesIncludeTax: boolean;
  lines: Line[];
  totals: Totals;
  notes: string;
  terms: string;
  customerId: string | null;
  /** Identifies the external order; one live invoice may exist per key. */
  sourceKey: string | null;
  /** External order number shown on the document. */
  orderRef: string | null;
  /** Credit note -> invoice, or invoice -> quote it came from. */
  refId: string | null;
  refNumber: string | null;
  refDate: string | null;
  /** Why a credit note was given. */
  reason: string;
  cancelReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Payment {
  id: string;
  documentId: string;
  /** "refund" is money returned to the customer. */
  kind: "payment" | "refund";
  amount: Paise;
  date: string;
  method: string;
  reference: string;
  createdAt: string;
}

export interface Customer extends Party {
  id: string;
  notes: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  hsn: string;
  unit: string;
  price: Paise;
  /** Null = use the date-based GST rules. */
  rateBp: number | null;
  updatedAt: string;
}

export interface TaxRule {
  from: string;
  to: string | null;
  rateBp: number;
}

export interface Settings {
  seller: Seller;
  /** PNG or JPEG data URL. */
  logo: string | null;
  accentColor: string;
  taxRules: TaxRule[];
  defaultHsn: string;
  /** May contain {FY}, which becomes e.g. 26-27. */
  prefixes: Record<DocType, string>;
  paymentTermsDays: number;
  pricesIncludeTax: boolean;
  defaultNotes: string;
  defaultTerms: string;
}

/** Next number per series, keyed by `${type}:${resolvedPrefix}`. */
export type SeriesCounters = Record<string, number>;

export interface Workspace {
  settings: Settings;
  documents: InvoiceDoc[];
  payments: Payment[];
  customers: Customer[];
  products: Product[];
  counters: SeriesCounters;
}
