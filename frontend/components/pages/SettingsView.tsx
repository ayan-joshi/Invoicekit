"use client";

import { Plus, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { AccountCard, DataCard } from "@/components/settings/DataCards";
import { NumberingCard } from "@/components/settings/NumberingCard";
import { Button } from "@/components/ui/Button";
import { Checkbox, Input, RateSelect, StateSelect, Textarea } from "@/components/ui/fields";
import { Card, Notice, PageHeader } from "@/components/ui/misc";
import { errorMessage, useToast } from "@/components/ui/toast";
import { useWorkspace } from "@/components/workspace";
import { today } from "@/lib/domain/dates";
import { hsnProblem, sellerProblems } from "@/lib/domain/documents";
import { gstinProblem } from "@/lib/domain/gstin";
import { taxRuleProblems } from "@/lib/domain/tax";
import type { Seller, Settings, TaxRule } from "@/lib/domain/types";

export function SettingsView() {
  const { data, saveSettings } = useWorkspace();
  const toast = useToast();
  // Null until edited, so changes made elsewhere still show.
  const [edited, setEdited] = useState<Settings | null>(null);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const logoInput = useRef<HTMLInputElement>(null);

  const s = edited ?? data.settings;
  const set = (change: Partial<Settings>) => setEdited({ ...s, ...change });
  const seller = (change: Partial<Seller>) => set({ seller: { ...s.seller, ...change } });
  const all = sellerProblems(s.seller);
  // Format mistakes show at once, missing fields only after saving.
  const err = (k: keyof Seller) => (show || s.seller[k] ? all[k] : undefined);
  const ruleErrors = taxRuleProblems(s.taxRules);
  const hsnError = hsnProblem(s.defaultHsn);

  async function save() {
    setShow(true);
    if (Object.keys(all).length || Object.keys(ruleErrors).length || hsnError) { setFailure("Fix the marked fields to save."); return; }
    setBusy(true); setFailure(null);
    try { await saveSettings(s); setEdited(null); toast("Settings saved"); } catch (e) { setFailure(errorMessage(e)); } finally { setBusy(false); }
  }

  async function pickLogo(f: File) {
    try { set({ logo: await shrinkLogo(f) }); setFailure(null); } catch { setFailure("This image could not be read. Use a PNG or JPEG."); }
  }
  const rule = (i: number, change: Partial<TaxRule>) => set({ taxRules: s.taxRules.map((r, j) => (j === i ? { ...r, ...change } : r)) });

  return (
    <>
      <PageHeader title="Settings" description="Changes apply to new documents. Issued ones keep the details they were issued with." />
      <div className="max-w-3xl space-y-5">
        <Card title="Business details">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Business name" required maxLength={200} value={s.seller.name} error={err("name")} onChange={(e) => seller({ name: e.target.value })} />
            <Input label="GSTIN" required maxLength={15} value={s.seller.gstin} error={err("gstin")}
              onChange={(e) => { const gstin = e.target.value.toUpperCase().replace(/\s/g, ""); seller({ gstin, ...(gstinProblem(gstin) === null && { stateCode: gstin.slice(0, 2) }) }); }} />
            <Textarea label="Registered address" required className="sm:col-span-2" maxLength={500} value={s.seller.address} error={err("address")} onChange={(e) => seller({ address: e.target.value })} />
            <StateSelect label="State" required value={s.seller.stateCode} error={err("stateCode")} onChange={(stateCode) => seller({ stateCode })} />
            <Input label="Phone" type="tel" maxLength={30} value={s.seller.phone} onChange={(e) => seller({ phone: e.target.value })} />
            <Input label="Email" type="email" maxLength={200} value={s.seller.email} error={err("email")} onChange={(e) => seller({ email: e.target.value })} />
            <Input label="Website" maxLength={200} value={s.seller.website} onChange={(e) => seller({ website: e.target.value })} />
            <Input label="Shipped from" hint="If different from the registered address" maxLength={300} value={s.seller.shippedFrom} onChange={(e) => seller({ shippedFrom: e.target.value })} />
            <Input label="Transport" placeholder="Courier" maxLength={100} value={s.seller.transportMode} onChange={(e) => seller({ transportMode: e.target.value })} />
          </div>
        </Card>

        <Card title="Branding">
          <div className="flex flex-wrap items-center gap-5">
            {s.logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- a data URL has nothing to optimise
              <img src={s.logo} alt="Your logo" className="h-16 max-w-[180px] rounded-lg border border-line object-contain p-2" />
            ) : <div className="grid h-16 w-32 place-items-center rounded-lg border border-dashed border-line text-xs text-ink-faint">No logo</div>}
            <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-label="Logo file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void pickLogo(f); }} />
            <Button variant="secondary" onClick={() => logoInput.current?.click()}><Upload className="h-4 w-4" aria-hidden /> {s.logo ? "Replace logo" : "Upload logo"}</Button>
            {s.logo && <Button variant="ghost" onClick={() => set({ logo: null })}>Remove</Button>}
            <label className="flex items-center gap-3 text-sm font-medium">Accent colour <input type="color" value={s.accentColor} onChange={(e) => set({ accentColor: e.target.value })} className="h-11 w-14 cursor-pointer rounded border border-line bg-white p-1" /></label>
          </div>
        </Card>

        <div id="tax" className="scroll-mt-6">
          <Card title="GST rates by date" description="The order date picks the rate. Products with their own rate ignore these rules.">
            <ul className="space-y-3">
              {s.taxRules.map((r, i) => (
                <li key={i}>
                  <div className="grid grid-cols-[1fr_1fr] items-end gap-3 sm:grid-cols-[1fr_1fr_120px_auto]">
                    <Input label="From" type="date" value={r.from} onChange={(e) => rule(i, { from: e.target.value })} />
                    <Input label="To (empty = ongoing)" type="date" value={r.to ?? ""} onChange={(e) => rule(i, { to: e.target.value || null })} />
                    <RateSelect label="GST" value={r.rateBp} onChange={(bp) => rule(i, { rateBp: bp ?? 0 })} />
                    <Button variant="ghost" aria-label={`Remove rule ${i + 1}`} onClick={() => set({ taxRules: s.taxRules.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" aria-hidden /></Button>
                  </div>
                  {ruleErrors[i] && (show || r.from) && <p className="mt-1 text-xs text-red-700">{ruleErrors[i]}</p>}
                </li>
              ))}
            </ul>
            {s.taxRules.length === 0 && <p className="text-sm text-ink-soft">Add the rate your products are sold at. If it changed, add one rule per period.</p>}
            <Button variant="secondary" className="mt-4" onClick={() => set({ taxRules: [...s.taxRules, { from: s.taxRules.length ? "" : `${Number(today().slice(0, 4)) - 1}-04-01`, to: null, rateBp: 1800 }] })}><Plus className="h-4 w-4" aria-hidden /> Add rate</Button>
            <div className="mt-5 grid gap-4 border-t border-line pt-5 sm:grid-cols-2">
              <Input label="Default HSN/SAC" inputMode="numeric" maxLength={8} hint="Used when a product has none" value={s.defaultHsn} error={hsnError} onChange={(e) => set({ defaultHsn: e.target.value.replace(/\D/g, "") })} />
              <Input label="LUT number for exports" maxLength={50} hint="With an LUT, exports carry no IGST" value={s.seller.lutNumber} onChange={(e) => seller({ lutNumber: e.target.value })} />
            </div>
          </Card>
        </div>

        <Card title="Payment and defaults">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="UPI ID" placeholder="name@bank" maxLength={100} hint="Adds a pay-by-UPI QR code to unpaid invoices" value={s.seller.upiId} error={err("upiId")} onChange={(e) => seller({ upiId: e.target.value.trim() })} />
            <Input label="Payment terms (days)" type="number" min={0} max={365} value={s.paymentTermsDays} onChange={(e) => set({ paymentTermsDays: Math.min(365, Math.max(0, Math.trunc(Number(e.target.value)) || 0)) })} />
            <Textarea label="Bank details" className="sm:col-span-2" maxLength={500} placeholder={"Account name, number\nBank, IFSC"} value={s.seller.bankDetails} onChange={(e) => seller({ bankDetails: e.target.value })} />
            <Textarea label="Default note" maxLength={1000} value={s.defaultNotes} onChange={(e) => set({ defaultNotes: e.target.value })} />
            <Textarea label="Default terms" maxLength={2000} value={s.defaultTerms} onChange={(e) => set({ defaultTerms: e.target.value })} />
            <Checkbox label="My prices include GST" hint="For documents you write by hand" checked={s.pricesIncludeTax} onChange={(e) => set({ pricesIncludeTax: e.target.checked })} />
          </div>
        </Card>

        <NumberingCard prefixes={s.prefixes} onChange={(prefixes) => set({ prefixes })} unsaved={edited !== null} />

        {(edited || failure) && (
          <div className="sticky bottom-16 z-10 space-y-3 rounded-xl border border-line bg-white p-4 shadow-lg lg:bottom-4">
            {failure && <Notice tone="error">{failure}</Notice>}
            <div className="flex items-center justify-end gap-2">
              <span className="mr-auto text-sm text-ink-soft">Unsaved changes</span>
              <Button variant="ghost" onClick={() => { setEdited(null); setFailure(null); setShow(false); }}>Discard</Button>
              <Button loading={busy} onClick={save}>Save settings</Button>
            </div>
          </div>
        )}

        <AccountCard />
        <DataCard />
      </div>
    </>
  );
}

/** Fits the logo in 600x300 and re-encodes it as PNG, which also strips metadata. */
async function shrinkLogo(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 600 / bitmap.width, 300 / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}
