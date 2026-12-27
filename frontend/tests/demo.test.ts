import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { parseBackup, toBackup } from "@/lib/domain/backup";
import { balancesByInvoice, displayStatus } from "@/lib/domain/documents";
import { DEMO_DB, seedDemo } from "@/lib/demo";
import { LocalStore } from "@/lib/store/local";

describe("demo", () => {
  it("is a consistent workspace that shows every kind of record, apart from real ones", async () => {
    const factory = new IDBFactory();
    const demo = new LocalStore(factory, DEMO_DB);
    await seedDemo(demo);
    const w = await demo.load();
    expect(parseBackup(toBackup(w))).toEqual(w);
    const balances = balancesByInvoice(w.documents, w.payments);
    const seen = new Set(w.documents.filter((d) => d.type === "invoice").map((d) => displayStatus(d, balances.get(d.id))));
    expect([...seen].sort()).toEqual(expect.arrayContaining(["draft", "overdue", "paid", "partial", "unpaid"]));
    expect(new Set(w.documents.map((d) => d.type)).size).toBe(3);
    expect((await new LocalStore(factory).load()).documents).toEqual([]);
  });
});
