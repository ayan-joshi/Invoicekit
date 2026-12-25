import type { Paise } from "./types";

/** Largest document value accepted: Rs 100 crore. Keeps every sum far inside 2^53. */
export const MAX_PAISE = 100_00_00_000 * 100;

/** a * b / c rounded half away from zero, exact for any safe integers. */
export function mulDiv(a: number, b: number, c: number): number {
  const n = BigInt(a) * BigInt(b);
  const d = BigInt(c);
  const sign = n < BigInt(0) ? BigInt(-1) : BigInt(1);
  const abs = n * sign;
  return Number(((abs * BigInt(2) + d) / (d * BigInt(2))) * sign);
}

/** Splits `total` in proportion to `weights`; the parts always sum exactly to `total`. */
export function allocate(total: Paise, weights: number[]): Paise[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0) return [];
  if (sum === 0) return weights.map((_, i) => (i === 0 ? total : 0));
  let usedWeight = 0;
  let used = 0;
  return weights.map((w) => {
    usedWeight += w;
    const upTo = mulDiv(total, usedWeight, sum);
    const part = upTo - used;
    used = upTo;
    return part;
  });
}

/** Parses "1,234.50" to paise by digits, never through a float. Null when not a valid amount. */
export function parseMoney(input: string): Paise | null {
  const s = input.replace(/[,\s₹]/g, "");
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[2] && !m[3])) return null;
  const frac = (m[3] ?? "").padEnd(3, "0");
  let paise = Number(m[2] || "0") * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) paise += 1;
  if (!Number.isSafeInteger(paise) || paise > MAX_PAISE) return null;
  return m[1] && paise !== 0 ? -paise : paise;
}

/** Plain decimal for inputs and CSV: 123450 -> "1234.50". */
export function toDecimal(p: Paise): string {
  const abs = Math.abs(p);
  return `${p < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const grouping = new Intl.NumberFormat("en-IN");

/** Display format with Indian digit grouping: ₹1,23,450.00 */
export function formatMoney(p: Paise): string {
  const abs = Math.abs(p);
  return `${p < 0 ? "-" : ""}₹${grouping.format(Math.floor(abs / 100))}.${String(abs % 100).padStart(2, "0")}`;
}

export function formatRate(bp: number): string {
  return `${bp / 100}%`;
}
