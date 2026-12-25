"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { addDays, formatDate } from "@/lib/domain/dates";
import { buildDocument, DOC_LABEL, EMPTY_PARTY, emptyLine, issueProblems, lineProblem, newId, partyProblems, rateFromRules, redate, sellerProblems } from "@/lib/domain/documents";
import { formatMoney } from "@/lib/domain/money";
import { NO_RATE } from "@/lib/domain/tax";
import { isUnionTerritory, stateName } from "@/lib/domain/states";
import type { InvoiceDoc, LineInput, Party, TaxRule } from "@/lib/domain/types";
import { Button, LinkButton } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Checkbox, Input, MoneyInput, QuantityInput, RateSelect, Select, StateSelect, Textarea } from "../ui/fields";
import { Card, Notice, PageHeader } from "../ui/misc";
import { errorMessage, useToast } from "../ui/toast";
import { nextNumber, useWorkspace } from "../workspace";
import { PartyFields } from "./PartyFields";

const placeFor = (buyer: Party, shipTo: Party | null) =>
  // Registered buyers are taxed where they are registered, consumers where goods are delivered.
  buyer.gstin ? buyer.stateCode : shipTo?.stateCode || buyer.stateCode;

/** Half-typed numbers are kept as zero in a saved draft. */
const storable = (d: InvoiceDoc): InvoiceDoc => ({
  ...d, updatedAt: new Date().toISOString(),
  lines: d.lines.map((l) => ({ ...l, quantity: l.quantity || 0, unitPrice: l.unitPrice || 0, discount: l.discount || 0 })),
});

/** The rules may have changed since the draft was saved. */
function withCurrentRates(d: InvoiceDoc, rules: TaxRule[]): InvoiceDoc {
  const lines = redate(d.lines, d.date, rules);
  const rate = (l: InvoiceDoc["lines"][number]) => l.nominalRateBp ?? l.rateBp;
  return lines.some((l, i) => rate(l) !== rate(d.lines[i])) ? { ...d, lines } : d;
}

export function DocumentEditor({ initial, isNew = false }: { initial: InvoiceDoc; isNew?: boolean }) {
  const { data, saveDraft, issue, putCustomer } = useWorkspace();
  const router = useRouter();
  const toast = useToast();
  const listId = useId();
  const [draft, setDraft] = useState(() => withCurrentRates(initial, data.settings.taxRules));
  const [ratesChanged] = useState(draft !== initial);
  const [round, setRound] = useState(initial.totals.roundOff !== 0);
  const [placeTouched, setPlaceTouched] = useState(initial.placeOfSupply !== placeFor(initial.buyer, initial.shipTo));
  const [remember, setRemember] = useState(true);
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState<"draft" | "issue" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // Business details always come from current settings until the document is issued.
  const doc = useMemo(() => buildDocument({ ...draft, seller: data.settings.seller }, round ? "rupee" : "none"), [draft, round, data.settings.seller]);
  const label = DOC_LABEL[doc.type].toLowerCase();
  const problems = issueProblems(doc);
  const sellerReady = Object.keys(sellerProblems(data.settings.seller)).length === 0;

  // Leaving the page keeps unsaved work as a draft.
  const pending = useRef<InvoiceDoc | null>(null);
  const save = useRef(saveDraft);
  useEffect(() => { save.current = saveDraft; }, [saveDraft]);
  const dirty = draft !== initial;
  useEffect(() => { pending.current = dirty ? storable(doc) : null; }, [doc, dirty]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (pending.current) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      const unsaved = pending.current;
      if (unsaved) save.current(unsaved).then(() => toast(`Kept as a draft ${label}`), (e) => toast(errorMessage(e), "error"));
    };
  }, [toast, label]);

  const set = (change: Partial<InvoiceDoc>) => setDraft((d) => ({ ...d, ...change }));
  const setParties = (buyer: Party, shipTo: Party | null, more: Partial<InvoiceDoc> = {}) =>
    set({ buyer, shipTo, ...more, ...(!placeTouched && { placeOfSupply: placeFor(buyer, shipTo) }) });
  const setLine = (id: string, change: Partial<LineInput>) =>
    setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.id === id ? { ...l, ...change } : l)) }));

  function pickCustomer(id: string) {
    const c = data.customers.find((x) => x.id === id);
    const buyer: Party = c
      ? { name: c.name, gstin: c.gstin, email: c.email, phone: c.phone, address1: c.address1, address2: c.address2, city: c.city, pincode: c.pincode, stateCode: c.stateCode, country: c.country }
      : EMPTY_PARTY;
    setParties(buyer, null, { customerId: c?.id ?? null });
  }

  function describe(l: LineInput, text: string) {
    const p = data.products.find((x) => x.name === text);
    setLine(l.id, p
      ? { description: p.name, sku: p.sku, hsn: p.hsn || data.settings.defaultHsn, unit: p.unit, unitPrice: p.price, ...(p.rateBp === null ? rateFromRules(draft.date, data.settings.taxRules) : { rateBp: p.rateBp, autoRate: false, nominalRateBp: undefined }) }
      : { description: text });
  }

  async function finish(kind: "draft" | "issue") {
    setSaving(kind);
    setFailure(null);
    try {
      let final = doc;
      if (kind === "issue" && !doc.customerId && remember) {
        const id = newId();
        await putCustomer({ ...doc.buyer, id, notes: "", updatedAt: new Date().toISOString() });
        final = { ...doc, customerId: id };
        setDraft((d) => ({ ...d, customerId: id })); // a retry must not add the customer twice
      }
      if (kind === "issue") {
        const [issued] = await issue([{ doc: final }]);
        toast(`${issued.number} issued`);
      } else {
        await saveDraft(storable(final));
        toast("Draft saved");
      }
      pending.current = null;
      router.replace(`/documents/${doc.id}`);
    } catch (e) {
      setFailure(errorMessage(e));
      setSaving(null);
      setConfirming(false);
    }
  }

  const buyerErrors = showErrors ? partyProblems(doc.buyer) : {};
  const t = doc.totals;

  return (
    <>
      <PageHeader title={isNew ? `New ${label}` : `Edit draft ${label}`}
        description={<>Will be numbered <span className="font-medium text-ink">{nextNumber(data, doc.type, doc.date)}</span> when issued.</>} />
      <div className="grid items-start gap-5 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0 space-y-5">
          {!sellerReady && <Notice tone="warning" action={<LinkButton size="sm" variant="secondary" href="/settings">Open settings</LinkButton>}>Add your business name, GSTIN and address before issuing. You can save drafts now.</Notice>}
          {ratesChanged && <Notice tone="info">Your GST rates changed after this draft was saved. The items now use the current rates.</Notice>}
          {failure && <Notice tone="error">{failure}</Notice>}

          <Card title="Customer">
            {data.customers.length > 0 && (
              <Select label="Saved customer" className="mb-4" value={draft.customerId ?? ""} onChange={(e) => pickCustomer(e.target.value)}>
                <option value="">New customer</option>
                {[...data.customers].sort((a, b) => a.name.localeCompare(b.name)).map((c) => <option key={c.id} value={c.id}>{c.name}{c.city && `, ${c.city}`}</option>)}
              </Select>
            )}
            <PartyFields value={draft.buyer} onChange={(b) => setParties(b, draft.shipTo, b.name !== draft.buyer.name || b.gstin !== draft.buyer.gstin ? { customerId: null } : {})} errors={buyerErrors} />
            <div className="mt-4 space-y-3">
              {!draft.customerId && <Checkbox label="Save as a customer when issued" checked={remember} onChange={(e) => setRemember(e.target.checked)} />}
              <Checkbox label="Deliver to a different address" checked={draft.shipTo !== null} onChange={(e) => setParties(draft.buyer, e.target.checked ? { ...EMPTY_PARTY, name: draft.buyer.name } : null)} />
            </div>
            {draft.shipTo && (
              <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
                <Input label="Recipient" value={draft.shipTo.name} onChange={(e) => setParties(draft.buyer, { ...draft.shipTo!, name: e.target.value })} />
                <Input label="Phone" type="tel" value={draft.shipTo.phone} onChange={(e) => setParties(draft.buyer, { ...draft.shipTo!, phone: e.target.value })} />
                <Input label="Delivery address" className="sm:col-span-2" value={draft.shipTo.address1} onChange={(e) => setParties(draft.buyer, { ...draft.shipTo!, address1: e.target.value })} />
                <Input label="City" value={draft.shipTo.city} onChange={(e) => setParties(draft.buyer, { ...draft.shipTo!, city: e.target.value })} />
                <Input label="PIN code" inputMode="numeric" value={draft.shipTo.pincode} onChange={(e) => setParties(draft.buyer, { ...draft.shipTo!, pincode: e.target.value })} />
                <StateSelect label="Delivery state" abroad value={draft.shipTo.stateCode} onChange={(stateCode) => setParties(draft.buyer, { ...draft.shipTo!, stateCode })} />
              </div>
            )}
          </Card>

          <Card title="Items" actions={
            <Checkbox label="Prices include GST" checked={draft.pricesIncludeTax} onChange={(e) => set({ pricesIncludeTax: e.target.checked })} />
          }>
            <datalist id={listId}>{data.products.map((p) => <option key={p.id} value={p.name}>{p.sku}</option>)}</datalist>
            <ul className="space-y-4">
              {doc.lines.map((l, i) => {
                const problem = showErrors ? lineProblem(l) : null;
                return (
                  <li key={l.id} className="rounded-lg border border-line p-3 sm:p-4">
                    <div className="flex items-end gap-2">
                      <Input label={`Item ${i + 1}`} className="min-w-0 flex-1" list={listId} autoComplete="off" value={l.description} onChange={(e) => describe(l, e.target.value)} />
                      <Button variant="ghost" aria-label={`Remove item ${i + 1}`} disabled={doc.lines.length === 1} onClick={() => set({ lines: draft.lines.filter((x) => x.id !== l.id) })}><Trash2 className="h-4 w-4" aria-hidden /></Button>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
                      <QuantityInput label="Quantity" value={l.quantity} onChange={(quantity) => setLine(l.id, { quantity })} />
                      <MoneyInput label="Price (₹)" value={l.unitPrice} onChange={(unitPrice) => setLine(l.id, { unitPrice })} />
                      <MoneyInput label="Discount (₹)" value={l.discount} onChange={(discount) => setLine(l.id, { discount })} />
                      <RateSelect label="GST" emptyLabel={draft.lines[i].rateBp < 0 ? "Choose" : undefined} value={draft.lines[i].nominalRateBp ?? draft.lines[i].rateBp} onChange={(bp) => setLine(l.id, { rateBp: bp ?? NO_RATE, autoRate: false, nominalRateBp: undefined })} />
                      <Input label="HSN/SAC" inputMode="numeric" maxLength={8} value={l.hsn} onChange={(e) => setLine(l.id, { hsn: e.target.value.replace(/\D/g, "") })} />
                    </div>
                    <div className="mt-3 flex justify-between gap-3 text-sm">
                      <span className="text-red-700">{problem}</span>
                      <span className="tabular-nums text-ink-soft">{formatMoney(l.taxable)} + {formatMoney(l.cgst + l.sgst + l.igst)} GST = <span className="font-medium text-ink">{formatMoney(l.total)}</span></span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <Button variant="secondary" className="mt-4" onClick={() => set({ lines: [...draft.lines, emptyLine(data.settings, draft.date) as InvoiceDoc["lines"][number]] })}>
              <Plus className="h-4 w-4" aria-hidden /> Add item
            </Button>
          </Card>

          <Card title="Notes and terms">
            <div className="grid gap-4 sm:grid-cols-2">
              <Textarea label="Note to customer" maxLength={1000} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
              <Textarea label="Terms" maxLength={2000} value={draft.terms} onChange={(e) => set({ terms: e.target.value })} />
            </div>
          </Card>
        </div>

        <div className="space-y-5 lg:sticky lg:top-8">
          <Card title="Details">
            <div className="space-y-4">
              <Input label={`${DOC_LABEL[doc.type]} date`} type="date" required value={draft.date}
                onChange={(e) => set({ date: e.target.value, lines: redate(draft.lines, e.target.value, data.settings.taxRules), ...(draft.dueDate && e.target.value && { dueDate: addDays(e.target.value, data.settings.paymentTermsDays) }) })} />
              <Input label={doc.type === "quote" ? "Valid until" : "Due date"} type="date" value={draft.dueDate ?? ""} onChange={(e) => set({ dueDate: e.target.value || null })} />
              <StateSelect label="Place of supply" required abroad value={draft.placeOfSupply} onChange={(placeOfSupply) => { setPlaceTouched(true); set({ placeOfSupply }); }}
                hint={doc.placeOfSupply && sellerReady ? (doc.supplyType === "intra" ? `Same state: CGST + ${isUnionTerritory(doc.placeOfSupply) ? "UTGST" : "SGST"}` : doc.supplyType === "export" ? (doc.seller.lutNumber ? "Export under LUT: no GST charged" : "Export with IGST") : `Outside ${stateName(doc.seller.stateCode)}: IGST`) : undefined} />
            </div>
          </Card>
          <Card>
            <dl className="space-y-2 text-sm">
              {([["Taxable value", t.taxable], ...(doc.supplyType === "intra" ? [["CGST", t.cgst], [isUnionTerritory(doc.placeOfSupply) ? "UTGST" : "SGST", t.sgst]] : [["IGST", t.igst]]), ...(t.roundOff ? [["Round off", t.roundOff]] : [])] as [string, number][]).map(([k, v]) => (
                <div key={k} className="flex justify-between"><dt className="text-ink-soft">{k}</dt><dd className="tabular-nums">{formatMoney(v)}</dd></div>
              ))}
              <div className="flex items-baseline justify-between border-t border-line pt-3"><dt className="font-medium">Total</dt><dd className="text-xl font-semibold tabular-nums">{formatMoney(t.total)}</dd></div>
            </dl>
            <div className="mt-3"><Checkbox label="Round to the nearest rupee" checked={round} onChange={(e) => setRound(e.target.checked)} /></div>
            {showErrors && problems.length > 0 && (
              <div className="mt-4"><Notice tone="error"><ul className="space-y-1">{[...new Set(problems)].map((p) => <li key={p}>{p}</li>)}</ul></Notice></div>
            )}
            <div className="mt-4 grid gap-2">
              <Button onClick={() => { setShowErrors(true); if (!problems.length) setConfirming(true); }}>Issue {label}</Button>
              <Button variant="secondary" loading={saving === "draft"} onClick={() => finish("draft")}>Save draft</Button>
            </div>
          </Card>
        </div>
      </div>

      {confirming && (
        <Dialog title={`Issue this ${label}?`} onClose={() => setConfirming(false)} onSubmit={() => finish("issue")}
          footer={<><Button variant="secondary" onClick={() => setConfirming(false)}>Keep editing</Button><Button type="submit" loading={saving === "issue"}>Issue {label}</Button></>}>
          <p className="text-sm text-ink-soft">
            {formatMoney(t.total)} to <span className="font-medium text-ink">{doc.buyer.name}</span>, dated {formatDate(doc.date)}. It gets a permanent number and can no longer be edited. {doc.type === "invoice" && "Mistakes are corrected with a cancellation or credit note, as GST rules require."}
          </p>
        </Dialog>
      )}
    </>
  );
}
