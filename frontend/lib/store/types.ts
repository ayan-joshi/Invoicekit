import type { Customer, DocStatus, DocType, InvoiceDoc, Payment, Product, Settings, Workspace } from "../domain/types";

export interface IssueItem {
  doc: InvoiceDoc;
  /** Recorded in the same transaction, e.g. for orders already paid in Shopify. */
  payment?: Payment;
}

/**
 * Where a workspace lives. LocalStore keeps it in this browser, CloudStore in the signed-in
 * user's account. Both guarantee, atomically:
 *  - numbers are consecutive and never reused, even after cancellation;
 *  - issued documents never change except through cancel / quote status;
 *  - one live invoice per source order;
 *  - credits and payments never exceed the invoice.
 */
export interface Store {
  readonly kind: "local" | "cloud";
  /** Holds the invented records of the demo. */
  readonly demo?: boolean;
  load(): Promise<Workspace>;
  saveSettings(settings: Settings): Promise<void>;
  putCustomer(customer: Customer): Promise<void>;
  deleteCustomer(id: string): Promise<void>;
  putProducts(products: Product[]): Promise<void>;
  deleteProduct(id: string): Promise<void>;
  saveDraft(doc: InvoiceDoc): Promise<void>;
  deleteDraft(id: string): Promise<void>;
  /** All or nothing. Prefixes come from the saved settings. */
  issue(items: IssueItem[]): Promise<InvoiceDoc[]>;
  cancel(id: string, reason: string): Promise<void>;
  setQuoteStatus(id: string, status: Extract<DocStatus, "issued" | "accepted" | "declined">): Promise<void>;
  addPayment(payment: Payment): Promise<void>;
  deletePayment(id: string): Promise<void>;
  /** Continue a series from another system. Cannot go back over used numbers. */
  setNextNumber(type: DocType, resolvedPrefix: string, next: number): Promise<void>;
  /** Only into a workspace without documents. */
  restore(workspace: Workspace): Promise<void>;
  erase(): Promise<void>;
  /** Calls back when another tab changed the data. Returns an unsubscribe function. */
  subscribe(onChange: () => void): () => void;
}
