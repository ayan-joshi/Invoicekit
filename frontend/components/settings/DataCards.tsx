"use client";

import { Download, LogOut, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { saveText } from "@/lib/api";
import { isContainedIn, parseBackup, toBackup } from "@/lib/domain/backup";
import { RuleError } from "@/lib/domain/documents";
import { formatDate, today } from "@/lib/domain/dates";
import { formatMoney } from "@/lib/domain/money";
import type { Workspace } from "@/lib/domain/types";
import type { AuditEntry } from "@/lib/store/cloud";
import { LocalStore } from "@/lib/store/local";
import type { Store } from "@/lib/store/types";
import { CloudStore } from "@/lib/store/cloud";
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
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState("");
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

  if (!accountsEnabled || store.demo) return null;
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
        {failure && !deleting && <Notice tone="error">{failure}</Notice>}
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
        <div>
          <Button variant="secondary" loading={busy} onClick={() => run(async () => { const { error } = await supabase().auth.signOut(); if (error) throw error; })}><LogOut className="h-4 w-4" aria-hidden /> Sign out</Button>
          <Button variant="ghost" className="ml-2 text-red-700" onClick={() => { setTyped(""); setFailure(null); setDeleting(true); }}>Delete account</Button>
        </div>
        {old.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-ink-soft">Batches from the earlier version ({old.length})</summary>
            <ul className="mt-2 divide-y divide-line">{old.map((b) => <li key={b.id} className="flex justify-between py-2"><span>{formatDate(b.created_at.slice(0, 10))}, {b.order_count} orders</span><span className="tabular-nums">{b.prefix}{String(b.from_number).padStart(3, "0")} to {String(b.to_number).padStart(3, "0")}</span></li>)}</ul>
          </details>
        )}
        <Activity store={store} />
      </div>
      {deleting && (
        <Dialog title="Delete your account?" onClose={() => setDeleting(false)}
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- drops everything held in memory
          onSubmit={() => { if (typed === "DELETE" && store instanceof CloudStore) void run(async () => { await store.deleteAccount(); window.location.assign("/"); }); }}
          footer={<><Button variant="secondary" onClick={() => setDeleting(false)}>Keep my account</Button><Button type="submit" variant="danger" loading={busy} disabled={typed !== "DELETE"}>Delete account</Button></>}>
          {failure && <Notice tone="error">{failure}</Notice>}
          <p className="text-sm text-ink-soft">This permanently deletes {email} with every invoice, payment, customer, product and the activity log. It cannot be undone. Download a backup first: GST law asks you to keep invoices for years.</p>
          <Input label="Type DELETE to confirm" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </Dialog>
      )}
    </Card>
  );
}

const ACTIONS: Record<string, string> = {
  invoice_issued: "Invoice issued", credit_note_issued: "Credit note issued", quote_issued: "Quote issued",
  invoice_cancelled: "Invoice cancelled", credit_note_cancelled: "Credit note cancelled", quote_cancelled: "Quote cancelled",
  quote_accepted: "Quote accepted", quote_declined: "Quote declined",
  payment_recorded: "Payment recorded", payment_removed: "Payment removed", refund_recorded: "Refund recorded", refund_removed: "Refund removed",
  quote_reopened: "Quote reopened", numbering_changed: "Next number set to",
  workspace_restored: "Backup restored", workspace_erased: "Everything erased",
};

/** The log kept by the database. Loaded when opened. */
function Activity({ store }: { store: Store }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  if (!(store instanceof CloudStore)) return null;
  return (
    <details className="text-sm" onToggle={(e) => { if (e.currentTarget.open) store.activity().then((a) => { setEntries(a); setFailure(null); }, (x) => setFailure(errorMessage(x))); }}>
      <summary className="cursor-pointer text-ink-soft">Activity log</summary>
      {failure ? <p className="mt-2 text-red-700">{failure}</p> : !entries ? <p className="mt-2 text-ink-faint">Loading</p> : entries.length === 0 ? <p className="mt-2 text-ink-faint">Nothing yet.</p> : (
        <ul className="mt-2 divide-y divide-line">
          {entries.map((a) => (
            <li key={a.id} className="flex flex-wrap justify-between gap-x-4 py-2">
              <span>{ACTIONS[a.action] ?? a.action}{a.number && ` ${a.number}`}{a.amount !== null && <span className="text-ink-faint">, {formatMoney(a.amount)}</span>}</span>
              <time dateTime={a.at} className="text-ink-faint">{new Date(a.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</time>
            </li>
          ))}
        </ul>
      )}
    </details>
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
          {store.kind === "local" && !store.demo && <Notice tone="warning">Records are kept only in this browser. Clearing site data or losing this device deletes them. GST law asks you to keep invoices for at least six years, so download a backup regularly.</Notice>}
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
          onSubmit={() => { if (typed === "ERASE") void run(async () => { if (store.kind === "local" && !store.demo) forgetOldSettings(); await store.erase(); await reload(); setErasing(false); toast("All data erased"); }); }}
          footer={<><Button variant="secondary" onClick={() => setErasing(false)}>Keep my data</Button><Button type="submit" variant="danger" loading={busy} disabled={typed !== "ERASE"}>Erase everything</Button></>}>
          {failure && <Notice tone="error">{failure}</Notice>}
          <p className="text-sm text-ink-soft">This permanently deletes every invoice, payment, customer, product and setting in {store.kind === "cloud" ? "your account" : "this browser"}. Download a backup first.{store.kind === "cloud" && " The activity log stays until you delete the account."}</p>
          <Input label="Type ERASE to confirm" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </Dialog>
      )}
    </div>
  );
}
