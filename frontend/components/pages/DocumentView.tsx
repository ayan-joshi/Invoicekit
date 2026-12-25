"use client";

import { FileQuestion } from "lucide-react";
import { useParams } from "next/navigation";
import { DocumentDetail } from "@/components/documents/DocumentDetail";
import { LinkButton } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/misc";
import { useWorkspace } from "@/components/workspace";

export function DocumentView() {
  const { id } = useParams<{ id: string }>();
  const { data } = useWorkspace();
  const doc = data.documents.find((d) => d.id === id);
  if (!doc) {
    return <Card><EmptyState icon={FileQuestion} title="Document not found" action={<LinkButton href="/invoices">Go to invoices</LinkButton>}>It may have been a deleted draft, or it is saved in another browser or account.</EmptyState></Card>;
  }
  return <DocumentDetail doc={doc} />;
}
