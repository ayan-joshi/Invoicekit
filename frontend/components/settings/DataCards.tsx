"use client";

import { Download, LogOut, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { saveText } from "@/lib/api";
import { isContainedIn, parseBackup, toBackup } from "@/lib/domain/backup";
import { RuleError } from "@/lib/domain/documents";
import { formatDate, today } from "@/lib/domain/dates";
import type { Workspace } from "@/lib/domain/types";
import { LocalStore } from "@/lib/store/local";
import { accountsEnabled, supabase } from "@/lib/supabase";
import { Button, LinkButton } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Input } from "../ui/fields";
import { Card, Notice } from "../ui/misc";
import { errorMessage, useToast } from "../ui/toast";
import { useWorkspace } from "../workspace";

interface OldBatch { id: string; created_at: string; order_count: number; prefix: string; from_number: number; to_number: number }

function forgetOldSettings() {
  localStorage.removeItem("ik_company");
  localStorage.removeItem("ik_tax_rules");
}

export function AccountCard() {
  const { store, email, data, reload } = useWorkspace();
  const toast = useToast();
  const [local, setLocal] = useState<Workspace | null>(null);
  const [old, setOld] = useState<OldBatch[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (store.kind !== "cloud") return;
    new LocalStore().load().then((w) => setLocal(w.documents.length || w.settings.seller.name ? w : null), console.error);
    supabase().from("invoice_batches").select("id, created_at, order_count, prefix, from_number, to_number").order("created_at", { ascending: false }).limit(50)
      .then(({ data: rows, error }) => { if (error) console.error(error); else setOld(rows); });
  }, [store]);

  const copied = local !== null && isContainedIn(local, data);
  async function removeLocal() {
    if (!(await new LocalStore().eraseIfContainedIn(await store.load()))) {
      throw new RuleError("This browser has records that differ from your account. Nothing was removed.");
    }
    forgetOldSettings();
    setLocal(null);
    toast("Removed from this browser");
  }

  if (!accountsEnabled) return null;
  if (store.kind === "local") {
    return <Card title="Account"><p className="mb-4 text-sm text-ink-soft">Sign in to keep your records in an account and use them on any device.</p><LinkButton href="/login" variant="secondary">Sign in</LinkButton></Card>;
  }

  async function run(work: () => Promise<void>) {
    setBusy(true); setFailure(null);
    try { await work(); } catch (e) { setFailure(errorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <Card title="Account" description={email}>
      <div className="space-y-4">
        {failure && <Notice tone="error">{failure}</Notice>}
        {local && data.documents.length === 0 && (
          <Notice tone="info" action={<Button size="sm" loading={busy} onClick={() => run(async () => { await store.restore(local); await reload(); toast("Copied to your account"); })}>Copy to account</Button>}>
            This browser also holds {local.documents.length} documents saved before you signed in. Anyone using this browser can see them.
          </Notice>
        )}
        {copied && data.documents.length > 0 && (
          <Notice tone="info" action={<Button size="sm" variant="secondary" loading={busy} onClick={() => run(removeLocal)}>Remove from this browser</Button>}>
            Your account has everything saved in this browser. Anyone using this browser can still open the copy here.
          </Notice>
        )}
        <Button variant="secondary" loading={busy} onClick={() => run(async () => { const { error } = await supabase().auth.signOut(); if (error) throw error; })}><LogOut className="h-4 w-4" aria-hidden /> Sign out</Button>
        {old.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-ink-soft">Batches from the earlier version ({old.length})</summary>
            <ul className="mt-2 divide-y divide-line">{old.map((b) => <li key={b.id} className="flex justify-between py-2"><span>{formatDate(b.created_at.slice(0, 10))}, {b.order_count} orders</span><span className="tabular-nums">{b.prefix}{String(b.from_number).padStart(3, "0")} to {String(b.to_number).padStart(3, "0")}</span></li>)}</ul>
          </details>
        )}
      </div>
    </Card>
  );
}

export function DataCard() {
  const { data, store, reload } = useWorkspace();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [erasing, setErasing] = useState(false);
  const [typed, setTyped] = useState("");

  async function run(work: () => Promise<void>) {
    setBusy(true); setFailure(null);
    try { await work(); } catch (e) { setFailure(errorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <div id="data" className="scroll-mt-6">
      <Card title="Your data">
        <div className="space-y-4">
          {store.kind === "local" && <Notice tone="warning">Records are kept only in this browser. Clearing site data or losing this device deletes them. GST law asks you to keep invoices for at least six years, so download a backup regularly.</Notice>}
          {failure && !erasing && <Notice tone="error">{failure}</Notice>}
          <p className="text-sm text-ink-soft">{data.documents.length} documents, {data.payments.length} payments, {data.customers.length} customers, {data.products.length} products.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => saveText(`invoicekit-backup-${today()}.json`, toBackup(data), "application/json")}><Download className="h-4 w-4" aria-hidden /> Download backup</Button>
            <input ref={input} type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-label="Backup file" onChange={(e) => {
              const f = e.target.files?.[0]; e.target.value = "";
              if (f) void run(async () => { await store.restore(parseBackup(await f.text())); await reload(); toast("Backup restored"); });
            }} />
            <Button variant="secondary" loading={busy} disabled={data.documents.length > 0} onClick={() => input.current?.click()}><Upload className="h-4 w-4" aria-hidden /> Restore backup</Button>
            <Button variant="ghost" className="text-red-700" onClick={() => { setTyped(""); setFailure(null); setErasing(true); }}>Erase everything</Button>
          </div>
          {data.documents.length > 0 && <p className="text-xs text-ink-faint">Restoring needs an empty workspace, so a backup can never overwrite issued invoices.</p>}
        </div>
      </Card>
      {erasing && (
        <Dialog title="Erase everything?" onClose={() => setErasing(false)}
          onSubmit={() => { if (typed === "ERASE") void run(async () => { if (store.kind === "local") forgetOldSettings(); await store.erase(); await reload(); setErasing(false); toast("All data erased"); }); }}
          footer={<><Button variant="secondary" onClick={() => setErasing(false)}>Keep my data</Button><Button type="submit" variant="danger" loading={busy} disabled={typed !== "ERASE"}>Erase everything</Button></>}>
          {failure && <Notice tone="error">{failure}</Notice>}
          <p className="text-sm text-ink-soft">This permanently deletes every invoice, payment, customer, product and setting in {store.kind === "cloud" ? "your account" : "this browser"}. Download a backup first.</p>
          <Input label="Type ERASE to confirm" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </Dialog>
      )}
    </div>
  );
}
