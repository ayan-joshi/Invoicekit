"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { formatNumber, resolvePrefix, balancesByInvoice } from "@/lib/domain/documents";
import type { Balance } from "@/lib/domain/documents";
import type { Customer, InvoiceDoc, Payment, Product, Settings, Workspace } from "@/lib/domain/types";
import { DEMO_DB, isDemo } from "@/lib/demo";
import { CloudStore } from "@/lib/store/cloud";
import { readLegacySettings } from "@/lib/store/legacy";
import { LocalStore } from "@/lib/store/local";
import type { IssueItem, Store } from "@/lib/store/types";
import { accountsEnabled, supabase } from "@/lib/supabase";
import { Loading, Notice } from "./ui/misc";
import { Button } from "./ui/Button";
import { errorMessage } from "./ui/toast";

interface WorkspaceApi {
  data: Workspace;
  balances: Map<string, Balance>;
  store: Store;
  email: string | null;
  saveSettings(s: Settings): Promise<void>;
  putCustomer(c: Customer): Promise<void>;
  deleteCustomer(id: string): Promise<void>;
  putProducts(p: Product[]): Promise<void>;
  deleteProduct(id: string): Promise<void>;
  saveDraft(d: InvoiceDoc): Promise<void>;
  deleteDraft(id: string): Promise<void>;
  issue(items: IssueItem[]): Promise<InvoiceDoc[]>;
  cancel(id: string, reason: string): Promise<void>;
  setQuoteStatus(id: string, status: "issued" | "accepted" | "declined"): Promise<void>;
  addPayment(p: Payment): Promise<void>;
  deletePayment(id: string): Promise<void>;
  /** Re-reads everything from the store. */
  reload(): Promise<void>;
}

const Context = createContext<WorkspaceApi | null>(null);

export function useWorkspace(): WorkspaceApi {
  const w = useContext(Context);
  if (!w) throw new Error("useWorkspace outside WorkspaceProvider");
  return w;
}

const upsert = <T extends { id: string }>(list: T[], items: T[]): T[] => {
  const incoming = new Map(items.map((i) => [i.id, i]));
  const kept = list.map((x) => { const n = incoming.get(x.id); incoming.delete(x.id); return n ?? x; });
  return [...kept, ...incoming.values()];
};
const without = <T extends { id: string }>(list: T[], id: string) => list.filter((x) => x.id !== id);

/** Completed saves per store, to notice a load that started before one of them. */
const writes = new WeakMap<Store, number>();

async function loadLocal(store: LocalStore): Promise<Workspace> {
  const data = await store.load();
  if (store.demo || data.settings.seller.name || data.documents.length) return data;
  const legacy = readLegacySettings(localStorage);
  if (!legacy) return data;
  return (await store.adopt(legacy)) ? store.load() : data;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<{ store: Store; email: string | null } | null>(null);
  const [data, setData] = useState<Workspace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const userId = useRef<string | null | undefined>(undefined);

  // Choose the store: the account when signed in, otherwise this browser.
  useEffect(() => {
    const choose = (user: { id: string; email?: string } | null) => {
      if (userId.current === (user?.id ?? null)) return;
      userId.current = user?.id ?? null;
      setData(null);
      setSession({ store: user ? new CloudStore(supabase()) : isDemo() ? new LocalStore(indexedDB, DEMO_DB) : new LocalStore(), email: user?.email ?? null });
    };
    if (!accountsEnabled || isDemo()) { choose(null); return; }
    const { data: sub } = supabase().auth.onAuthStateChange((_event, s) => choose(s?.user ?? null));
    return () => sub.subscription.unsubscribe();
  }, []);

  const store = session?.store ?? null;
  /** `live` turns false when the user signs in or out before the answer arrives. */
  const load = useCallback((live: () => boolean = () => true): Promise<void> => {
    if (!store) return Promise.resolve();
    /** Reads again if something was saved meanwhile, so an older snapshot never replaces newer data. */
    const read = async (): Promise<Workspace> => {
      const before = writes.get(store);
      const w = store instanceof LocalStore ? await loadLocal(store) : await store.load();
      return before === writes.get(store) ? w : read();
    };
    return read().then(
      (w) => { if (live()) { setData(w); setError(null); } },
      (e) => { if (live()) setError(errorMessage(e)); },
    );
  }, [store]);

  useEffect(() => {
    if (!store) return;
    let current = true;
    const refresh = () => void load(() => current);
    refresh();
    const stop = store.subscribe(refresh);
    return () => { current = false; stop(); };
  }, [store, load]);

  /** Saves first, then shows the change. A failure re-reads, since another tab may have won. */
  const run = useCallback(async <T,>(target: Store, op: Promise<T>, patch: (d: Workspace, result: T) => Partial<Workspace>): Promise<T> => {
    try {
      const r = await op;
      writes.set(target, (writes.get(target) ?? 0) + 1);
      setData((d) => d && { ...d, ...patch(d, r) });
      return r;
    } catch (e) {
      void load();
      throw e;
    }
  }, [load]);

  const api = useMemo<WorkspaceApi | null>(() => {
    if (!store || !data) return null;
    const editDoc = (id: string, change: Partial<InvoiceDoc>) => (d: Workspace) => ({ documents: d.documents.map((x) => (x.id === id ? { ...x, ...change } : x)) });
    return {
      data, store, email: session?.email ?? null, reload: () => load(),
      balances: balancesByInvoice(data.documents, data.payments),
      saveSettings: (s) => run(store, store.saveSettings(s), () => ({ settings: s })),
      putCustomer: (c) => run(store, store.putCustomer(c), (d) => ({ customers: upsert(d.customers, [c]) })),
      deleteCustomer: (id) => run(store, store.deleteCustomer(id), (d) => ({ customers: without(d.customers, id) })),
      putProducts: (p) => run(store, store.putProducts(p), (d) => ({ products: upsert(d.products, p) })),
      deleteProduct: (id) => run(store, store.deleteProduct(id), (d) => ({ products: without(d.products, id) })),
      saveDraft: (doc) => run(store, store.saveDraft(doc), (d) => ({ documents: upsert(d.documents, [doc]) })),
      deleteDraft: (id) => run(store, store.deleteDraft(id), (d) => ({ documents: without(d.documents, id) })),
      issue: (items) => run(store, store.issue(items), (d, docs) => {
        const counters = { ...d.counters };
        for (const doc of docs) {
          const prefix = resolvePrefix(d.settings.prefixes[doc.type], doc.date);
          const key = `${doc.type}:${prefix}`;
          counters[key] = Math.max(counters[key] ?? 1, Number(doc.number!.slice(prefix.length)) + 1);
        }
        return { counters, documents: upsert(d.documents, docs), payments: upsert(d.payments, items.flatMap((i) => i.payment ?? [])) };
      }),
      cancel: (id, reason) => run(store, store.cancel(id, reason), editDoc(id, { status: "cancelled", cancelReason: reason })),
      setQuoteStatus: (id, status) => run(store, store.setQuoteStatus(id, status), editDoc(id, { status })),
      addPayment: (p) => run(store, store.addPayment(p), (d) => ({ payments: upsert(d.payments, [p]) })),
      deletePayment: (id) => run(store, store.deletePayment(id), (d) => ({ payments: without(d.payments, id) })),
    };
  }, [store, data, session, load, run]);

  if (error && !data) {
    return <div className="mx-auto max-w-lg p-6"><Notice tone="error" action={<Button size="sm" variant="secondary" onClick={() => void load()}>Retry</Button>}>{error}</Notice></div>;
  }
  if (!api) return <Loading label="Opening your workspace" />;
  return <Context.Provider value={api}>{children}</Context.Provider>;
}

/** The number the next document of this kind will get, for display only. */
export function nextNumber(d: Workspace, type: InvoiceDoc["type"], date: string): string {
  const prefix = resolvePrefix(d.settings.prefixes[type], date);
  return formatNumber(prefix, d.counters[`${type}:${prefix}`] ?? 1);
}
