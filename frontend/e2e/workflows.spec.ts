import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { orders, read, setUp } from "./helpers";

const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);

test("import orders, fix one, download, and skip them next time", async ({ page }) => {
  await setUp(page);
  await page.goto("/import");
  const file = { name: "orders.csv", mimeType: "text/csv", buffer: orders(day) };
  await page.getByLabel("Order export file").setInputFiles(file);
  await expect(page.getByRole("button", { name: "Ready 2" })).toBeVisible();
  await page.getByRole("button", { name: "Needs a fix 1" }).click();
  await page.getByLabel("State for #1000").selectOption("07");
  await page.getByRole("button", { name: "Create 3 invoices" }).click();
  await expect(page.getByText("3 invoices created")).toBeVisible();
  const wait = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download ZIP" }).click();
  const files = unzipSync(read(await (await wait).path()));
  expect(Object.keys(files)).toHaveLength(3);
  for (const f of Object.values(files)) expect(Buffer.from(f.slice(0, 5)).toString()).toBe("%PDF-");

  await page.getByRole("button", { name: "Import another file" }).click();
  await page.getByLabel("Order export file").setInputFiles(file);
  await expect(page.getByRole("button", { name: "Skipped 4" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create 0 invoices" })).toBeDisabled();
});

test("write an invoice, take part payment, credit, and block over-credit", async ({ page }) => {
  await setUp(page);
  await page.goto("/invoices/new");
  await page.getByRole("button", { name: "Issue invoice" }).click();
  await expect(page.getByText("Describe the item.").first()).toBeVisible();
  await page.getByLabel("Name").first().fill("Mehta Stores");
  await page.getByLabel("State", { exact: false }).first().selectOption("27");
  await page.getByLabel("Item 1", { exact: true }).fill("Shirt");
  await page.getByLabel("Quantity").fill("2");
  await page.getByLabel("Price (₹)").fill("525");
  await page.getByRole("button", { name: "Issue invoice" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Issue invoice" }).click();
  await expect(page.getByRole("heading", { name: /\/001/ })).toBeVisible();
  await expect(page.getByText("₹25.00").first()).toBeVisible(); // CGST on 1000

  await page.getByRole("button", { name: "Record payment" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount (₹)").fill("5000");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog.getByText(/more than the/)).toBeVisible();
  await dialog.getByLabel("Amount (₹)").fill("525");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("Part paid")).toBeVisible();

  await page.getByRole("button", { name: "Credit note" }).click();
  await dialog.getByLabel(/Quantity to credit/).fill("3");
  await expect(dialog.getByText(/still be credited/)).toBeVisible();
  await dialog.getByLabel(/Quantity to credit/).fill("1");
  await dialog.getByRole("button", { name: /Issue credit for ₹525.00/ }).click();
  await expect(page.getByRole("heading", { name: /CN\// })).toBeVisible();
  await page.getByRole("link", { name: /Invoice INV/ }).click();
  await expect(page.getByRole("heading", { name: /Paid/ })).toBeVisible();

  await page.reload(); // saved, not only in memory
  await expect(page.getByRole("heading", { name: /Paid/ })).toBeVisible();
  await page.goto("/customers");
  await expect(page.getByText("Mehta Stores")).toBeVisible();
  await page.goto("/reports");
  await expect(page.getByText("27-Maharashtra")).toBeVisible();
});

test("quote becomes an invoice; unfinished work is kept as a draft", async ({ page }) => {
  await setUp(page);
  await page.goto("/quotes/new");
  await page.getByLabel("Name").first().fill("Neha");
  await page.getByLabel("State", { exact: false }).first().selectOption("29");
  await page.getByLabel("Item 1", { exact: true }).fill("Design");
  await page.getByLabel("Price (₹)").fill("1000");
  await page.getByRole("link", { name: "Home" }).first().click();
  await expect(page.getByText("Kept as a draft quote")).toBeVisible();
  await page.goto("/quotes");
  await page.getByRole("link", { name: "Draft" }).first().click();
  await page.getByRole("link", { name: "Edit and issue" }).click();
  await page.getByRole("button", { name: "Issue quote" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Issue quote" }).click();
  await page.getByRole("button", { name: "Create invoice" }).click();
  await expect(page.getByRole("heading", { name: "Edit draft invoice" })).toBeVisible();
  await expect(page.getByLabel("Item 1", { exact: true })).toHaveValue("Design");
});

test("backup, erase and restore", async ({ page }) => {
  await setUp(page);
  await page.goto("/import");
  await page.getByLabel("Order export file").setInputFiles({ name: "o.csv", mimeType: "text/csv", buffer: orders(day) });
  await page.getByRole("button", { name: "Create 2 invoices" }).click();
  await expect(page.getByText("2 invoices created")).toBeVisible();
  await page.goto("/settings");
  const wait = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download backup" }).click();
  const backup = read(await (await wait).path());
  await page.getByRole("button", { name: "Erase everything" }).click();
  await page.getByLabel("Type ERASE to confirm").fill("ERASE");
  await page.getByRole("dialog").getByRole("button", { name: "Erase everything" }).click();
  await expect(page.getByText(/^0 documents/)).toBeVisible();
  await page.getByLabel("Backup file").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: backup });
  await expect(page.getByText(/^2 documents, 1 payments/)).toBeVisible();
});

test("keeps settings and numbering from the earlier version", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ik_company", JSON.stringify({ name: "Old Shop", gstin: "27AAPFU0939F1ZV", address: "Mumbai", seller_state: "Maharashtra", invoice_prefix: "OLD-", invoice_start_number: 48, hsn_code: "6205" }));
    localStorage.setItem("ik_tax_rules", JSON.stringify([{ from: "2025-08-01", to: null, rate: 5 }]));
  });
  await page.goto("/generate");
  await expect(page).toHaveURL(/\/import/);
  await page.goto("/invoices/new");
  await expect(page.getByText("OLD-048")).toBeVisible();
});

test("a failed PDF service is reported and loses nothing", async ({ page }) => {
  await setUp(page);
  await page.route("**/v1/render", (r) => r.fulfill({ status: 500, contentType: "application/json", body: '{"detail":"Rendering failed."}' }));
  await page.goto("/import");
  await page.getByLabel("Order export file").setInputFiles({ name: "o.csv", mimeType: "text/csv", buffer: orders(day) });
  await page.getByRole("button", { name: "Create 2 invoices" }).click();
  await page.getByRole("button", { name: "Download ZIP" }).click();
  await expect(page.getByText("Rendering failed.")).toBeVisible();
  await page.goto("/invoices");
  await expect(page.getByText("2 documents")).toBeVisible();
});
