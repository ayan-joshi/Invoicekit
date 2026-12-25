import type { InvoiceDoc } from "./types";

/** [characters, lines] accepted by the PDF service. Keep in step with backend/models.py. */
const PARTY = {
  name: [200, 5], email: [254, 5], phone: [40, 5], address1: [300, 5], address2: [300, 5],
  city: [100, 5], pincode: [20, 5], country: [100, 5],
} as const;
const SELLER = {
  name: [200, 5], address: [500, 10], email: [254, 5], phone: [40, 5], website: [200, 5],
  shippedFrom: [300, 5], transportMode: [100, 5], upiId: [100, 5], bankDetails: [1000, 15], lutNumber: [50, 5],
} as const;
const LINE = { description: [2000, 20], sku: [100, 5], unit: [20, 5] } as const;
const DOC = { notes: [5000, 60], terms: [5000, 60], orderRef: [100, 5], reason: [500, 5] } as const;
const MAX_LINES = 500;

const LABEL: Record<string, string> = {
  address1: "address", address2: "address", pincode: "PIN code", shippedFrom: "dispatch address", transportMode: "transport",
  upiId: "UPI ID", bankDetails: "bank details", lutNumber: "LUT number", sku: "SKU", orderRef: "order number", notes: "note",
};

type Limits<T> = { readonly [K in keyof T]?: readonly [chars: number, lines: number] };

function overLimit<T extends object>(where: string, values: T, limits: Limits<T>): string[] {
  return (Object.keys(limits) as (keyof T & string)[]).flatMap((k) => {
    const [chars, lines] = limits[k]!;
    const text = String(values[k] ?? "");
    const label = `${where}: the ${LABEL[k] ?? k}`;
    if ([...text].length > chars) return [`${label} is longer than ${chars} characters.`];
    if (text.replace(/\n$/, "").split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).length > lines) return [`${label} has more than ${lines} lines.`];
    return [];
  });
}

/** Reasons the PDF service would refuse this document. Checked before issuing, because issued documents cannot be changed. */
export function printProblems(d: InvoiceDoc): string[] {
  return [
    ...overLimit("Business details", d.seller, SELLER),
    ...overLimit("Customer", d.buyer, PARTY),
    ...(d.shipTo ? overLimit("Delivery address", d.shipTo, PARTY) : []),
    ...overLimit("Document", d, DOC),
    ...(d.lines.length > MAX_LINES ? [`Use at most ${MAX_LINES} items.`] : []),
    ...d.lines.flatMap((l, i) => overLimit(`Item ${i + 1}`, l, LINE)),
  ];
}
