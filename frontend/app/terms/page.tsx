import type { Metadata } from "next";
import { PublicPage } from "@/components/PublicPage";
import { AUTHOR_URL } from "@/lib/site";

export const metadata: Metadata = { title: "Terms", description: "The terms for using InvoiceKit." };

export default function TermsPage() {
  return (
    <PublicPage title="Terms of use" updated="28 December 2026">
      <p>InvoiceKit is a free, early-stage project by <a href={AUTHOR_URL}>Ayan Joshi</a>. By using it you agree to the following.</p>
      <h2>Check your invoices</h2>
      <p>InvoiceKit works out GST from the rates, HSN codes and addresses you give it. It is not tax advice. You are responsible for what you issue and file, so have a chartered accountant check your setup before you send invoices to customers.</p>
      <h2>What it does not do</h2>
      <p>It does not create e-invoices (IRN) or e-way bills and does not file returns. If the law requires these for your business, use a service that provides them.</p>
      <h2>Your data</h2>
      <p>Your records belong to you. Download backups regularly, because there is no promise that lost data can be recovered.</p>
      <h2>Fair use</h2>
      <p>Do not try to break into other accounts, overload the service or use it for false invoices. Accounts that do may be closed.</p>
      <h2>No warranty</h2>
      <p>The service is provided as it is. It may change, stop for a time or end, and as far as the law allows its author is not liable for losses from using it.</p>
    </PublicPage>
  );
}
