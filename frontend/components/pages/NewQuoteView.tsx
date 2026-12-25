"use client";

import { useState } from "react";
import { DocumentEditor } from "@/components/documents/DocumentEditor";
import { useWorkspace } from "@/components/workspace";
import { newDraft } from "@/lib/domain/documents";

export function NewQuoteView() {
  const { data } = useWorkspace();
  const [draft] = useState(() => newDraft("quote", data.settings));
  return <DocumentEditor initial={draft} isNew />;
}
