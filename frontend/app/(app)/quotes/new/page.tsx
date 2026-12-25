import type { Metadata } from "next";
import { NewQuoteView } from "@/components/pages/NewQuoteView";

export const metadata: Metadata = { title: "New quote" };

export default function NewQuotePage() {
  return <NewQuoteView />;
}
