import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

async function reach(url: string, init: RequestInit = {}): Promise<boolean> {
  try {
    return (await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) })).ok;
  } catch {
    return false;
  }
}

/**
 * Whether the PDF service and the account database answer. A daily cron job calls it as well
 * (vercel.json), because Supabase pauses free projects that nobody uses for a week.
 */
export async function GET() {
  // Kept briefly, so that calling this often does not reach the services often.
  if (!last || Date.now() > last.until) {
    const result = check();
    last = { until: Date.now() + 10_000, result };
    if ((await result).ok) last = { until: Date.now() + 60_000, result };
  }
  const { ok, body } = await last.result;
  return NextResponse.json(body, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}

let last: { until: number; result: ReturnType<typeof check> } | null = null;

async function check() {
  const api = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");
  const db = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const [pdf, accounts] = await Promise.all([
    reach(`${api}/health`),
    db && key ? reach(`${db}/rest/v1/rpc/ping`, { method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: "{}" }) : null,
  ]);
  const ok = pdf && accounts !== false;
  return { ok, body: { status: ok ? "ok" : "degraded", pdf: pdf ? "up" : "down", accounts: accounts === null ? "off" : accounts ? "up" : "down" } };
}
