"use client";

import Link from "next/link";
import { useState } from "react";
import { Logo } from "@/components/Logo";
import { Button, LinkButton } from "@/components/ui/Button";
import { Notice } from "@/components/ui/misc";
import { accountsEnabled, supabase } from "@/lib/supabase";

export function LoginForm({ failed }: { failed: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(failed ? "Sign-in did not complete. Try again." : null);

  async function signIn() {
    setBusy(true); setError(null);
    const { error } = await supabase().auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${window.location.origin}/auth/callback` } });
    if (error) { console.error(error); setError("Could not start Google sign-in. Try again."); setBusy(false); }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div className="w-full max-w-sm">
        <Link href="/" className="mb-8 flex justify-center"><Logo /></Link>
        <div className="space-y-5 rounded-xl border border-line bg-white p-6 shadow-card">
          <div>
            <h1 className="text-xl font-semibold">Sign in</h1>
            <p className="mt-1 text-sm text-ink-soft">{accountsEnabled ? "Keep your invoices in an account and reach them from any device." : "Accounts are not set up on this server. You can use everything without one; records stay in this browser."}</p>
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          {accountsEnabled && <Button className="w-full" loading={busy} onClick={signIn}>Continue with Google</Button>}
          <LinkButton href="/dashboard" variant="secondary" className="w-full">Continue without an account</LinkButton>
        </div>
      </div>
    </main>
  );
}
