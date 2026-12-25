import type { Metadata } from "next";
import { DocumentList } from "@/components/documents/DocumentList";

export const metadata: Metadata = { title: "Credit notes" };

export default function CreditNotesPage() {
  return <DocumentList type="credit_note" />;
}
