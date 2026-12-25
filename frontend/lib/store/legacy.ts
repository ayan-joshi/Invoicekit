import { DEFAULT_SETTINGS } from "../domain/documents";
import { parseMoney } from "../domain/money";
import { findState } from "../domain/states";
import type { SeriesCounters, Settings } from "../domain/types";

/**
 * Settings from InvoiceKit 1.x, which kept them in localStorage. Read only: the old keys stay
 * in place. Returns null when there are none.
 */
export function readLegacySettings(storage: Pick<Storage, "getItem">): { settings: Settings; counters: SeriesCounters } | null {
  let company: Record<string, unknown>;
  let rules: unknown;
  try {
    const raw = storage.getItem("ik_company");
    if (!raw) return null;
    company = JSON.parse(raw) ?? {};
    rules = JSON.parse(storage.getItem("ik_tax_rules") ?? "[]");
  } catch {
    return null; // unreadable leftovers: start fresh, onboarding asks again
  }
  const str = (k: string) => (typeof company[k] === "string" ? (company[k] as string) : "");
  const prefix = str("invoice_prefix") || "INV-";
  const next = Number(company.invoice_start_number);
  return {
    settings: {
      ...DEFAULT_SETTINGS,
      seller: {
        ...DEFAULT_SETTINGS.seller,
        name: str("name"), gstin: str("gstin"), address: str("address"), email: str("email"), website: str("website"),
        stateCode: findState(str("seller_state")) ?? "", shippedFrom: str("shipped_from"), transportMode: str("transport_mode"),
      },
      defaultHsn: str("hsn_code"),
      prefixes: { ...DEFAULT_SETTINGS.prefixes, invoice: prefix },
      taxRules: Array.isArray(rules)
        ? rules.filter((r) => r && typeof r.from === "string").map((r) => ({ from: r.from, to: r.to || null, rateBp: parseMoney(String(r.rate)) ?? 0 }))
        : [],
    },
    counters: Number.isInteger(next) && next > 1 ? { [`invoice:${prefix}`]: next } : {},
  };
}
