import { expect, test } from "@playwright/test";

test("the demo opens from the landing page and leaves real records alone", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Try the demo shop" }).click();
  await expect(page.getByRole("heading", { name: "Sample Traders" })).toBeVisible();
  await expect(page.getByText("invented records")).toBeVisible();
  await page.goto("/invoices");
  await expect(page.getByRole("button", { name: /^All 35/ })).toBeVisible();
  await page.getByRole("button", { name: "Exit demo" }).click();
  await expect(page.getByRole("heading", { name: "Welcome to InvoiceKit" })).toBeVisible();
  await page.goto("/invoices");
  await expect(page.getByText("No invoices yet")).toBeVisible();

  // Starting real work from the landing page leaves the demo too.
  await page.goto("/demo");
  await expect(page.getByText("invented records")).toBeVisible();
  await page.goto("/");
  await page.getByRole("link", { name: "Create invoices" }).click();
  await expect(page.getByRole("heading", { name: "Welcome to InvoiceKit" })).toBeVisible();
});

test("the guide leads a new user from sample orders to their own shop", async ({ page }) => {
  await page.goto("/demo");
  const guide = page.getByRole("region", { name: "Demo guide" });
  await expect(guide.getByText("Step 1 of 5")).toBeVisible();
  await guide.getByRole("button", { name: /^Next/ }).click();
  await page.getByRole("button", { name: "Use sample orders" }).click();
  await expect(page.getByRole("button", { name: /^Needs a fix 1/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Skipped 1/ })).toBeVisible();
  await page.getByRole("button", { name: "Create 4 invoices" }).click();
  await expect(page.getByText("4 invoices created")).toBeVisible();

  await page.getByRole("button", { name: "Import another file" }).click();
  await page.getByRole("button", { name: "Use sample orders" }).click();
  await expect(page.getByRole("button", { name: /^Ready 0/ }), "what the guide promises about a second import").toBeVisible();

  await guide.getByRole("button", { name: /^Next/ }).click();
  await expect(page).toHaveURL(/invoices$/);
  await page.reload();
  await expect(guide.getByText("Step 3 of 5")).toBeVisible();
  await guide.getByRole("button", { name: "Hide guide" }).click();
  await expect(guide.getByText("Step 3 of 5")).toBeHidden();
  await guide.getByRole("button", { name: "Show guide" }).click();
  for (let i = 0; i < 4; i++) await guide.getByRole("button", { name: /^Next/ }).click();
  await guide.getByRole("button", { name: "Start with my own shop" }).click();
  await expect(page.getByRole("heading", { name: "Welcome to InvoiceKit" })).toBeVisible();
  await expect(guide).toBeHidden();
});

test("an injected script does not run", async ({ page, request }) => {
  const [a, b] = await Promise.all([request.get("/dashboard"), request.get("/dashboard")]);
  const policy = a.headers()["content-security-policy"];
  expect(policy).toContain("'strict-dynamic'");
  expect(policy.match(/script-src[^;]*/)![0]).not.toContain("unsafe-inline");
  expect(policy).not.toBe(b.headers()["content-security-policy"]); // A repeated nonce protects nothing.

  await page.goto("/privacy");
  const ran = await page.evaluate(() => {
    const s = document.createElement("div");
    s.innerHTML = '<img src="x" onerror="window.hacked = 1">';
    document.body.append(s);
    return new Promise((r) => setTimeout(() => r("hacked" in window), 500));
  });
  expect(ran).toBe(false);
});

test("public pages and the health check answer", async ({ page, request }) => {
  for (const [path, heading] of [["/privacy", "Privacy"], ["/terms", "Terms of use"], ["/login", "Sign in"]]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
  }
  expect(await (await request.get("/api/health")).json()).toMatchObject({ status: "ok", pdf: "up" });
  for (const path of ["/robots.txt", "/sitemap.xml", "/opengraph-image"]) expect((await request.get(path)).status(), path).toBe(200);
});
