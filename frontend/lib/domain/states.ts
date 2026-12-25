/** GST state codes. `ut` marks union territories without a legislature (UTGST instead of SGST). */
export interface State {
  code: string;
  name: string;
  /** Province codes and spellings used by Shopify and older addresses. */
  aliases: string[];
  ut?: true;
}

export const OUTSIDE_INDIA = "96";

export const STATES: State[] = [
  { code: "35", name: "Andaman and Nicobar Islands", aliases: ["AN", "Andaman and Nicobar", "Andaman & Nicobar Islands"], ut: true },
  { code: "37", name: "Andhra Pradesh", aliases: ["AP", "AD"] },
  { code: "12", name: "Arunachal Pradesh", aliases: ["AR"] },
  { code: "18", name: "Assam", aliases: ["AS"] },
  { code: "10", name: "Bihar", aliases: ["BR"] },
  { code: "04", name: "Chandigarh", aliases: ["CH"], ut: true },
  { code: "22", name: "Chhattisgarh", aliases: ["CG", "CT"] },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu", aliases: ["DN", "DD", "DH", "Dadra and Nagar Haveli", "Daman and Diu"], ut: true },
  { code: "07", name: "Delhi", aliases: ["DL", "New Delhi", "NCT of Delhi"] },
  { code: "30", name: "Goa", aliases: ["GA"] },
  { code: "24", name: "Gujarat", aliases: ["GJ"] },
  { code: "06", name: "Haryana", aliases: ["HR"] },
  { code: "02", name: "Himachal Pradesh", aliases: ["HP"] },
  { code: "01", name: "Jammu and Kashmir", aliases: ["JK", "Jammu & Kashmir"] },
  { code: "20", name: "Jharkhand", aliases: ["JH"] },
  { code: "29", name: "Karnataka", aliases: ["KA"] },
  { code: "32", name: "Kerala", aliases: ["KL"] },
  { code: "38", name: "Ladakh", aliases: ["LA"], ut: true },
  { code: "31", name: "Lakshadweep", aliases: ["LD"], ut: true },
  { code: "23", name: "Madhya Pradesh", aliases: ["MP"] },
  { code: "27", name: "Maharashtra", aliases: ["MH"] },
  { code: "14", name: "Manipur", aliases: ["MN"] },
  { code: "17", name: "Meghalaya", aliases: ["ML"] },
  { code: "15", name: "Mizoram", aliases: ["MZ"] },
  { code: "13", name: "Nagaland", aliases: ["NL"] },
  { code: "21", name: "Odisha", aliases: ["OR", "OD", "Orissa"] },
  { code: "34", name: "Puducherry", aliases: ["PY", "Pondicherry"] },
  { code: "03", name: "Punjab", aliases: ["PB"] },
  { code: "08", name: "Rajasthan", aliases: ["RJ"] },
  { code: "11", name: "Sikkim", aliases: ["SK"] },
  { code: "33", name: "Tamil Nadu", aliases: ["TN"] },
  { code: "36", name: "Telangana", aliases: ["TS", "TG"] },
  { code: "16", name: "Tripura", aliases: ["TR"] },
  { code: "09", name: "Uttar Pradesh", aliases: ["UP"] },
  { code: "05", name: "Uttarakhand", aliases: ["UK", "UT", "Uttaranchal"] },
  { code: "19", name: "West Bengal", aliases: ["WB"] },
];

const byCode = new Map(STATES.map((s) => [s.code, s]));
const byAlias = new Map(
  STATES.flatMap((s) => [s.name, ...s.aliases].map((a) => [a.toLowerCase(), s.code] as const)),
);

export function stateName(code: string): string {
  if (code === OUTSIDE_INDIA) return "Outside India";
  return byCode.get(code)?.name ?? "";
}

export function isStateCode(code: string): boolean {
  return byCode.has(code);
}

export function isUnionTerritory(code: string): boolean {
  return byCode.get(code)?.ut === true;
}

/** Resolves a province name or code ("MH", "Maharashtra") to a GST state code. */
export function findState(value: string): string | null {
  return byAlias.get(value.trim().toLowerCase()) ?? null;
}
