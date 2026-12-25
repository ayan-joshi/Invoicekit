"use client";

import { Package, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input, MoneyInput, RateSelect } from "@/components/ui/fields";
import { Card, EmptyState, Notice, PageHeader } from "@/components/ui/misc";
import { errorMessage, useToast } from "@/components/ui/toast";
import { useWorkspace } from "@/components/workspace";
import { saveText } from "@/lib/api";
import { toCsv } from "@/lib/domain/csv";
import { hsnProblem, newId } from "@/lib/domain/documents";
import { formatMoney } from "@/lib/domain/money";
import { parseProductCsv, PRODUCT_CSV_HEAD } from "@/lib/domain/products";
import type { Product } from "@/lib/domain/types";

export function ProductsView() {
  const { data, putProducts } = useWorkspace();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ product: Product; isNew: boolean } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const q = query.trim().toLowerCase();
  const rows = data.products.filter((p) => !q || [p.name, p.sku, p.hsn].some((v) => v.toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name));

  async function importCsv(f: File) {
    setErrors([]);
    try {
      const { products, errors } = parseProductCsv(await f.text(), data.products);
      setErrors(errors);
      if (products.length) { await putProducts(products); toast(`${products.length} products saved`); }
    } catch (e) { setErrors([errorMessage(e)]); }
  }

  const actions = (
    <>
      <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" tabIndex={-1} aria-label="Product file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importCsv(f); }} />
      <Button variant="secondary" onClick={() => input.current?.click()}><Upload className="h-4 w-4" aria-hidden /> Import CSV</Button>
      <Button onClick={() => setEditing({ product: { id: newId(), name: "", sku: "", hsn: data.settings.defaultHsn, unit: "", price: 0, rateBp: null, updatedAt: "" }, isNew: true })}><Plus className="h-4 w-4" aria-hidden /> Add product</Button>
    </>
  );
  return (
    <>
      <PageHeader title="Products" description="Shopify orders are matched by SKU to pick the right HSN code and GST rate." actions={data.products.length > 0 && actions} />
      {errors.length > 0 && <div className="mb-4"><Notice tone="warning"><p className="font-medium">Some rows were left out</p><ul>{errors.slice(0, 8).map((e) => <li key={e}>{e}</li>)}{errors.length > 8 && <li>And {errors.length - 8} more.</li>}</ul></Notice></div>}
      <Card flush>
        {data.products.length === 0 ? (
          <EmptyState icon={Package} title="No products yet" action={actions}>
            Needed when your items have different HSN codes or rates.{" "}
            <button type="button" className="text-brand underline" onClick={() => saveText("products-template.csv", toCsv([PRODUCT_CSV_HEAD, ["Cotton shirt", "SHIRT-M", "6205", "5", "1050", "PCS"]]))}>Download a CSV template</button>
          </EmptyState>
        ) : (
          <>
            <div className="border-b border-line p-3"><input type="search" aria-label="Search products" placeholder="Name, SKU or HSN" value={query} onChange={(e) => setQuery(e.target.value)} className="control max-w-md" /></div>
            {rows.length === 0 ? <p className="px-5 py-10 text-center text-sm text-ink-soft">No product matches “{query}”.</p> : (
              <ul className="divide-y divide-line">
                {rows.map((p) => (
                  <li key={p.id} className="flex items-center gap-4 px-4 py-3 text-sm sm:px-5">
                    <div className="min-w-0 flex-1"><p className="truncate font-medium">{p.name}</p><p className="truncate text-xs text-ink-faint">{[p.sku || "No SKU", p.hsn ? `HSN ${p.hsn}` : "No HSN", p.rateBp === null ? "Rate by date" : `${p.rateBp / 100}% GST`].join(", ")}</p></div>
                    <span className="tabular-nums">{formatMoney(p.price)}</span>
                    <Button size="sm" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing({ product: p, isNew: false })}><Pencil className="h-4 w-4" aria-hidden /></Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Card>
      {editing && <ProductDialog {...editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function ProductDialog({ product, isNew, onClose }: { product: Product; isNew: boolean; onClose: () => void }) {
  const { data, putProducts, deleteProduct } = useWorkspace();
  const toast = useToast();
  const [p, setP] = useState(product);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const clash = p.sku ? data.products.find((x) => x.id !== p.id && x.sku.toLowerCase() === p.sku.toLowerCase()) : undefined;
  const errors = { name: p.name.trim() ? null : "Enter a name.", sku: clash ? `Used by ${clash.name}.` : null, hsn: hsnProblem(p.hsn), price: Number.isInteger(p.price) && p.price >= 0 ? null : "Check the price." };
  async function run(work: () => Promise<void>, done: string) {
    setBusy(true); setFailure(null);
    try { await work(); toast(done); onClose(); } catch (e) { setFailure(errorMessage(e)); setBusy(false); }
  }
  return (
    <Dialog title={isNew ? "Add product" : "Edit product"} onClose={onClose}
      onSubmit={() => { setShow(true); if (!Object.values(errors).some(Boolean)) void run(() => putProducts([{ ...p, updatedAt: new Date().toISOString() }]), "Product saved"); }}
      footer={<>{!isNew && <Button variant="ghost" className="sm:mr-auto" disabled={busy} onClick={() => run(() => deleteProduct(p.id), "Product removed. Issued invoices are unchanged.")}><Trash2 className="h-4 w-4" aria-hidden /> Remove</Button>}<Button variant="secondary" onClick={onClose}>Close</Button><Button type="submit" loading={busy}>Save product</Button></>}>
      {failure && <Notice tone="error">{failure}</Notice>}
      <Input label="Name" required maxLength={300} value={p.name} error={show ? errors.name : null} onChange={(e) => setP({ ...p, name: e.target.value })} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="SKU" maxLength={100} hint="Same as in Shopify" value={p.sku} error={show ? errors.sku : null} onChange={(e) => setP({ ...p, sku: e.target.value.trim() })} />
        <Input label="HSN/SAC" inputMode="numeric" maxLength={8} value={p.hsn} error={show ? errors.hsn : null} onChange={(e) => setP({ ...p, hsn: e.target.value.replace(/\D/g, "") })} />
        <MoneyInput label="Price (₹)" value={p.price} error={show ? errors.price : null} onChange={(price) => setP({ ...p, price })} />
        <Input label="Unit" placeholder="PCS" maxLength={10} value={p.unit} onChange={(e) => setP({ ...p, unit: e.target.value.toUpperCase() })} />
        <RateSelect label="GST rate" className="sm:col-span-2" emptyLabel="Use my date-based rules" hint="A fixed rate applies whatever the order date." value={p.rateBp} onChange={(rateBp) => setP({ ...p, rateBp })} />
      </div>
    </Dialog>
  );
}
