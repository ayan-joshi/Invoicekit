import type { Metadata } from "next";
import { DocumentList } from "@/components/documents/DocumentList";

export const metadata: Metadata = { title: "Invoices" };

export default function InvoicesPage() {
  return <DocumentList type="invoice" />;
}
