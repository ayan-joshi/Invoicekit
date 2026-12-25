import type { Metadata } from "next";
import { NewInvoiceView } from "@/components/pages/NewInvoiceView";

export const metadata: Metadata = { title: "New invoice" };

export default function NewInvoicePage() {
  return <NewInvoiceView />;
}
