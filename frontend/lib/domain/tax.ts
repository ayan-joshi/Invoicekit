import { mulDiv } from "./money";
import { OUTSIDE_INDIA } from "./states";
import type { Line, LineInput, Paise, SupplyType, TaxRule, Totals } from "./types";

/** GST rate slabs offered in the UI, in basis points. */
export const RATE_OPTIONS = [0, 10, 25, 150, 300, 500, 1200, 1800, 2800, 4000];

/** No rate chosen yet. */
export const NO_RATE = -1;

/** The rate for a date, or null when no rule covers it. Callers must surface null, not guess. */
export function rateForDate(date: string, rules: TaxRule[]): number | null {
  const rule = rules.find((r) => r.from && date >= r.from && (!r.to || date <= r.to));
  return rule ? rule.rateBp : null;
}

/** Problems with a set of date rules, one message per offending rule index. */
export function taxRuleProblems(rules: TaxRule[]): Record<number, string> {
  const problems: Record<number, string> = {};
  rules.forEach((r, i) => {
    if (!r.from) problems[i] = "Choose a start date.";
    else if (r.to && r.to < r.from) problems[i] = "The end date is before the start date.";
    else {
      const clash = rules.findIndex(
        (o, j) => j < i && o.from && r.from <= (o.to ?? "9999") && o.from <= (r.to ?? "9999"),
      );
      if (clash >= 0) problems[i] = `Overlaps with rule ${clash + 1}.`;
    }
  });
  return problems;
}

export function supplyTypeFor(sellerState: string, placeOfSupply: string): SupplyType {
  if (placeOfSupply === OUTSIDE_INDIA) return "export";
  return sellerState === placeOfSupply ? "intra" : "inter";
}

export function lineGross(l: Pick<LineInput, "quantity" | "unitPrice">): Paise {
  // Unparsable input reaches here as NaN; lineProblem reports it.
  if (!Number.isFinite(l.unitPrice) || !Number.isFinite(l.quantity)) return 0;
  return mulDiv(l.unitPrice, Math.round(l.quantity * 1000), 1000);
}

export interface TaxContext {
  supplyType: SupplyType;
  pricesIncludeTax: boolean;
  /** Export under LUT: no tax is charged whatever the line rate. */
  zeroRated?: boolean;
}

/**
 * CGST and SGST must be equal, so tax on intra-state lines is computed as two equal halves.
 * For tax-inclusive prices the odd paisa falls to the taxable value and the line still
 * totals exactly what the customer paid.
 */
export function computeLine(input: LineInput, ctx: TaxContext): Line {
  const nominal = input.nominalRateBp ?? input.rateBp;
  const shownRate = ctx.zeroRated ? 0 : nominal;
  const rateBp = Math.max(0, shownRate);
  const amount = lineGross(input) - (input.discount || 0);
  const intra = ctx.supplyType === "intra";

  let tax: Paise;
  let half = 0;
  if (ctx.pricesIncludeTax) {
    if (intra) {
      half = mulDiv(amount, rateBp, 2 * (10_000 + rateBp));
      tax = half * 2;
    } else {
      tax = mulDiv(amount, rateBp, 10_000 + rateBp);
    }
  } else if (intra) {
    half = mulDiv(amount, rateBp, 20_000);
    tax = half * 2;
  } else {
    tax = mulDiv(amount, rateBp, 10_000);
  }

  const taxable = ctx.pricesIncludeTax ? amount - tax : amount;
  return {
    ...input,
    rateBp: shownRate,
    nominalRateBp: ctx.zeroRated ? nominal : undefined,
    taxable,
    cgst: half,
    sgst: half,
    igst: intra ? 0 : tax,
    total: taxable + tax,
  };
}

/**
 * `rounding`: "none", "rupee" to round the total to the nearest rupee, or an exact
 * amount the document must total to (what a store actually charged).
 */
export function computeTotals(lines: Line[], rounding: "none" | "rupee" | Paise): Totals {
  const sum = (pick: (l: Line) => Paise) => lines.reduce((a, l) => a + pick(l), 0);
  const taxable = sum((l) => l.taxable);
  const cgst = sum((l) => l.cgst);
  const sgst = sum((l) => l.sgst);
  const igst = sum((l) => l.igst);
  const tax = cgst + sgst + igst;
  const exact = taxable + tax;
  const total = rounding === "none" ? exact : rounding === "rupee" ? mulDiv(exact, 1, 100) * 100 : rounding;
  return { taxable, cgst, sgst, igst, tax, roundOff: total - exact, total };
}
