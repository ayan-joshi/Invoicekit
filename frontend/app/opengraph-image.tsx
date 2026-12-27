import { ImageResponse } from "next/og";

export const alt = "InvoiceKit: GST invoices for every Shopify order";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#0f3460", color: "white", padding: 80 }}>
      <div style={{ fontSize: 40, fontWeight: 600 }}>InvoiceKit</div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ fontSize: 84, fontWeight: 700, lineHeight: 1.1 }}>GST invoices for every Shopify order</div>
        <div style={{ fontSize: 34, marginTop: 28, color: "#c9d6e8" }}>Numbered PDFs, payments, credit notes and GSTR-1 tables</div>
      </div>
      <div style={{ fontSize: 28, color: "#c9d6e8" }}>Free. No sign-up needed.</div>
    </div>,
    size,
  );
}
