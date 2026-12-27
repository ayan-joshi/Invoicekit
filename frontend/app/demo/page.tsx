import type { Metadata } from "next";
import { StartDemo } from "@/components/StartDemo";

export const metadata: Metadata = { title: "Demo", description: "Try InvoiceKit with the records of an invented shop. No sign-up." };

export default function DemoPage() {
  return <StartDemo />;
}
