"use client";

import { useState } from "react";
import { DocumentEditor } from "@/components/documents/DocumentEditor";
import { useWorkspace } from "@/components/workspace";
import { newDraft } from "@/lib/domain/documents";

export function NewInvoiceView() {
  const { data } = useWorkspace();
  const [draft] = useState(() => newDraft("invoice", data.settings));
  return <DocumentEditor initial={draft} isNew />;
}
