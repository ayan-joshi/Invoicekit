import { isContainedIn } from "../domain/backup";
import {
  balanceOf, creditProblem, DEFAULT_SETTINGS, formatNumber, issueProblems, numberProblem, paymentProblem, resolvePrefix, RuleError,
} from "../domain/documents";
import type { DocType, InvoiceDoc, Payment, SeriesCounters, Settings, Workspace } from "../domain/types";
import { DEMO_DB } from "../demo";
import type { IssueItem, Store } from "./types";

const DB_NAME = "invoicekit";
const STORES = ["meta", "documents", "payments", "customers", "products"] as const;
type StoreName = (typeof STORES)[number];

function open(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("meta");
      const docs = db.createObjectStore("documents", { keyPath: "id" });
      // Drafts have a null number, which IndexedDB leaves out of the index.
      docs.createIndex("number", ["type", "number"], { unique: true });
      docs.createIndex("sourceKey", "sourceKey");
      docs.createIndex("refId", "refId");
      db.createObjectStore("payments", { keyPath: "id" }).createIndex("documentId", "documentId");
      db.createObjectStore("customers", { keyPath: "id" });
      db.createObjectStore("products", { keyPath: "id" });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(new RuleError("This browser is blocking local storage, so InvoiceKit cannot save data. Private windows often do this."));
    req.onblocked = () => reject(new RuleError("Close other InvoiceKit tabs and reload."));
  });
}

const result = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** Keeps the workspace in this browser's IndexedDB. */
export class LocalStore implements Store {
  readonly kind = "local";
  private db: Promise<IDBDatabase> | null = null;
  private channel: BroadcastChannel | null = null;

  constructor(private readonly factory: IDBFactory = indexedDB, private readonly name = DB_NAME) {}

  get demo() { return this.name === DEMO_DB; }

  /** Runs `work` in one transaction: it commits as a whole, or on any throw not at all. */
  private async tx<T>(mode: IDBTransactionMode, work: (s: (n: StoreName) => IDBObjectStore) => Promise<T>): Promise<T> {
    this.db ??= open(this.factory, this.name).catch((e) => { this.db = null; throw e; });
    const t = (await this.db).transaction(STORES, mode);
    const done = new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onabort = () => reject(t.error?.name === "QuotaExceededError"
        ? new RuleError("This browser is out of storage space. Nothing was saved.")
        : t.error ?? new Error("Transaction aborted"));
    });
    let value: T;
    try {
      value = await work((n) => t.objectStore(n));
    } catch (e) {
      done.catch(() => {});
      try { t.abort(); } catch { /* already aborted by the failed request */ }
      throw e;
    }
    await done;
    // `false` means the work found nothing to change.
    if (mode === "readwrite" && (value as unknown) !== false) this.channel?.postMessage("changed");
    return value;
  }

  load(): Promise<Workspace> {
    return this.tx("readonly", (s) => this.read(s));
  }

  private async read(s: (n: StoreName) => IDBObjectStore): Promise<Workspace> {
      const [settings, counters, documents, payments, customers, products] = await Promise.all([
        result(s("meta").get("settings")), result(s("meta").get("counters")),
        result(s("documents").getAll()), result(s("payments").getAll()),
        result(s("customers").getAll()), result(s("products").getAll()),
      ]);
      return { settings: { ...DEFAULT_SETTINGS, ...settings }, counters: counters ?? {}, documents, payments, customers, products };
  }

  async saveSettings(settings: Settings) {
    await this.tx("readwrite", (s) => result(s("meta").put(settings, "settings")));
  }
  async putCustomer(c: Workspace["customers"][number]) {
    await this.tx("readwrite", (s) => result(s("customers").put(c)));
  }
  async deleteCustomer(id: string) {
    await this.tx("readwrite", (s) => result(s("customers").delete(id)));
  }
  async putProducts(products: Workspace["products"]) {
    await this.tx("readwrite", async (s) => { for (const p of products) await result(s("products").put(p)); });
  }
  async deleteProduct(id: string) {
    await this.tx("readwrite", (s) => result(s("products").delete(id)));
  }

  async saveDraft(doc: InvoiceDoc) {
    await this.tx("readwrite", async (s) => {
      const current: InvoiceDoc | undefined = await result(s("documents").get(doc.id));
      if (current && current.status !== "draft") throw new RuleError(`${current.number} has already been issued and cannot be edited.`);
      await this.checkOrder(s, doc);
      await result(s("documents").put({ ...doc, status: "draft", number: null }));
    });
  }

  async deleteDraft(id: string) {
    await this.tx("readwrite", async (s) => {
      const current: InvoiceDoc | undefined = await result(s("documents").get(id));
      if (current && current.status !== "draft") throw new RuleError("Issued documents cannot be deleted. Cancel it instead.");
      await result(s("documents").delete(id));
    });
  }

  issue(items: IssueItem[]): Promise<InvoiceDoc[]> {
    return this.tx("readwrite", async (s) => {
      const settings: Settings = { ...DEFAULT_SETTINGS, ...(await result(s("meta").get("settings"))) };
      const counters: SeriesCounters = (await result(s("meta").get("counters"))) ?? {};
      const issued: InvoiceDoc[] = [];
      for (const { doc, payment } of items) {
        const problems = issueProblems(doc);
        if (problems.length) throw new RuleError(`${doc.orderRef ? `${doc.orderRef}: ` : ""}${problems[0]}`);
        const current: InvoiceDoc | undefined = await result(s("documents").get(doc.id));
        if (current && current.status !== "draft") throw new RuleError(`Already issued as ${current.number}.`);
        await this.checkOrder(s, doc);
        if (doc.type === "credit_note") await this.checkCredit(s, doc);

        const prefix = resolvePrefix(settings.prefixes[doc.type], doc.date);
        const key = `${doc.type}:${prefix}`;
        const n = counters[key] ?? 1;
        const number = formatNumber(prefix, n);
        const bad = numberProblem(number);
        if (bad) throw new RuleError(bad);
        const clash = await result(s("documents").index("number").get([doc.type, number]));
        if (clash) throw new RuleError(`${number} is already used. Set the next number in Settings.`);
        counters[key] = n + 1;

        const final: InvoiceDoc = { ...doc, status: "issued", number, updatedAt: new Date().toISOString() };
        await result(s("documents").put(final));
        if (payment) {
          const bad = paymentProblem(payment, { credited: 0, paid: 0, due: final.totals.total });
          if (bad || payment.documentId !== final.id) throw new RuleError(bad ?? "Payment belongs to another invoice.");
          await result(s("payments").put(payment));
        }
        issued.push(final);
      }
      await result(s("meta").put(counters, "counters"));
      return issued;
    });
  }

  private async checkOrder(s: (n: StoreName) => IDBObjectStore, doc: InvoiceDoc) {
    if (!doc.sourceKey) return;
    const same: InvoiceDoc[] = await result(s("documents").index("sourceKey").getAll(doc.sourceKey));
    const live = same.find((d) => d.status !== "cancelled" && d.id !== doc.id);
    if (live) throw new RuleError(`Order ${doc.orderRef} already has invoice ${live.number ?? "(draft)"}.`);
  }

  private async checkCredit(s: (n: StoreName) => IDBObjectStore, note: InvoiceDoc) {
    const invoice: InvoiceDoc | undefined = await result(s("documents").get(note.refId!));
    if (!invoice || invoice.type !== "invoice" || invoice.status !== "issued") throw new RuleError("The invoice is no longer open for credit.");
    const related: InvoiceDoc[] = await result(s("documents").index("refId").getAll(invoice.id));
    const problem = creditProblem(note, invoice, related);
    if (problem) throw new RuleError(problem);
  }

  async cancel(id: string, reason: string) {
    await this.tx("readwrite", async (s) => {
      const doc: InvoiceDoc | undefined = await result(s("documents").get(id));
      if (!doc || doc.status === "draft" || doc.status === "cancelled") throw new RuleError("Only issued documents can be cancelled.");
      if (!reason.trim()) throw new RuleError("Enter a reason.");
      const related: InvoiceDoc[] = await result(s("documents").index("refId").getAll(id));
      if (related.some((d) => d.type === "credit_note" && d.status === "issued")) throw new RuleError("Cancel its credit notes first.");
      const payments: Payment[] = await result(s("payments").index("documentId").getAll(id));
      if (balanceOf(doc, [], payments).paid !== 0) throw new RuleError("Payments are recorded on this invoice. Remove or refund them first, or issue a credit note.");
      await result(s("documents").put({ ...doc, status: "cancelled", cancelReason: reason, updatedAt: new Date().toISOString() }));
    });
  }

  async setQuoteStatus(id: string, status: "issued" | "accepted" | "declined") {
    await this.tx("readwrite", async (s) => {
      const doc: InvoiceDoc | undefined = await result(s("documents").get(id));
      if (!doc || doc.type !== "quote" || doc.status === "draft" || doc.status === "cancelled") throw new RuleError("Only a sent quote can be updated.");
      await result(s("documents").put({ ...doc, status, updatedAt: new Date().toISOString() }));
    });
  }

  async addPayment(payment: Payment) {
    await this.tx("readwrite", async (s) => {
      const doc: InvoiceDoc | undefined = await result(s("documents").get(payment.documentId));
      if (!doc || doc.type !== "invoice" || doc.status !== "issued") throw new RuleError("Payments can only be added to issued invoices.");
      if (await result(s("payments").get(payment.id))) return; // a retried click
      const related: InvoiceDoc[] = await result(s("documents").index("refId").getAll(doc.id));
      const payments: Payment[] = await result(s("payments").index("documentId").getAll(doc.id));
      const bad = paymentProblem(payment, balanceOf(doc, related, payments));
      if (bad) throw new RuleError(bad);
      await result(s("payments").put(payment));
    });
  }

  async deletePayment(id: string) {
    await this.tx("readwrite", async (s) => {
      const payment: Payment | undefined = await result(s("payments").get(id));
      if (!payment) return;
      const rest: Payment[] = (await result(s("payments").index("documentId").getAll(payment.documentId))).filter((p: Payment) => p.id !== id);
      const paid = rest.reduce((a, p) => a + (p.kind === "refund" ? -p.amount : p.amount), 0);
      if (paid < 0) throw new RuleError("Remove the refund first.");
      await result(s("payments").delete(id));
    });
  }

  async setNextNumber(type: DocType, prefix: string, next: number) {
    await this.tx("readwrite", async (s) => {
      if (!Number.isInteger(next) || next < 1) throw new RuleError("Enter a whole number from 1.");
      const bad = numberProblem(formatNumber(prefix, next));
      if (bad) throw new RuleError(bad);
      const docs: InvoiceDoc[] = await result(s("documents").getAll());
      const used = highestUsed(docs, type, prefix);
      if (next <= used) throw new RuleError(`${formatNumber(prefix, used)} is already used. Enter ${used + 1} or higher.`);
      const counters: SeriesCounters = (await result(s("meta").get("counters"))) ?? {};
      await result(s("meta").put({ ...counters, [`${type}:${prefix}`]: next }, "counters"));
    });
  }

  async restore(w: Workspace) {
    await this.tx("readwrite", async (s) => {
      if (await result(s("documents").count())) throw new RuleError("Restore needs an empty workspace. This one already has documents.");
      for (const name of ["payments", "customers", "products"] as const) await result(s(name).clear());
      await result(s("meta").put(w.settings, "settings"));
      await result(s("meta").put(w.counters, "counters"));
      for (const name of ["documents", "payments", "customers", "products"] as const) {
        for (const row of w[name]) await result(s(name).put(row));
      }
    });
  }

  /** Takes over settings from InvoiceKit 1.x, unless this workspace has settings or numbering of its own. */
  async adopt(old: Pick<Workspace, "settings" | "counters">): Promise<boolean> {
    return this.tx("readwrite", async (s) => {
      if (await result(s("meta").count()) || await result(s("documents").count())) return false;
      await result(s("meta").put(old.settings, "settings"));
      await result(s("meta").put(old.counters, "counters"));
      return true;
    });
  }

  async erase() {
    await this.tx("readwrite", async (s) => { for (const n of STORES) await result(s(n).clear()); });
  }

  /** Erases only if `kept` already holds everything here. Checked in the same transaction, so nothing can slip in between. */
  async eraseIfContainedIn(kept: Workspace): Promise<boolean> {
    return this.tx("readwrite", async (s) => {
      if (!isContainedIn(await this.read(s), kept)) return false;
      for (const n of STORES) await result(s(n).clear());
      return true;
    });
  }

  subscribe(onChange: () => void) {
    if (typeof BroadcastChannel === "undefined") return () => {};
    const channel = new BroadcastChannel(this.name);
    channel.onmessage = onChange;
    this.channel = channel;
    return () => { channel.close(); if (this.channel === channel) this.channel = null; };
  }
}

export function highestUsed(docs: InvoiceDoc[], type: DocType, prefix: string): number {
  let max = 0;
  for (const d of docs) {
    if (d.type !== type || !d.number?.startsWith(prefix)) continue;
    const rest = d.number.slice(prefix.length);
    if (/^\d+$/.test(rest)) max = Math.max(max, Number(rest));
  }
  return max;
}
