"use client";

import { Pencil, Plus, Search, Trash2, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { PartyFields } from "@/components/documents/PartyFields";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Textarea } from "@/components/ui/fields";
import { Card, EmptyState, Notice, PageHeader } from "@/components/ui/misc";
import { errorMessage, useToast } from "@/components/ui/toast";
import { useWorkspace } from "@/components/workspace";
import { EMPTY_PARTY, newId, partyProblems } from "@/lib/domain/documents";
import { formatMoney } from "@/lib/domain/money";
import { stateName } from "@/lib/domain/states";
import type { Customer } from "@/lib/domain/types";

export function CustomersView() {
  const { data, balances } = useWorkspace();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ customer: Customer; isNew: boolean } | null>(null);
  const rows = useMemo(() => {
    const totals = new Map<string, { billed: number; due: number }>();
    for (const d of data.documents) {
      const b = balances.get(d.id);
      if (!d.customerId || d.status !== "issued" || !b) continue;
      const t = totals.get(d.customerId) ?? { billed: 0, due: 0 };
      t.billed += d.totals.total - b.credited; t.due += b.due;
      totals.set(d.customerId, t);
    }
    const q = query.trim().toLowerCase();
    return data.customers
      .filter((c) => !q || [c.name, c.phone, c.email, c.gstin, c.city].some((v) => v.toLowerCase().includes(q)))
      .map((c) => ({ c, ...(totals.get(c.id) ?? { billed: 0, due: 0 }) }))
      .sort((a, b) => a.c.name.localeCompare(b.c.name));
  }, [data, balances, query]);
  const add = <Button onClick={() => setEditing({ customer: { ...EMPTY_PARTY, id: newId(), notes: "", updatedAt: "" }, isNew: true })}><Plus className="h-4 w-4" aria-hidden /> Add customer</Button>;

  return (
    <>
      <PageHeader title="Customers" description="People and businesses you invoice by hand. Shopify buyers stay on their invoices." actions={data.customers.length > 0 && add} />
      {data.customers.length === 0 ? <Card><EmptyState icon={Users} title="No customers yet" action={add}>Save a customer once and fill invoices in one click.</EmptyState></Card> : (
        <>
          <div className="relative mb-4 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" aria-hidden />
            <input type="search" aria-label="Search customers" placeholder="Name, phone, city or GSTIN" value={query} onChange={(e) => setQuery(e.target.value)} className="control pl-9" />
          </div>
          <Card flush>
            {rows.length === 0 ? <p className="px-5 py-10 text-center text-sm text-ink-soft">No customer matches “{query}”.</p> : (
              <ul className="divide-y divide-line">
                {rows.map(({ c, billed, due }) => (
                  <li key={c.id} className="flex items-center gap-4 px-4 py-3 text-sm sm:px-5">
                    <div className="min-w-0 flex-1"><p className="truncate font-medium">{c.name}</p><p className="truncate text-xs text-ink-faint">{[c.gstin, c.phone, c.city || stateName(c.stateCode)].filter(Boolean).join(", ")}</p></div>
                    <div className="text-right tabular-nums"><p>{formatMoney(billed)}</p><p className={due > 0 ? "text-xs text-amber-800" : "text-xs text-ink-faint"}>{due > 0 ? `${formatMoney(due)} due` : "Nothing due"}</p></div>
                    <Button size="sm" variant="ghost" aria-label={`Edit ${c.name}`} onClick={() => setEditing({ customer: c, isNew: false })}><Pencil className="h-4 w-4" aria-hidden /></Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
      {editing && <CustomerDialog {...editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function CustomerDialog({ customer, isNew, onClose }: { customer: Customer; isNew: boolean; onClose: () => void }) {
  const { putCustomer, deleteCustomer } = useWorkspace();
  const toast = useToast();
  const [c, setC] = useState(customer);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const problems = partyProblems(c);
  async function run(work: () => Promise<void>, done: string) {
    setBusy(true); setFailure(null);
    try { await work(); toast(done); onClose(); } catch (e) { setFailure(errorMessage(e)); setBusy(false); }
  }
  return (
    <Dialog wide title={isNew ? "Add customer" : "Edit customer"} onClose={onClose}
      onSubmit={() => { setShow(true); if (!Object.keys(problems).length) void run(() => putCustomer({ ...c, updatedAt: new Date().toISOString() }), "Customer saved"); }}
      footer={<>{!isNew && <Button variant="ghost" className="sm:mr-auto" disabled={busy} onClick={() => run(() => deleteCustomer(c.id), "Customer removed. Their invoices are unchanged.")}><Trash2 className="h-4 w-4" aria-hidden /> Remove</Button>}<Button variant="secondary" onClick={onClose}>Close</Button><Button type="submit" loading={busy}>Save customer</Button></>}>
      {failure && <Notice tone="error">{failure}</Notice>}
      <PartyFields value={c} onChange={(p) => setC({ ...c, ...p })} errors={show ? problems : {}} />
      <Textarea label="Private notes" maxLength={2000} value={c.notes} onChange={(e) => setC({ ...c, notes: e.target.value })} />
    </Dialog>
  );
}
