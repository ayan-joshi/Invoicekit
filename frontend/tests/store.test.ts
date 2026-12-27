import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { IDBFactory } from "fake-indexeddb";
import { beforeAll, describe, expect, it } from "vitest";
import { buildCreditNote, EMPTY_PARTY, newId } from "@/lib/domain/documents";
import type { InvoiceDoc } from "@/lib/domain/types";
import { CloudStore } from "@/lib/store/cloud";
import { LocalStore } from "@/lib/store/local";
import type { Store } from "@/lib/store/types";
import { doc, line, payment, settings } from "./factory";

// --- Supabase stand-in: the real migrations on real Postgres, as the real roles ---

let pg: PGlite;

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth; grant usage on schema auth to anon, authenticated;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  const dir = path.resolve(__dirname, "../supabase/migrations");
  for (const f of readdirSync(dir).sort()) await pg.exec(readFileSync(path.join(dir, f), "utf8"));
});

async function as<T>(user: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  return pg.transaction(async (t) => {
    await t.query("select set_config('request.jwt.claim.sub', $1, true)", [user ?? ""]);
    await t.exec(`set local role ${user ? "authenticated" : "anon"}`);
    return (await t.query<T>(sql, params)).rows;
  });
}

function client(user: string): SupabaseClient {
  const wrap = async <T>(p: Promise<T>) => p.then((data) => ({ data, error: null }), (e) => ({ data: null, error: { code: e.code, message: e.message } }));
  const json = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v) : v);
  return {
    rpc: (fn: string, args: Record<string, unknown>) => {
      const keys = Object.keys(args);
      const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`;
      return wrap(as<{ r: unknown }>(user, sql, keys.map((k) => json(args[k]))).then((r) => r[0].r));
    },
    from: (table: string) => ({
      select: (cols: string) => ({
        maybeSingle: () => wrap(as(user, `select ${cols} from public.${table}`).then((r) => r[0] ?? null)),
        order: (col: string) => ({ limit: (n: number) => wrap(as(user, `select ${cols} from public.${table} order by ${col} desc limit ${n}`)), range: (a: number, b: number) => wrap(as(user, `select ${cols} from public.${table} order by ${col} limit ${b - a + 1} offset ${a}`)) }),
      }),
      upsert: (rows: { id: string; data: unknown }[]) => wrap((async () => {
        for (const r of rows) await as(user, `insert into public.${table} (id, data) values ($1, $2) on conflict (user_id, id) do update set data = excluded.data`, [r.id, json(r.data)]);
      })()),
      delete: () => ({ eq: (_: string, id: string) => wrap(as(user, `delete from public.${table} where id = $1`, [id])) }),
    }),
    auth: { signOut: async () => ({ error: null }) },
  } as unknown as SupabaseClient;
}

async function newUser() {
  const id = newId();
  await pg.query("insert into auth.users values ($1)", [id]);
  return id;
}

const stores: [string, () => Promise<Store>][] = [
  ["local", async () => new LocalStore(new IDBFactory())],
  ["cloud", async () => new CloudStore(client(await newUser()))],
];

describe.each(stores)("%s store", (_, make) => {
  const ready = async () => { const s = await make(); await s.saveSettings(settings); return s; };
  const issue1 = async (s: Store, d = doc()) => (await s.issue([{ doc: d }]))[0];
  const note = (inv: InvoiceDoc) => buildCreditNote(inv, new Map([[inv.lines[0].id, 1]]), [], { date: "2025-10-05", reason: "Return", settings });

  it("starts empty and keeps settings", async () => {
    const s = await make();
    expect((await s.load()).documents).toEqual([]);
    await s.saveSettings(settings);
    expect((await s.load()).settings.seller.name).toBe("Aryan Traders");
  });

  it("numbers a batch consecutively, per financial year and type", async () => {
    const s = await ready();
    const out = await s.issue([{ doc: doc() }, { doc: doc() }, { doc: doc({ date: "2026-04-01" }) }, { doc: doc({ type: "quote" }) }, { doc: doc() }]);
    expect(out.map((d) => d.number)).toEqual(["INV/25-26/001", "INV/25-26/002", "INV/26-27/001", "QT/25-26/001", "INV/25-26/003"]);
  });

  it("gives concurrent requests different numbers", async () => {
    const s = await ready();
    const out = await Promise.all(Array.from({ length: 12 }, () => issue1(s)));
    expect(new Set(out.map((d) => d.number)).size).toBe(12);
    expect(Object.values((await s.load()).counters)).toEqual([13]);
  });

  it("saves nothing and burns no number when one document fails", async () => {
    const s = await ready();
    await expect(s.issue([{ doc: doc() }, { doc: doc({ lines: [] }) }])).rejects.toThrow();
    const dup = doc({ sourceKey: "shopify:1", orderRef: "#1" });
    await expect(s.issue([{ doc: dup }, { doc: { ...dup, id: newId() } }])).rejects.toThrow(/already has invoice/);
    expect((await s.load()).documents).toEqual([]);
    expect((await issue1(s)).number).toBe("INV/25-26/001");
  });

  it("invoices an order once, and again only after cancelling", async () => {
    const s = await ready();
    const order = () => doc({ sourceKey: "shopify:1", orderRef: "#1" });
    const first = await issue1(s, order());
    await expect(issue1(s, order())).rejects.toThrow(/already has invoice INV/);
    await s.cancel(first.id, "Wrong address");
    expect((await issue1(s, order())).number).toBe("INV/25-26/002");
  });

  it("never edits, deletes or reissues an issued document", async () => {
    const s = await ready();
    const d = doc();
    await s.saveDraft(d);
    await s.saveDraft({ ...d, notes: "edited" });
    const inv = await issue1(s, d);
    await expect(s.saveDraft({ ...inv, notes: "tampered" })).rejects.toThrow(/cannot be edited/);
    await expect(s.deleteDraft(inv.id)).rejects.toThrow(/Cancel/);
    await expect(issue1(s, d)).rejects.toThrow(/Already issued/);
    expect((await s.load()).documents).toHaveLength(1);
  });

  it("refuses payments without a usable date or amount", async () => {
    const s = await ready();
    const inv = await issue1(s);
    for (const bad of [{ date: "" }, { date: "2999-01-01" }, { amount: NaN }]) {
      await expect(s.addPayment({ ...payment(inv.id, 100), ...bad })).rejects.toThrow(/date|amount/);
    }
    expect((await s.load()).payments).toEqual([]);
  });

  it("limits payments and refunds", async () => {
    const s = await ready();
    const inv = await issue1(s);
    const p = payment(inv.id, 100000);
    await s.addPayment(p);
    await s.addPayment(p); // retry is harmless
    await expect(s.addPayment(payment(inv.id, 5001))).rejects.toThrow(/more than/);
    await expect(s.cancel(inv.id, "x")).rejects.toThrow(/Payments/);
    await expect(s.addPayment(payment(inv.id, 100001, "refund"))).rejects.toThrow();
    await s.addPayment(payment(inv.id, 100000, "refund"));
    await expect(s.deletePayment(p.id)).rejects.toThrow(/refund first/);
    expect((await s.load()).payments).toHaveLength(2);
  });

  it("limits credit notes to the invoice", async () => {
    const s = await ready();
    const inv = await issue1(s);
    const cn = await issue1(s, note(inv));
    expect(cn.number).toBe("CN/25-26/001");
    await expect(issue1(s, note(inv))).rejects.toThrow(/more than the invoice|already been credited/);
    await expect(s.cancel(inv.id, "x")).rejects.toThrow(/credit notes/);
    await expect(s.addPayment(payment(inv.id, 1))).rejects.toThrow();
    await s.cancel(cn.id, "Mistake");
    await s.cancel(inv.id, "Mistake");
  });

  it("limits credit per item, not only per invoice", async () => {
    const s = await ready();
    const inv = await issue1(s, doc({ lines: [line({ quantity: 2 }), line({ quantity: 2 })] }));
    const both = () => buildCreditNote(inv, new Map([[inv.lines[0].id, 2]]), [], { date: "2025-10-05", reason: "r", settings });
    await issue1(s, both());
    await expect(issue1(s, both())).rejects.toThrow(/already been credited/);
  });

  it("records a payment together with the invoice", async () => {
    const s = await ready();
    const d = doc();
    await s.issue([{ doc: d, payment: payment(d.id, d.totals.total) }]);
    expect((await s.load()).payments).toHaveLength(1);
    const e = doc();
    await expect(s.issue([{ doc: e, payment: payment(e.id, 1e9) }])).rejects.toThrow();
  });

  it("continues a series but never reuses numbers", async () => {
    const s = await ready();
    await s.setNextNumber("invoice", "INV/25-26/", 48);
    expect((await issue1(s)).number).toBe("INV/25-26/048");
    await expect(s.setNextNumber("invoice", "INV/25-26/", 48)).rejects.toThrow(/already used/);
    await s.setNextNumber("invoice", "INV/25-26/", 1000);
    expect((await issue1(s)).number).toBe("INV/25-26/1000");
  });

  it("updates quotes only", async () => {
    const s = await ready();
    const q = await issue1(s, doc({ type: "quote" }));
    await s.setQuoteStatus(q.id, "accepted");
    expect((await s.load()).documents[0].status).toBe("accepted");
    await expect(s.setQuoteStatus((await issue1(s)).id, "accepted")).rejects.toThrow();
  });

  it("restores a backup into an empty workspace only", async () => {
    const a = await ready();
    const inv = await issue1(a);
    await a.addPayment(payment(inv.id, 500));
    await a.putCustomer({ ...EMPTY_PARTY, id: newId(), name: "Asha", notes: "", updatedAt: "" });
    await a.putProducts([{ id: newId(), name: "Shirt", sku: "S1", hsn: "", unit: "", price: 1, rateBp: null, updatedAt: "" }]);
    const backup = await a.load();
    const b = await make();
    await b.restore(backup);
    expect(await b.load()).toEqual(backup);
    await expect(b.restore(backup)).rejects.toThrow(/empty/);
    expect((await issue1(b)).number).toBe("INV/25-26/002");
    await b.erase();
    expect((await b.load()).documents).toEqual([]);
  });
});

describe("database access", () => {
  it("isolates users from each other", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const [sa, sb] = [new CloudStore(client(a)), new CloudStore(client(b))];
    await sa.saveSettings(settings);
    await sb.saveSettings(settings);
    const [inv] = await sa.issue([{ doc: doc() }]);
    await sa.putCustomer({ ...EMPTY_PARTY, id: newId(), name: "Secret", notes: "", updatedAt: "" });
    const seen = await sb.load();
    expect([seen.documents, seen.customers]).toEqual([[], []]);
    await expect(sb.cancel(inv.id, "x")).rejects.toThrow(/Only issued/);
    await expect(sb.addPayment(payment(inv.id, 1))).rejects.toThrow();
    await expect(as(b, "insert into public.customers (user_id, id, data) values ($1, $2, $3)", [a, inv.id, JSON.stringify({ id: inv.id })])).rejects.toThrow(/row-level security/);
  });

  it("refuses direct writes to financial records and counters", async () => {
    const u = await newUser();
    const s = new CloudStore(client(u));
    await s.saveSettings(settings);
    await s.issue([{ doc: doc() }]);
    for (const sql of [
      "update public.documents set data = data", "delete from public.documents", "delete from public.payments",
      "update public.workspaces set counters = '{}'", `select public.ik_paid('${u}', '${u}')`, "select public.ik_lock()",
    ]) await expect(as(u, sql), sql).rejects.toThrow(/permission denied/);
  });

  it("refuses crafted calls that would break the register", async () => {
    const u = await newUser();
    const s = new CloudStore(client(u));
    await s.saveSettings(settings);
    const [inv] = await s.issue([{ doc: doc() }]);
    const issue = (d: unknown, pay: unknown = null) => as(u, "select public.issue_documents($1)", [JSON.stringify([{ doc: d, payment: pay }])]);
    const total = doc().totals.total;
    for (const [why, d] of [
      ["no parties", { id: newId(), type: "invoice", date: "2025-10-01", totals: { total: 1000 } }],
      ["text amounts", { ...doc(), totals: { ...doc().totals, total: String(total) } }],
      ["wrong sum", { ...doc(), totals: { ...doc().totals, total: total + 1 } }],
      ["odd date", { ...doc(), date: "01 Jan 2030" }],
      ["impossible date", { ...doc(), date: "2025-99-99" }],
      ["blank name", { ...doc(), buyer: { ...doc().buyer, name: "\n" } }],
      ["name is not text", { ...doc(), buyer: { ...doc().buyer, name: {} } }],
      ["no items", { ...doc(), lines: [] }],
    ] as const) await expect(issue(d), why).rejects.toThrow(/incomplete|out of range/);
    const credit = buildCreditNote(inv, new Map([[inv.lines[0].id, 1]]), [], { date: "2025-10-05", reason: "r", settings });
    await expect(issue({ ...credit, refId: inv.id.toUpperCase() })).rejects.toThrow(/check constraint/);
    const quote = doc({ type: "quote" });
    await expect(issue(quote, payment(quote.id, 100))).rejects.toThrow(/does not match/);
    for (const [type, prefix] of [["invoice", "x".repeat(500)], ["other", "A"], [null, "A"], ["invoice", null]]) {
      await expect(as(u, "select public.set_next_number($1, $2, 5)", [type, prefix])).rejects.toThrow(/16 letters/);
    }
    await expect(as(u, "select public.save_draft($1)", [JSON.stringify({ id: newId(), type: "invoice", totals: { total: 0 } })])).rejects.toThrow(/incomplete/);
    expect((await s.load()).documents).toHaveLength(1);
  });

  it("restores only consistent backups", async () => {
    const source = new CloudStore(client(await newUser()));
    await source.saveSettings(settings);
    const [inv] = await source.issue([{ doc: doc() }]);
    await source.issue([{ doc: buildCreditNote(inv, new Map([[inv.lines[0].id, 1]]), [], { date: "2025-10-05", reason: "r", settings }) }]);
    const good = await source.load();
    const cn = good.documents.find((d) => d.type === "credit_note")!;
    const target = new CloudStore(client(await newUser()));
    const others = good.documents.filter((d) => d !== cn);
    for (const [why, w] of [
      ["counter", { ...good, counters: { a: -5 } }],
      ["status", { ...good, documents: [{ ...inv, status: "accepted" as const }] }],
      ["number", { ...good, documents: [{ ...inv, number: "free text !!" }] }],
      ["orphan credit", { ...good, documents: [cn] }],
      ["over-credited", { ...good, documents: [...good.documents, { ...cn, id: newId(), number: "CN/9" }] }],
      ["item credited twice", { ...good, documents: [{ ...inv, lines: [{ ...inv.lines[0], quantity: 0.5 }] }, cn] }],
      ["refund only", { ...good, documents: others, payments: [payment(inv.id, 5, "refund")] }],
      ["cancelled but credited", { ...good, documents: [{ ...inv, status: "cancelled" as const }, cn] }],
    ] as const) await expect(target.restore(w as typeof good), why).rejects.toThrow();
    expect((await target.load()).documents).toEqual([]);
    await target.restore(good);
    expect((await target.load()).documents).toHaveLength(2);
  });

  it("logs what happens to financial records, and lets nobody edit the log", async () => {
    const [u, other] = [await newUser(), await newUser()];
    const s = new CloudStore(client(u));
    await s.saveSettings(settings);
    const draft = doc();
    await s.saveDraft(draft);
    const p = payment(draft.id, 500);
    const [inv] = await s.issue([{ doc: draft, payment: p }]);
    await s.deletePayment(p.id);
    await s.cancel(inv.id, "wrong buyer");
    const log = await s.activity();
    expect(log.map((a) => a.action)).toEqual(["invoice_cancelled", "payment_removed", "payment_recorded", "invoice_issued"]);
    expect(log[3]).toMatchObject({ number: inv.number, amount: inv.totals.total });
    expect(await new CloudStore(client(other)).activity()).toEqual([]);
    for (const sql of ["delete from public.audit_log", "update public.audit_log set action = 'x'", `insert into public.audit_log (user_id, action) values ('${u}', 'x')`]) {
      await expect(as(u, sql), sql).rejects.toThrow(/permission denied/);
    }
    const backup = await s.load();
    await s.erase();
    await s.restore(backup);
    expect((await s.activity()).slice(0, 2).map((a) => a.action)).toEqual(["workspace_restored", "workspace_erased"]);
    expect(await s.activity()).toHaveLength(6);
    for (const f of ["ik_erase()", "ik_restore('{}')", "ik_set_next_number('invoice', 'A', 5)"]) await expect(as(u, `select public.${f}`), f).rejects.toThrow(/permission denied/);
  });

  it("limits how much one account can store", async () => {
    const u = await newUser();
    const s = new CloudStore(client(u));
    await s.saveSettings(settings);
    const put = (n: number) => as(u, `insert into public.products (id, data) select g.id, jsonb_build_object('id', g.id, 'name', repeat('x', 18000)) from (select gen_random_uuid() as id from generate_series(1, ${n})) g`);
    const used = async () => Number((await pg.query<{ bytes: string }>("select bytes from public.usage where user_id = $1", [u])).rows[0].bytes);
    const [inv] = await s.issue([{ doc: doc() }]);
    const before = await used();
    for (let i = 0; i < 27; i++) await put(100);
    await expect(put(100)).rejects.toThrow(/used its 50 MB/); await put(20);
    await expect(s.saveDraft(doc({ notes: "y".repeat(400_000) }))).rejects.toThrow(/used its 50 MB/);
    await s.cancel(inv.id, "a full account can still cancel");
    await pg.query("update public.usage set bytes = bytes + 6000000 where user_id = $1", [u]);
    const grow = "update public.products set data = data || jsonb_build_object('unit', repeat('z', 500)) where id = (select id from public.products limit 1)";
    await expect(as(u, grow), "small changes cannot go on for ever").rejects.toThrow(/used its 50 MB/);
    await pg.query("update public.usage set bytes = bytes - 6000000 where user_id = $1", [u]);
    await as(u, "delete from public.products");
    expect(await used()).toBeLessThan(before + 1000); // Everything deleted is given back.
    await put(100);
    await s.erase();
    expect(await used()).toBeLessThan(2000); // Only the log is left.
  });

  it("logs numbering changes and reopened quotes", async () => {
    const s = new CloudStore(client(await newUser()));
    await s.saveSettings(settings);
    await s.setNextNumber("invoice", "INV/25-26/", 40);
    const [q] = await s.issue([{ doc: doc({ type: "quote" }) }]);
    await s.setQuoteStatus(q.id, "accepted");
    await s.setQuoteStatus(q.id, "issued");
    const log = await s.activity();
    expect(log.map((a) => a.action)).toEqual(["quote_reopened", "quote_accepted", "quote_issued", "numbering_changed"]);
    expect(log[3].number).toBe("INV/25-26/040");
  });

  it("deletes an account with everything in it, and only that account", async () => {
    const [u, other] = [await newUser(), await newUser()];
    const [s, o] = [new CloudStore(client(u)), new CloudStore(client(other))];
    for (const x of [s, o]) {
      await x.saveSettings(settings);
      const d = doc();
      await x.issue([{ doc: d, payment: payment(d.id, 100) }]);
      await x.putCustomer({ ...EMPTY_PARTY, id: newId(), name: "C", notes: "", updatedAt: "" });
    }
    await s.deleteAccount();
    for (const t of ["workspaces", "documents", "payments", "customers", "audit_log", "usage"]) {
      const { rows } = await pg.query<{ user_id: string }>(`select distinct user_id from public.${t} where user_id in ($1, $2)`, [u, other]);
      expect(rows.map((r) => r.user_id), t).toEqual([other]);
    }
    expect((await pg.query("select 1 from auth.users where id = $1", [u])).rows).toEqual([]);
  });

  it("refuses anonymous callers", async () => {
    await expect(as(null, "select * from public.documents")).rejects.toThrow(/permission denied/);
    for (const f of ["erase_workspace", "delete_account"]) await expect(as(null, `select public.${f}()`), f).rejects.toThrow(/permission denied/);
    expect(await as(null, "select public.ping() as r")).toEqual([{ r: "ok" }]);
  });
});
