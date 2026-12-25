import type { Metadata } from "next";
import { EditDocumentView } from "@/components/pages/EditDocumentView";

export const metadata: Metadata = { title: "Edit draft" };

export default function EditDocumentPage() {
  return <EditDocumentView />;
}
