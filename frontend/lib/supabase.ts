import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/** Accounts are optional: without these variables InvoiceKit keeps everything in the browser. */
export const accountsEnabled = Boolean(url && key);

export function supabase(): SupabaseClient {
  if (!url || !key) throw new Error("Supabase is not configured");
  return createBrowserClient(url, key); // one shared instance per tab
}
