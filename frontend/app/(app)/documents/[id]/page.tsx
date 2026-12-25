import type { Metadata } from "next";
import { DocumentView } from "@/components/pages/DocumentView";

export const metadata: Metadata = { title: "Document" };

export default function DocumentPage() {
  return <DocumentView />;
}
