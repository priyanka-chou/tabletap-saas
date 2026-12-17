import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

/**
 * Phase 9C notifications + expired-subscription UI:
 *  - LIVE (real backend :3101): unread badge from persisted notifications,
 *    dropdown listing, per-item mark-read, read-all, and a live
 *    notification:new arrival updating the badge without reload.
 *  - MOCKED socket (Engine.IO polling interception): the same
 *    notification:new event delivered twice inserts only one entry.
 *  - LIVE expired subscription: BillingPage shows EXPIRED while billing
 *    stays reachable, and a gated feature page surfaces the backend's
 *    expiry error (there is no dedicated banner in the product).
 * Fixtures: backend/.tmp-p9rest-fixture.mjs. Run with --workers=1.
 */

const API_BASE = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const TOKEN_KEY = "tabletap.token";

type Meta = {
  notif: { email: string; password: string; qrToken: string; itemId: string };
  expired: { email: string; password: string };
};

function meta(): Meta {
  return JSON.parse(readFileSync(join(process.env.TEMP ?? ".", "opencode", "p9rest-meta.json"), "utf8"));
}

async function loginViaApi(email: string, password: string): Promise<string> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status, `login ${email}`).toBe(200);
  return ((await res.json()) as { data: { token: string } }).data.token;
}

async function loginInBrowser(page: Page, token: string): Promise<void> {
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
}

async function placePublicOrder(qrToken: string, itemId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/public/qr/${qrToken}/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items: [{ menuItemId: itemId, quantity: 1 }],
      orderKey: randomBytes(16).toString("hex"),
    }),
  });
  expect(res.status, "public order for notification").toBe(201);
}

const bell = (page: Page) => page.getByRole("button", { name: /notifications, \d+ unread/i });

test.describe.serial("Phase 9C notifications (live)", () => {
  test("badge, dropdown, mark-read and read-all against real notifications", async ({ page }) => {
    const m = meta();
    const token = await loginViaApi(m.notif.email, m.notif.password);
    await loginInBrowser(page, token);
    await page.goto("/restaurant/dashboard");

    await expect(bell(page)).toHaveAttribute("aria-label", /0 unread/);

    // Two real orders -> two persisted ORDER_NEW notifications (live socket
    // increments as they arrive).
    await placePublicOrder(m.notif.qrToken, m.notif.itemId);
    await placePublicOrder(m.notif.qrToken, m.notif.itemId);
    await expect
      .poll(async () => bell(page).getAttribute("aria-label"), { timeout: 15000 })
      .toContain("2 unread");

    await bell(page).click();
    await expect(page.getByText(/new order received/i).first()).toBeVisible();
    await expect(page.getByText(/2 unread/).first()).toBeVisible();

    // The layout's new-order toast (top-right) can overlay the dropdown;
    // dismiss it via its close button before interacting with rows.
    const closeToast = page.getByRole("button", { name: "Close notification", exact: true });
    for (let i = 0; i < 3; i++) {
      if (!(await closeToast.first().isVisible().catch(() => false))) break;
      await closeToast.first().click();
    }

    // Mark one read by clicking its row: badge drops to 1.
    await page.getByRole("button", { name: /new order received/i }).first().click();
    await expect
      .poll(async () => bell(page).getAttribute("aria-label"), { timeout: 15000 })
      .toContain("1 unread");

    // Read-all zeroes the badge.
    await page.getByRole("button", { name: /read all/i }).click();
    await expect
      .poll(async () => bell(page).getAttribute("aria-label"), { timeout: 15000 })
      .toContain("0 unread");

    // Live arrival increments again without a reload.
    await placePublicOrder(m.notif.qrToken, m.notif.itemId);
    await expect
      .poll(async () => bell(page).getAttribute("aria-label"), { timeout: 15000 })
      .toContain("1 unread");
  });
});

test.describe("Phase 9C notifications (mocked socket dedupe)", () => {
  test("duplicate notification:new with the same id inserts only one entry", async ({ page }) => {
    const envelope = (data: unknown) => JSON.stringify({ success: true, message: "ok", data });

    await page.route("**/api/auth/me", (r) =>
      r.fulfill({
        status: 200,
        contentType: "application/json",
        body: envelope({
          id: "user-1", name: "Owner", email: "owner@test.local", role: "OWNER",
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
          restaurantName: "Testaurant", isVerified: true, restaurant: null, subscription: null,
        }),
      }),
    );
    // Single branching handler (route precedence would otherwise let the
    // general pattern shadow the unread-count one and produce NaN).
    await page.route("**/api/notifications**", (r) => {
      const isCount = r.request().url().includes("/notifications/unread-count");
      return r.fulfill({
        status: 200,
        contentType: "application/json",
        body: envelope(
          isCount
            ? { count: 0 }
            : { notifications: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 } },
        ),
      });
    });
    await page.route("**/api/orders**", (r) => {
      // Mirror the real backend shapes: paginated envelope only when
      // page/pageSize are present; bare array otherwise (layout's
      // pending-count fetch uses the legacy shape).
      const url = new URL(r.request().url());
      const paginated = url.searchParams.has("page") || url.searchParams.has("pageSize");
      return r.fulfill({
        status: 200,
        contentType: "application/json",
        body: envelope(
          paginated
            ? { orders: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 } }
            : [],
        ),
      });
    });
    await page.route("**/api/dashboard**", (r) =>
      r.fulfill({
        status: 200,
        contentType: "application/json",
        body: envelope({
          today: { totalOrders: 0, completedOrders: 0, pendingOrders: 0, revenue: 0 },
          recentOrders: [], topItems: [],
        }),
      }),
    );

    // Minimal Engine.IO polling server: handshake, connect ack, then the
    // SAME notification:new event twice (duplicate delivery).
    const dupEvent = `42["notification:new",${JSON.stringify({
      id: "dup-notif-1",
      restaurantId: "rest-mock",
      orderId: "order-mock",
      type: "ORDER_NEW",
      title: "New order received",
      message: "Order #9 · Table 4 has been placed.",
      isRead: false,
      tableNumber: 4,
      createdAt: new Date().toISOString(),
    })}]`;
    let pollGets = 0;
    await page.route("**/socket.io/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === "POST") {
        await route.fulfill({ status: 200, contentType: "text/plain", body: "ok" });
        return;
      }
      pollGets++;
      const sid = url.searchParams.get("sid");
      if (!sid) {
        await route.fulfill({
          status: 200,
          contentType: "text/plain",
          body: `0{"sid":"ms1","upgrades":[],"pingInterval":60000,"pingTimeout":30000,"maxPayload":1000000}`,
        });
        return;
      }
      const body =
        pollGets === 2 ? `40{"sid":"ms1"}` : pollGets === 3 || pollGets === 4 ? dupEvent : "2";
      // Deliver events only after the app has mounted and registered its
      // socket listeners (avoids racing the auth-loading guard).
      if (pollGets === 3 || pollGets === 4) {
        await new Promise((r) => setTimeout(r, 700));
      }
      await route.fulfill({ status: 200, contentType: "text/plain", body });
    });

    await page.goto("/login");
    await page.evaluate(() => window.sessionStorage.setItem("tabletap.token", "mock-token"));
    await page.goto("/restaurant/dashboard");

    await expect(bell(page)).toHaveAttribute("aria-label", /0 unread/);
    // Both duplicate deliveries arrive; badge must stop at 1.
    await expect
      .poll(async () => bell(page).getAttribute("aria-label"), { timeout: 15000 })
      .toContain("1 unread");
    await page.waitForTimeout(1500);
    await expect(bell(page)).toHaveAttribute("aria-label", /1 unread/);

    await bell(page).click();
    await expect(page.getByText(/new order received/i)).toHaveCount(1);
  });
});

test.describe.serial("Phase 9C expired subscription (live)", () => {
  test("BillingPage shows EXPIRED and stays reachable; feature pages surface the backend expiry error", async ({ page }) => {
    const m = meta();
    const token = await loginViaApi(m.expired.email, m.expired.password);
    await loginInBrowser(page, token);

    await page.goto("/restaurant/billing");
    await expect(page.getByRole("heading", { name: /billing/i })).toBeVisible();
    await expect(page.getByText(/expired/i).first()).toBeVisible();
    await expect(page.getByText(/current plan/i).first()).toBeVisible();

    await page.goto("/restaurant/menu");
    await expect(page.getByRole("alert").first()).toContainText(/subscription has expired/i, {
      timeout: 15000,
    });

    // Billing remains reachable for renewal.
    await page.goto("/restaurant/billing");
    await expect(page.getByRole("heading", { name: /billing/i })).toBeVisible();
  });
});
