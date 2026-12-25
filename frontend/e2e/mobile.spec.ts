import { expect, test } from "@playwright/test";
import { orders, setUp } from "./helpers";

test("mobile: every page fits the screen without errors", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await setUp(page);
  await page.goto("/import");
  await page.getByLabel("Order export file").setInputFiles({ name: "o.csv", mimeType: "text/csv", buffer: orders("2026-01-10") });
  await page.getByRole("button", { name: "Create 2 invoices" }).click();
  await expect(page.getByText("2 invoices created")).toBeVisible();
  for (const path of ["/", "/dashboard", "/invoices", "/invoices/new", "/quotes", "/credit-notes", "/customers", "/products", "/import", "/reports", "/settings", "/login"]) {
    await page.goto(path);
    await expect(page.getByRole("heading").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${info.project.name}${path.replaceAll("/", "_")}.png`, fullPage: true });
  }
  await page.goto("/invoices");
  await page.getByText("Ravi").filter({ visible: true }).click();
  await expect(page.getByRole("button", { name: "Record payment" })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${info.project.name}_detail.png`, fullPage: true });
  expect(errors).toEqual([]);
});
