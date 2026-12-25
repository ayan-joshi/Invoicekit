import { isStateCode } from "./states";

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const FORMAT = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z][A-Z][0-9A-Z]$/;

export function gstinCheckDigit(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

/** Returns a problem to show the user, or null when the GSTIN is valid. */
export function gstinProblem(gstin: string): string | null {
  if (gstin.length !== 15) return "A GSTIN has 15 characters.";
  if (!FORMAT.test(gstin)) return "This does not look like a GSTIN. Example: 27AAPFU0939F1ZV.";
  if (!isStateCode(gstin.slice(0, 2))) return `"${gstin.slice(0, 2)}" is not a GST state code.`;
  if (gstinCheckDigit(gstin) !== gstin[14]) return "The last character does not match. Check for a typo.";
  return null;
}
