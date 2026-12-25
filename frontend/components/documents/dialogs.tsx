"use client";

import { useState } from "react";
import { formatDate, today } from "@/lib/domain/dates";
import { buildCreditNote, creditableQuantities, issueProblems, newId } from "@/lib/domain/documents";
import type { Balance } from "@/lib/domain/documents";
import { formatMoney } from "@/lib/domain/money";
import type { InvoiceDoc, Payment } from "@/lib/domain/types";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Input, MoneyInput, QuantityInput, Select } from "../ui/fields";
import { Notice } from "../ui/misc";
import { errorMessage, useToast } from "../ui/toast";
import { useWorkspace } from "../workspace";

/** Shared submit handling: one request at a time, errors shown inside the dialog. */
function useSubmit(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy, error, setError,
    submit: async (work: () => Promise<void>) => {
      if (busy) return;
      setBusy(true);
      setError(null);
      try { await work(); onClose(); } catch (e) { setError(errorMessage(e)); setBusy(false); }
    },
  };
}

export function PaymentDialog({ doc, balance, kind, onClose }: { doc: InvoiceDoc; balance: Balance; kind: Payment["kind"]; onClose: () => void }) {
  const { addPayment } = useWorkspace();
  const toast = useToast();
  const { busy, error, submit } = useSubmit(onClose);
  const refund = kind === "refund";
  const [p, setP] = useState<Payment>(() => ({
    id: newId(), documentId: doc.id, kind, amount: refund ? Math.max(0, -balance.due) || balance.paid : balance.due,
    date: today(), method: "UPI", reference: "", createdAt: new Date().toISOString(),
  }));
  return (
    <Dialog title={refund ? "Record a refund" : "Record a payment"} onClose={onClose}
      onSubmit={() => submit(async () => { await addPayment(p); toast(`${formatMoney(p.amount)} ${refund ? "refund" : "payment"} recorded`); })}
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button type="submit" loading={busy}>Record {kind}</Button></>}>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <MoneyInput label="Amount (₹)" value={p.amount} onChange={(amount) => setP({ ...p, amount })} hint={refund ? `${formatMoney(balance.paid)} received so far` : `${formatMoney(balance.due)} due`} />
        <Input label="Date" type="date" max={today()} value={p.date} onChange={(e) => setP({ ...p, date: e.target.value })} />
        <Select label="Method" value={p.method} onChange={(e) => setP({ ...p, method: e.target.value })}>
          {["UPI", "Bank transfer", "Cash", "Card", "Cheque", "Other"].map((m) => <option key={m}>{m}</option>)}
        </Select>
        <Input label="Reference" placeholder="UTR or cheque number" maxLength={100} value={p.reference} onChange={(e) => setP({ ...p, reference: e.target.value })} />
      </div>
    </Dialog>
  );
}

export function CancelDialog({ doc, onClose }: { doc: InvoiceDoc; onClose: () => void }) {
  const { cancel } = useWorkspace();
  const toast = useToast();
  const { busy, error, submit } = useSubmit(onClose);
  const [reason, setReason] = useState("");
  return (
    <Dialog title={`Cancel ${doc.number}?`} onClose={onClose} onSubmit={() => submit(async () => { await cancel(doc.id, reason); toast(`${doc.number} cancelled`); })}
      footer={<><Button variant="secondary" onClick={onClose}>Keep it</Button><Button type="submit" variant="danger" loading={busy}>Cancel document</Button></>}>
      {error && <Notice tone="error">{error}</Notice>}
      <p className="text-sm text-ink-soft">This cannot be undone. The number stays in your register as cancelled and is never reused.{doc.type === "invoice" && " If goods were delivered or the GST return is already filed, issue a credit note instead."}</p>
      <Input label="Reason" required maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
    </Dialog>
  );
}

export function CreditDialog({ invoice, onClose, onIssued }: { invoice: InvoiceDoc; onClose: () => void; onIssued: (d: InvoiceDoc) => void }) {
  const { data, issue } = useWorkspace();
  const { busy, error, submit } = useSubmit(onClose);
  const [available] = useState(() => creditableQuantities(invoice, data.documents));
  const [quantities, setQuantities] = useState(() => new Map(available));
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState("Goods returned");

  let note: InvoiceDoc | null = null;
  let problem: string | null = null;
  try {
    note = buildCreditNote(invoice, quantities, data.documents, { date, reason, settings: data.settings });
    problem = note.lines.length ? issueProblems(note)[0] ?? null : "Choose at least one item.";
  } catch (e) {
    problem = errorMessage(e);
  }

  return (
    <Dialog wide title={`Credit note for ${invoice.number}`} onClose={onClose}
      onSubmit={() => { if (note && !problem) void submit(async () => { onIssued((await issue([{ doc: note! }]))[0]); }); }}
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button type="submit" disabled={!!problem} loading={busy}>Issue credit for {formatMoney(note?.totals.total ?? 0)}</Button></>}>
      {(error ?? problem) && <Notice tone={error ? "error" : "warning"}>{error ?? problem}</Notice>}
      <ul className="divide-y divide-line rounded-lg border border-line">
        {invoice.lines.map((l) => (
          <li key={l.id} className="flex items-center gap-4 px-4 py-3">
            <span className="min-w-0 flex-1 text-sm"><span className="block truncate font-medium">{l.description}</span><span className="text-xs text-ink-faint">{formatMoney(l.total)} for {l.quantity}, {available.get(l.id)} left to credit</span></span>
            <QuantityInput label={`Quantity to credit: ${l.description}`} hideLabel className="w-24" disabled={!available.get(l.id)} value={quantities.get(l.id) ?? 0} onChange={(q) => setQuantities(new Map(quantities).set(l.id, q))} />
          </li>
        ))}
      </ul>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Date" type="date" min={invoice.date} max={today()} value={date} onChange={(e) => setDate(e.target.value)} hint={`Invoice is dated ${formatDate(invoice.date)}`} />
        <Input label="Reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
    </Dialog>
  );
}
