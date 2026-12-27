import { unzipSync, zipSync } from "fflate";
import { isDate } from "./domain/dates";
import { balancesByInvoice, RuleError } from "./domain/documents";
import { printProblems } from "./domain/limits";
import { MAX_PAISE } from "./domain/money";
import { lineGross } from "./domain/tax";
import type { InvoiceDoc, Workspace } from "./domain/types";

const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");
/** Limits of one request, from backend/models.py and main.py. */
const CHUNK = 50;
const CHUNK_LINES = 1000;
/** A request can be 4 MB. This leaves room for a 1 MB logo, which is a third larger as text. */
const CHUNK_BYTES = 2_500_000;
/** Longer than any normal request. Rendering saves nothing, so sending it again is safe. */
const ANSWER_MS = 75_000;
const RETRIES = 5;

export type Format = "zip" | "single";

async function post(body: unknown, signal?: AbortSignal): Promise<ArrayBuffer> {
  // The service turns requests away while it is busy, a phone connection can drop, and a visitor over
  // the rate limit is refused for up to a minute, which looks like a failed connection. Waits 62 s in all.
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    // Limits the wait for an answer to begin, not the download, which can be slow on a phone.
    const silent = new AbortController();
    const timer = setTimeout(() => silent.abort(), ANSWER_MS);
    try {
      res = await fetch(`${API_URL}/v1/render`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, silent.signal]) : silent.signal });
      clearTimeout(timer);
      if (res.ok) return await res.arrayBuffer();
    } catch (e) {
      clearTimeout(timer);
      if (signal?.aborted) throw e;
      if (attempt >= RETRIES) throw new RuleError("Could not reach the PDF service. Your documents are saved. Try the download again in a minute.");
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
      continue;
    }
    if ([429, 502, 503, 504].includes(res.status) && attempt < RETRIES) {
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
      continue;
    }
    const detail = await res.json().then((j) => j.detail, () => null);
    throw new RuleError(typeof detail === "string" ? detail : "The PDF service could not create this file.");
  }
}

export function chunks(docs: InvoiceDoc[]): InvoiceDoc[][] {
  const out: InvoiceDoc[][] = [];
  const encoder = new TextEncoder();
  let lines = Infinity;
  let bytes = 0;
  for (const d of docs) {
    const size = encoder.encode(JSON.stringify(d)).length;
    if (lines + d.lines.length > CHUNK_LINES || bytes + size > CHUNK_BYTES || out[out.length - 1].length === CHUNK) { out.push([]); lines = 0; bytes = 0; }
    out[out.length - 1].push(d);
    lines += d.lines.length;
    bytes += size;
  }
  return out;
}

/** Renders documents in chunks so large batches show progress and stay under request limits. */
export async function renderDocuments(
  docs: InvoiceDoc[], format: Format, data: Workspace,
  opts: { onProgress?: (done: number) => void; signal?: AbortSignal } = {},
): Promise<File> {
  const unfinished = docs.find(cannotPrint);
  if (unfinished) {
    const which = unfinished.buyer.name.trim() ? `for ${unfinished.buyer.name.trim()}` : "without a customer name";
    throw new RuleError(`The draft ${which} is not finished, so it cannot be printed. Finish it, or select only the documents you need.`);
  }
  const all = balancesByInvoice(data.documents, data.payments);
  const files: Record<string, Uint8Array> = {};
  let part = 0;
  let done = 0;
  for (const chunk of chunks(docs)) {
    const balances = Object.fromEntries(chunk.flatMap((d) => { const b = all.get(d.id); return b ? [[d.id, Math.max(0, b.due)]] : []; }));
    const bytes = new Uint8Array(await post({ documents: chunk.map(printable), format, logo: data.settings.logo, accentColor: data.settings.accentColor, balances }, opts.signal));
    if (format === "zip") {
      for (const [name, pdf] of Object.entries(unzipSync(bytes))) {
        // "A/1" and "A-1" give the same file name; keep both.
        let unique = name;
        for (let n = 2; unique in files; n++) unique = name.replace(/\.pdf$/, `-${n}.pdf`);
        files[unique] = pdf;
      }
    }
    else files[`invoices-part-${String(++part).padStart(2, "0")}.pdf`] = bytes;
    done += chunk.length;
    opts.onProgress?.(done);
  }
  const list = Object.values(files);
  if (format === "zip" && list.length !== docs.length) throw new Error(`Expected ${docs.length} PDFs, got ${list.length}`);
  if (format === "single" && list.length === 1) {
    const name = docs.length === 1 ? fileName(docs[0]) : `documents-${docs.length}.pdf`;
    return new File([list[0] as BlobPart], name, { type: "application/pdf" });
  }
  // PDFs are already compressed.
  return new File([zipSync(files, { level: 0 }) as BlobPart], `documents-${docs.length}.zip`, { type: "application/zip" });
}

/** Issued documents were checked when they got their number. */
export function cannotPrint(d: InvoiceDoc): boolean {
  return d.status === "draft" && (!isDate(d.date) || !d.lines.length || printProblems(d).length > 0 ||
    d.lines.some((l) => !(l.quantity > 0 && l.quantity <= 1_000_000) || l.unitPrice < 0 || l.discount < 0 || l.discount > lineGross(l) || lineGross(l) > MAX_PAISE));
}

/** A draft can still have items without a rate. */
function printable(d: InvoiceDoc): InvoiceDoc {
  return d.status === "draft" ? { ...d, lines: d.lines.map((l) => ({ ...l, rateBp: Math.max(0, l.rateBp) })) } : d;
}

export function fileName(d: InvoiceDoc): string {
  return `${(d.number ?? "draft").replace(/[^A-Za-z0-9-]+/g, "-")}.pdf`;
}

export function saveFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function saveText(name: string, text: string, type = "text/csv;charset=utf-8"): void {
  saveFile(new File([text], name, { type }));
}
