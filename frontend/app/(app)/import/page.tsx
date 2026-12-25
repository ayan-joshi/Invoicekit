import type { Metadata } from "next";
import { ImportView } from "@/components/pages/ImportView";

export const metadata: Metadata = { title: "Shopify import" };

export default function ImportPage() {
  return <ImportView />;
}
