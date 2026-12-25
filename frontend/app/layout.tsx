import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], display: "swap" });
const description = "Turn Shopify orders into numbered, GST-compliant PDF invoices. Quotes, credit notes, payments and GSTR-1 summaries included. No sign-up needed.";

export const metadata: Metadata = {
  title: { default: "InvoiceKit: GST invoicing for Indian online sellers", template: "%s | InvoiceKit" },
  description,
  openGraph: { title: "InvoiceKit: GST invoicing for Indian online sellers", description, type: "website", locale: "en_IN", siteName: "InvoiceKit" },
  twitter: { card: "summary" },
};
export const viewport: Viewport = { themeColor: "#0f3460" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en-IN"><body className={inter.className}>{children}</body></html>;
}
