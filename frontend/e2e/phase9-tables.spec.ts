import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Phase 9C.1 table management (LIVE backend :3101, synthetic owner fixture
 * from backend/.tmp-p9c1-fixture.mjs): add/edit/disable/enable/regenerate/
 * download/delete via the real Tables UI, plus duplicate-number API error
 * surfacing. Run with --workers=1.
 */

const API_BASE = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const TOKEN_KEY = "tabletap.token";

function meta(): { email: string; password: string } {
  return JSON.parse(readFileSync(join(process.env.TEMP ?? ".", "opencode", "p9c1-meta.json"), "utf8"));
}

async function loginToken(): Promise<string> {
  const m = meta();
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: m.email, password: m.password }),
  });
  expect(res.status, "fixture owner login").toBe(200);
  return ((await res.json()) as { data: { token: string } }).data.token;
}

async function gotoTables(page: Page, token: string): Promise<void> {
  if (!API_BASE.includes(":3101")) {
    throw new Error(`Refusing unsafe E2E API target "${API_BASE}" (want port 3101).`);
  }
  if (!page.url().startsWith("http")) {
    await page.goto("/", { waitUntil: "domcontentloaded" });
  }
  await page.evaluate(
    ({ key, t }: { key: string; t: string }) => sessionStorage.setItem(key, t),
    { key: TOKEN_KEY, t: token },
  );
  await page.goto("/restaurant/tables");
}

const tableCard = (page: Page, number: number) =>
  page.locator("article", { hasText: `Table ${number}` }).first();

test.describe.serial("Phase 9C table management (live)", () => {
  let token: string;
  test.beforeAll(async () => {
    token = await loginToken();
  });

  test("tables list renders the empty state for a fresh owner", async ({ page }) => {
    await gotoTables(page, token);
    await expect(page.getByRole("heading", { name: /^tables$/i })).toBeVisible();
    await expect(page.getByText(/no tables yet/i)).toBeVisible();
  });

  test("add table via modal renders card with QR and status", async ({ page }) => {
    await gotoTables(page, token);
    await page.getByRole("button", { name: /^add table$/i }).first().click();

    const dialog = page.getByRole("dialog", { name: /add table/i });
    await expect(dialog).toBeVisible();
    await dialog.locator("#table-number").fill("21");
    await dialog.locator("#table-capacity").fill("6");
    await dialog.getByRole("button", { name: /^add table$/i }).click();

    const created = tableCard(page, 21);
    await expect(created).toBeVisible({ timeout: 15000 });
    await expect(created.getByText("6 seats")).toBeVisible();
    await expect(created.getByText("Available").first()).toBeVisible();
    await expect(created.getByAltText("QR code for table 21")).toBeVisible();
  });

  test("duplicate table number surfaces the API error and keeps the modal open", async ({ page }) => {
    await gotoTables(page, token);
    await page.getByRole("button", { name: /^add table$/i }).first().click();

    const dialog = page.getByRole("dialog", { name: /add table/i });
    await dialog.locator("#table-number").fill("21");
    await dialog.locator("#table-capacity").fill("4");
    await dialog.getByRole("button", { name: /^add table$/i }).click();

    await expect(page.getByRole("alert").first()).toBeVisible({ timeout: 15000 });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Close").click();
    await expect(page.locator("article", { hasText: "Table 21" })).toHaveCount(1);
  });

  test("edit table capacity persists", async ({ page }) => {
    await gotoTables(page, token);
    await tableCard(page, 21).getByLabel("Edit table 21").click();

    const dialog = page.getByRole("dialog", { name: /edit table/i });
    await expect(dialog).toBeVisible();
    await dialog.locator("#table-capacity").fill("8");
    await dialog.getByRole("button", { name: /save changes/i }).click();

    await expect(tableCard(page, 21).getByText("8 seats")).toBeVisible({ timeout: 15000 });
  });

  test("disable and re-enable a table via the switch", async ({ page }) => {
    await gotoTables(page, token);
    const card = tableCard(page, 21);

    await card.getByLabel("Disable table 21").click();
    await expect(card.getByText(/disabled — no new orders/i)).toBeVisible({ timeout: 15000 });

    await card.getByLabel("Enable table 21").click();
    await expect(card.getByText(/enabled — accepts orders/i)).toBeVisible({ timeout: 15000 });
  });

  test("regenerate rotates the QR code image", async ({ page }) => {
    await gotoTables(page, token);
    const card = tableCard(page, 21);
    const img = card.getByAltText("QR code for table 21");
    await expect(img).toBeVisible();

    const before = await img.getAttribute("src");
    await card.getByRole("button", { name: /regenerate/i }).click();
    await expect
      .poll(async () => img.getAttribute("src"), { timeout: 15000 })
      .not.toBe(before);
    await expect(img).toBeVisible();
  });

  test("download produces the table QR PNG", async ({ page }) => {
    await gotoTables(page, token);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      tableCard(page, 21).getByRole("button", { name: /download/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("tabletap-table-21-qr.png");
  });

  test("delete removes the table card", async ({ page }) => {
    await gotoTables(page, token);
    await tableCard(page, 21).getByLabel("Delete table 21").click();
    await expect(tableCard(page, 21)).toHaveCount(0);
    await expect(page.getByText(/no tables yet/i)).toBeVisible();
  });
});
