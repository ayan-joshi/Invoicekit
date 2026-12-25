"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { DocumentEditor } from "@/components/documents/DocumentEditor";
import { useWorkspace } from "@/components/workspace";

export function EditDocumentView() {
  const { id } = useParams<{ id: string }>();
  const { data } = useWorkspace();
  const router = useRouter();
  // Captured once: saving updates the workspace, which must not reset the form.
  const [doc] = useState(() => data.documents.find((d) => d.id === id));
  const editable = doc?.status === "draft" && doc.type !== "credit_note";
  useEffect(() => { if (!editable) router.replace(`/documents/${id}`); }, [editable, id, router]);
  return editable ? <DocumentEditor initial={doc} /> : null;
}
