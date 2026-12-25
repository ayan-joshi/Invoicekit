import { LinkButton } from "@/components/ui/Button";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-6 text-center">
      <div>
        <h1 className="text-2xl font-semibold">Page not found</h1>
        <p className="mb-6 mt-2 text-sm text-ink-soft">The address may be mistyped, or the page has moved.</p>
        <LinkButton href="/dashboard">Go to InvoiceKit</LinkButton>
      </div>
    </main>
  );
}
