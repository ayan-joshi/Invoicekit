"use client";

import { Ban, Copy, Download, FileMinus2, IndianRupee, MessageCircle, Mail, Pencil, Share2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { saveFile } from "@/lib/api";
import { formatDate } from "@/lib/domain/dates";
import { copyAsDraft, displayStatus, DOC_LABEL } from "@/lib/domain/documents";
import { formatMoney, formatRate } from "@/lib/domain/money";
import { isUnionTerritory, stateName } from "@/lib/domain/states";
import type { InvoiceDoc, Party } from "@/lib/domain/types";
import { Button, LinkButton } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Card, Notice, PageHeader, StatusBadge } from "../ui/misc";
import { errorMessage, useToast } from "../ui/toast";
import { useWorkspace } from "../workspace";
import { CancelDialog, CreditDialog, PaymentDialog } from "./dialogs";
import { useDownload } from "./useDownload";

type Open = "payment" | "refund" | "credit" | "cancel" | "delete" | null;
const LIST = { invoice: "/invoices", quote: "/quotes", credit_note: "/credit-notes" } as const;

/** Text for WhatsApp and email. The sender attaches the PDF. */
function message(doc: InvoiceDoc, due: number): string {
  const what = `${DOC_LABEL[doc.type].toLowerCase()} ${doc.number} dated ${formatDate(doc.date)}`;
  const lines = [`Hello ${doc.buyer.name},`, ""];
  if (doc.type === "invoice" && due > 0) {
    lines.push(`${formatMoney(due)} is due on ${what}${doc.dueDate ? `, payable by ${formatDate(doc.dueDate)}` : ""}.`);
    if (doc.seller.upiId) lines.push(`You can pay by UPI to ${doc.seller.upiId}.`);
  } else {
    lines.push(`Here is your ${what} for ${formatMoney(doc.totals.total)}.`);
  }
  return [...lines, "", "Thank you,", doc.seller.name].join("\n");
}

function phoneForWhatsApp(raw: string): string | null {
  const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length === 10) return `91${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
}

export function DocumentDetail({ doc }: { doc: InvoiceDoc }) {
  const { data, balances, saveDraft, deleteDraft, setQuoteStatus, deletePayment } = useWorkspace();
  const router = useRouter();
  const toast = useToast();
  const { download, make, busy } = useDownload();
  const [open, setOpen] = useState<Open>(null);
  const [working, setWorking] = useState(false);

  const balance = balances.get(doc.id) ?? { credited: 0, paid: 0, due: 0 };
  const status = displayStatus(doc, balances.get(doc.id));
  const payments = data.payments.filter((p) => p.documentId === doc.id).sort((a, b) => a.date.localeCompare(b.date));
  const related = data.documents.filter((d) => d.refId === doc.id || d.id === doc.refId);
  const live = doc.status !== "draft" && doc.status !== "cancelled";
  const isInvoice = doc.type === "invoice";
  const label = DOC_LABEL[doc.type];
  const whatsapp = phoneForWhatsApp(doc.buyer.phone);
  const text = encodeURIComponent(message(doc, balance.due));
  const converted = doc.type === "quote" && related.some((d) => d.type === "invoice" && d.status !== "cancelled");

  async function act(work: () => Promise<void>) {
    if (working) return;
    setWorking(true);
    try { await work(); } catch (e) { toast(errorMessage(e), "error"); } finally { setWorking(false); }
  }
  const draftFrom = (fromQuote: boolean) => act(async () => {
    if (fromQuote && doc.status !== "accepted") await setQuoteStatus(doc.id, "accepted");
    let copy = copyAsDraft(doc, fromQuote ? "invoice" : doc.type, data.settings, fromQuote);
    // The order was already invoiced again: this copy is a new sale.
    if (copy.sourceKey && data.documents.some((d) => d.sourceKey === copy.sourceKey && d.status !== "cancelled")) copy = { ...copy, sourceKey: null, orderRef: null };
    await saveDraft(copy);
    router.push(`/documents/${copy.id}/edit`);
  });
  const share = () => act(async () => {
    const file = await make([doc], "single");
    if (!file) return;
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: `${label} ${doc.number}` }); } catch (e) { if ((e as Error).name !== "AbortError") throw e; }
    } else {
      saveFile(file);
      toast("PDF downloaded. This browser cannot share files directly.");
    }
  });

  return (
    <>
      <Link href={LIST[doc.type]} className="mb-3 inline-block text-sm text-ink-soft hover:text-ink hover:underline">{label}s</Link>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-3">{doc.number ?? `Draft ${label.toLowerCase()}`} <StatusBadge status={status} /></span>}
        description={`${doc.buyer.name || "No customer"}, ${formatDate(doc.date)}${doc.orderRef ? `, order ${doc.orderRef}` : ""}`}
        actions={
          <>
            {doc.status === "draft" && doc.type !== "credit_note" && <LinkButton href={`/documents/${doc.id}/edit`}><Pencil className="h-4 w-4" aria-hidden /> Edit and issue</LinkButton>}
            {live && isInvoice && balance.due > 0 && <Button onClick={() => setOpen("payment")}><IndianRupee className="h-4 w-4" aria-hidden /> Record payment</Button>}
            {live && isInvoice && balance.due < 0 && <Button onClick={() => setOpen("refund")}>Record refund</Button>}
            {live && doc.type === "quote" && !converted && <Button loading={working} onClick={() => draftFrom(true)}>Create invoice</Button>}
            <Button variant="secondary" loading={busy} onClick={() => download([doc], "single")}><Download className="h-4 w-4" aria-hidden /> PDF</Button>
          </>
        }
      />
      {doc.status === "cancelled" && <div className="mb-5"><Notice tone="info">Cancelled{doc.cancelReason && `: ${doc.cancelReason}`}. The number is kept for your records.</Notice></div>}

      <div className="grid items-start gap-5 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0 space-y-5">
          <Card>
            <div className="grid gap-5 text-sm sm:grid-cols-2">
              <Address title="Billed to" party={doc.buyer} />
              {doc.shipTo && <Address title="Delivered to" party={doc.shipTo} />}
              <dl className={doc.shipTo ? "space-y-1 border-t border-line pt-4 sm:col-span-2" : "space-y-1"}>
                {doc.dueDate && <Fact k={doc.type === "quote" ? "Valid until" : "Due"} v={formatDate(doc.dueDate)} />}
                <Fact k="Place of supply" v={doc.placeOfSupply ? `${stateName(doc.placeOfSupply)} (${doc.placeOfSupply})` : "Not set"} />
                {doc.refNumber && <Fact k={doc.type === "credit_note" ? "Against" : "From quote"} v={doc.refNumber} />}
                {doc.type === "credit_note" && doc.reason && <Fact k="Reason" v={doc.reason} />}
              </dl>
            </div>
          </Card>
          <Card flush>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="border-b border-line"><tr><th className="th">Item</th><th className="th text-right">Qty</th><th className="th hidden text-right sm:table-cell">Taxable</th><th className="th hidden text-right sm:table-cell">GST</th><th className="th text-right">Total</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {doc.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="td"><span className="font-medium">{l.description || "No description"}</span><span className="block text-xs text-ink-faint">{[l.sku, l.hsn && `HSN ${l.hsn}`, formatRate(l.rateBp)].filter(Boolean).join(", ")}</span></td>
                      <td className="td num">{l.quantity} {l.unit}</td>
                      <td className="td num hidden sm:table-cell">{formatMoney(l.taxable)}</td>
                      <td className="td num hidden sm:table-cell">{formatMoney(l.cgst + l.sgst + l.igst)}</td>
                      <td className="td num font-medium">{formatMoney(l.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="ml-auto max-w-xs space-y-1.5 border-t border-line p-4 text-sm sm:border-t-0">
              <Fact k="Taxable value" v={formatMoney(doc.totals.taxable)} />
              {doc.supplyType === "intra" ? <><Fact k="CGST" v={formatMoney(doc.totals.cgst)} /><Fact k={isUnionTerritory(doc.placeOfSupply) ? "UTGST" : "SGST"} v={formatMoney(doc.totals.sgst)} /></> : <Fact k="IGST" v={formatMoney(doc.totals.igst)} />}
              {doc.totals.roundOff !== 0 && <Fact k="Round off" v={formatMoney(doc.totals.roundOff)} />}
              <div className="flex justify-between border-t border-line pt-2 text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{formatMoney(doc.totals.total)}</dd></div>
            </dl>
          </Card>
        </div>

        <div className="space-y-5">
          {isInvoice && live && (
            <Card title="Payments">
              <dl className="space-y-1.5 text-sm">
                <Fact k="Invoice total" v={formatMoney(doc.totals.total)} />
                {balance.credited > 0 && <Fact k="Credited" v={formatMoney(-balance.credited)} />}
              </dl>
              {payments.length > 0 && (
                <ul className="mt-2 divide-y divide-line border-y border-line">
                  {payments.map((p) => (
                    <li key={p.id} className="flex items-center gap-2 py-2 text-sm">
                      <span className="min-w-0 flex-1"><span className="block tabular-nums">{p.kind === "refund" ? "Refund of " : ""}{formatMoney(p.amount)}</span><span className="block truncate text-xs text-ink-faint">{formatDate(p.date)}, {p.method}{p.reference && `, ${p.reference}`}</span></span>
                      <Button size="sm" variant="ghost" disabled={working} aria-label={`Remove ${p.kind} of ${formatMoney(p.amount)}`} onClick={() => act(async () => { await deletePayment(p.id); toast("Entry removed"); })}><Trash2 className="h-4 w-4" aria-hidden /></Button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 flex justify-between font-semibold"><span>{balance.due < 0 ? "Refund due" : "Balance due"}</span><span className="tabular-nums">{formatMoney(Math.abs(balance.due))}</span></p>
            </Card>
          )}
          {live && (
            <Card title="Send" description="Opens with the message ready. Attach the PDF before sending.">
              <div className="grid gap-2">
                {whatsapp && <a className={linkStyle} href={`https://wa.me/${whatsapp}?text=${text}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp</a>}
                {doc.buyer.email && <a className={linkStyle} href={`mailto:${encodeURIComponent(doc.buyer.email)}?subject=${encodeURIComponent(`${label} ${doc.number} from ${doc.seller.name}`)}&body=${text}`}><Mail className="h-4 w-4" aria-hidden /> Email</a>}
                <Button variant="secondary" loading={busy} onClick={share}><Share2 className="h-4 w-4" aria-hidden /> Share PDF</Button>
              </div>
            </Card>
          )}
          <Card title="More">
            <div className="grid gap-2">
              {doc.type === "quote" && live && doc.status === "issued" && <><Button variant="secondary" disabled={working} onClick={() => act(() => setQuoteStatus(doc.id, "accepted"))}>Mark accepted</Button><Button variant="secondary" disabled={working} onClick={() => act(() => setQuoteStatus(doc.id, "declined"))}>Mark declined</Button></>}
              {doc.type !== "credit_note" && <Button variant="secondary" disabled={working} onClick={() => draftFrom(false)}><Copy className="h-4 w-4" aria-hidden /> Duplicate</Button>}
              {isInvoice && live && balance.credited < doc.totals.total && <Button variant="secondary" onClick={() => setOpen("credit")}><FileMinus2 className="h-4 w-4" aria-hidden /> Credit note</Button>}
              {isInvoice && live && balance.due >= 0 && balance.paid > 0 && <Button variant="secondary" onClick={() => setOpen("refund")}>Record refund</Button>}
              {live && <Button variant="secondary" onClick={() => setOpen("cancel")}><Ban className="h-4 w-4" aria-hidden /> Cancel {label.toLowerCase()}</Button>}
              {doc.status === "draft" && <Button variant="secondary" onClick={() => setOpen("delete")}><Trash2 className="h-4 w-4" aria-hidden /> Delete draft</Button>}
            </div>
          </Card>
          {related.length > 0 && (
            <Card title="Linked documents">
              <ul className="space-y-2 text-sm">
                {related.map((d) => <li key={d.id} className="flex justify-between gap-2"><Link href={`/documents/${d.id}`} className="text-brand hover:underline">{DOC_LABEL[d.type]} {d.number ?? "(draft)"}</Link><StatusBadge status={displayStatus(d, balances.get(d.id))} /></li>)}
              </ul>
            </Card>
          )}
        </div>
      </div>

      {(open === "payment" || open === "refund") && <PaymentDialog doc={doc} balance={balance} kind={open} onClose={() => setOpen(null)} />}
      {open === "cancel" && <CancelDialog doc={doc} onClose={() => setOpen(null)} />}
      {open === "credit" && <CreditDialog invoice={doc} onClose={() => setOpen(null)} onIssued={(d) => { toast(`${d.number} issued`); router.push(`/documents/${d.id}`); }} />}
      {open === "delete" && (
        <Dialog title="Delete this draft?" onClose={() => setOpen(null)} onSubmit={() => act(async () => { await deleteDraft(doc.id); toast("Draft deleted"); router.replace(LIST[doc.type]); })}
          footer={<><Button variant="secondary" onClick={() => setOpen(null)}>Keep it</Button><Button type="submit" variant="danger" loading={working}>Delete draft</Button></>}>
          <p className="text-sm text-ink-soft">It has no number yet, so nothing changes in your register. This cannot be undone.</p>
        </Dialog>
      )}
    </>
  );
}

const linkStyle = "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-line bg-white px-4 text-sm font-medium hover:bg-canvas sm:min-h-[40px]";

function Fact({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-4"><dt className="text-ink-soft">{k}</dt><dd className="text-right tabular-nums">{v}</dd></div>;
}

function Address({ title, party }: { title: string; party: Party }) {
  return (
    <div>
      <h2 className="mb-1 text-xs font-medium text-ink-faint">{title}</h2>
      <p className="font-medium">{party.name || "Not set"}</p>
      <p className="text-ink-soft">{[party.address1, party.address2, [party.city, party.pincode].filter(Boolean).join(" "), stateName(party.stateCode)].filter(Boolean).join(", ")}</p>
      {party.gstin && <p className="mt-1">GSTIN {party.gstin}</p>}
      {(party.phone || party.email) && <p className="mt-1 text-ink-soft">{[party.phone, party.email].filter(Boolean).join(", ")}</p>}
    </div>
  );
}
