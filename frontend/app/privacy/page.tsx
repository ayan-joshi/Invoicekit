import type { Metadata } from "next";
import { PublicPage } from "@/components/PublicPage";
import { AUTHOR_URL } from "@/lib/site";

export const metadata: Metadata = { title: "Privacy", description: "What InvoiceKit stores, where, and how to delete it." };

export default function PrivacyPage() {
  return (
    <PublicPage title="Privacy" updated="28 December 2026">
      <p>InvoiceKit is an independent project by <a href={AUTHOR_URL}>Ayan Joshi</a>. It has no advertising and no analytics, and your data is not sold or used for anything except running the app.</p>
      <h2>Without an account</h2>
      <p>Your business details, customers, invoices and payments are stored only in your browser on your device. Clearing the browser&apos;s site data deletes them, and nobody can recover them for you.</p>
      <h2>With an account</h2>
      <ul>
        <li>You sign in with Google, which shares your name, email address and profile picture. InvoiceKit never sees your password.</li>
        <li>Your records are stored in a database run by Supabase. The database only returns an account&apos;s records to that account.</li>
        <li>The project&apos;s owner administers the database and could technically access it, and would do so only to fix a fault or when the law requires it.</li>
        <li>An activity log keeps when documents were issued or cancelled, quotes decided, payments recorded or removed, numbering changed, and records erased or restored, with document numbers and amounts.</li>
        <li>Cookies are used only to keep you signed in.</li>
      </ul>
      <h2>Shopify files and PDFs</h2>
      <p>An order export is read inside your browser and is not uploaded. To make a PDF, the finished document, with your customer&apos;s details, is sent to InvoiceKit&apos;s PDF service. It is held in memory while the file is made and is not saved.</p>
      <h2>Hosting</h2>
      <p>The app runs on Vercel, which keeps short-lived technical logs such as IP address, time and page, and uses them to limit abuse.</p>
      <h2>Deleting your data</h2>
      <p>In Settings you can download everything, erase your records, or delete your account. Erasing records leaves the activity log. Deleting the account removes the records and the log from the database at once. Supabase&apos;s own sign-in logs and backups can keep traces, such as your email address, for a limited time after that. GST law expects businesses to keep invoices for years, so download a backup first.</p>
      <h2>Questions</h2>
      <p>Contact the author through <a href={AUTHOR_URL}>ayanjoshi.in</a>.</p>
    </PublicPage>
  );
}
