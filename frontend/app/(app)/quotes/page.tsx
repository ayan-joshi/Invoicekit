import type { Metadata } from "next";
import { DocumentList } from "@/components/documents/DocumentList";

export const metadata: Metadata = { title: "Quotes" };

export default function QuotesPage() {
  return <DocumentList type="quote" />;
}
