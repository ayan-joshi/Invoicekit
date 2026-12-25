import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

export async function setUp(page: Page) {
  await page.goto("/settings");
  await page.getByLabel("Business name").fill("Aryan Traders");
  await page.getByLabel("GSTIN").fill("27AAPFU0939F1ZV");
  await page.getByLabel("Registered address").fill("42 Nehru Nagar\nMumbai 400069");
  await expect(page.getByLabel("State", { exact: false }).first()).toHaveValue("27");
  await page.getByLabel("Default HSN/SAC").fill("6205");
  await page.getByLabel("UPI ID").fill("aryan@okbank");
  await page.getByRole("button", { name: "Add rate" }).click();
  await page.getByLabel("GST", { exact: true }).selectOption("500");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Settings saved")).toBeVisible();
}

const COLS = ["Name", "Email", "Financial Status", "Currency", "Subtotal", "Shipping", "Taxes", "Total", "Created at", "Lineitem quantity", "Lineitem name", "Lineitem price", "Billing Name", "Billing City", "Billing Province", "Billing Country", "Shipping Name", "Shipping Province", "Shipping Country", "Cancelled at"];
export function orders(day: string): Buffer {
  const row = (n: string, status: string, name: string, state: string, cancelled = "") =>
    [n, "a@example.com", status, "INR", "1050.00", "100.00", "0.00", "1150.00", `${day} 10:00:00 +0530`, "1", "Cotton shirt", "1050.00", `"${name}"`, "City", state, "IN", `"${name}"`, state, "IN", cancelled].join(",");
  return Buffer.from([COLS.join(","), row("#1003", "paid", "Asha <Rao> & Sons", "KA"), row("#1002", "pending", "Ravi", "MH"), row("#1001", "voided", "Gone", "MH", day), row("#1000", "paid", "Nowhere", "")].join("\n"));
}

export const read = (path: string) => readFileSync(path);
