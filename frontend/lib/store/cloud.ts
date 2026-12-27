import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_SETTINGS, issueProblems, paymentProblem, RuleError } from "../domain/documents";
import type { DocType, InvoiceDoc, Payment, Settings, Workspace } from "../domain/types";
import type { IssueItem, Store } from "./types";

const PAGE = 1000;
const STALE_AFTER = 5 * 60_000;

export interface AuditEntry { id: number; at: string; action: string; number: string | null; amount: number | null }

/** Keeps the workspace in the signed-in user's Supabase account. Rules run in the database. */
export class CloudStore implements Store {
  readonly kind = "cloud";
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T = void>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error) throw toError(error);
    return data as T;
  }

  /** Supabase returns at most 1000 rows per request. */
  private async all<T>(table: string): Promise<T[]> {
    const rows: T[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await this.db.from(table).select("data").order("id").range(from, from + PAGE - 1);
      if (error) throw toError(error);
      rows.push(...data.map((r) => r.data as T));
      if (data.length < PAGE) return rows;
    }
  }

  async load(): Promise<Workspace> {
    const [ws, documents, payments, customers, products] = await Promise.all([
      this.db.from("workspaces").select("settings, counters").maybeSingle(),
      this.all<InvoiceDoc>("documents"), this.all<Payment>("payments"),
      this.all<Workspace["customers"][number]>("customers"), this.all<Workspace["products"][number]>("products"),
    ]);
    if (ws.error) throw toError(ws.error);
    return {
      settings: { ...DEFAULT_SETTINGS, ...(ws.data?.settings as Settings | undefined) },
      counters: ws.data?.counters ?? {}, documents, payments, customers, products,
    };
  }

  saveSettings(settings: Settings) { return this.rpc("save_settings", { p_settings: settings }); }

  private async put(table: string, rows: { id: string }[]) {
    if (!rows.length) return;
    const { error } = await this.db.from(table).upsert(rows.map((r) => ({ id: r.id, data: r })), { onConflict: "user_id,id" });
    if (error) throw toError(error);
  }
  private async remove(table: string, id: string) {
    const { error } = await this.db.from(table).delete().eq("id", id);
    if (error) throw toError(error);
  }
  putCustomer(c: Workspace["customers"][number]) { return this.put("customers", [c]); }
  deleteCustomer(id: string) { return this.remove("customers", id); }
  putProducts(p: Workspace["products"]) { return this.put("products", p); }
  deleteProduct(id: string) { return this.remove("products", id); }

  saveDraft(doc: InvoiceDoc) { return this.rpc("save_draft", { p_doc: doc }); }
  deleteDraft(id: string) { return this.rpc("delete_draft", { p_id: id }); }
  async issue(items: IssueItem[]) {
    for (const { doc } of items) {
      const [problem] = issueProblems(doc);
      if (problem) throw new RuleError(`${doc.orderRef ? `${doc.orderRef}: ` : ""}${problem}`);
    }
    return this.rpc<InvoiceDoc[]>("issue_documents", { p_items: items });
  }
  cancel(id: string, reason: string) { return this.rpc("cancel_document", { p_id: id, p_reason: reason }); }
  setQuoteStatus(id: string, status: string) { return this.rpc("set_quote_status", { p_id: id, p_status: status }); }
  async addPayment(payment: Payment) {
    // The database knows the balance; the rest is checked here as LocalStore does.
    const problem = paymentProblem(payment, { due: Infinity, paid: Infinity, credited: 0 });
    if (problem) throw new RuleError(problem);
    return this.rpc("add_payment", { p_payment: payment });
  }
  deletePayment(id: string) { return this.rpc("delete_payment", { p_id: id }); }
  setNextNumber(type: DocType, prefix: string, next: number) {
    return this.rpc("set_next_number", { p_type: type, p_prefix: prefix, p_next: next });
  }
  restore(w: Workspace) { return this.rpc("restore_workspace", { p_workspace: w }); }
  erase() { return this.rpc("erase_workspace"); }

  /** The latest entries of the log that the database keeps. */
  async activity(): Promise<AuditEntry[]> {
    const { data, error } = await this.db.from("audit_log").select("id, at, action, number, amount").order("id", { ascending: false }).limit(100);
    if (error) throw toError(error);
    return data;
  }

  /** Deletes the user and, with it, every record. */
  async deleteAccount(): Promise<void> {
    await this.rpc("delete_account");
    // The session is gone on the server; this clears it here, by hand if the connection just dropped.
    const { error } = await this.db.auth.signOut({ scope: "local" });
    if (error && typeof document !== "undefined") {
      for (const c of document.cookie.split("; ")) if (c.startsWith("sb-")) document.cookie = `${c.split("=")[0]}=; path=/; max-age=0`;
    }
  }

  subscribe(onChange: () => void) {
    // Another device may have changed the account while this tab was in the background.
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < STALE_AFTER) return;
      last = Date.now();
      onChange();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }
}

/** P0001 is raised by our own functions with a message meant for the user. */
function toError(e: { code?: string; message: string }): Error {
  if (e.code === "P0001") return new RuleError(e.message);
  if (e.code === "23505") return new RuleError("This order already has an invoice or a draft.");
  if (e.code === "42P01" || e.code === "PGRST202" || e.code === "PGRST205") {
    return new RuleError("Cloud storage is not set up on this server yet. The database migration has not been run.");
  }
  return new Error(e.message);
}
