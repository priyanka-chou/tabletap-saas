import { test, expect, type Page } from "@playwright/test";

/**
 * Kitchen board pagination — fully mocked at the network layer.
 *
 * The orders endpoint is intercepted and slices a fake dataset by
 * status/page/pageSize exactly like the backend (newest-first), so these
 * tests verify the frontend's per-column pagination wiring, totals, and
 * column refresh after status changes without touching the real database.
 * Socket.IO is not exercised live here (no server event can be injected
 * without a real order write); the kitchen's socket handlers refetch via
 * the same REST paths asserted here.
 */

interface Row {
  id: string;
  number: number;
  status: string;
  placedAt: string;
  tableId: string;
  table: { id: string; number: number } | null;
  items: Array<{ id: string; name: string; quantity: number; price: number; status: string }>;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  paymentMethod: string | null;
  paymentStatus: string | null;
  notes: string | null;
  completedAt: string | null;
}

type Counts = Record<string, { count: number; start: number }>;

const DEFAULT_COUNTS: Counts = {
  New: { count: 25, start: 101 },
  Preparing: { count: 12, start: 201 },
  Ready: { count: 0, start: 0 },
  Served: { count: 3, start: 301 },
  Completed: { count: 12, start: 401 },
};

const STATUS_TIME_BASE: Record<string, number> = {
  New: 10_000,
  Preparing: 9_000,
  Ready: 8_000,
  Served: 7_000,
  Completed: 6_000,
};

function makeDataset(counts: Counts): Row[] {
  const rows: Row[] = [];
  for (const [status, { count, start }] of Object.entries(counts)) {
    for (let i = 0; i < count; i++) {
      const number = start + i;
      rows.push({
        id: `order-${number}`,
        number,
        status,
        // Ascending within a status (backend `placedAt desc` puts the highest
        // number first); per-status bases keep ranges disjoint so an order
        // moved from New (#125) outranks existing Preparing orders (#201+).
        placedAt: new Date(
          Date.UTC(2026, 11, 1, 10, 0, 0) + ((STATUS_TIME_BASE[status] ?? 0) + number) * 60_000,
        ).toISOString(),
        tableId: "table-1",
        table: { id: "table-1", number: 1 },
        items: [{ id: `line-${number}`, name: "Test Burger", quantity: 1, price: 100, status: "Active" }],
        subtotal: 100,
        tax: 0,
        discount: 0,
        total: 100,
        paymentMethod: null,
        paymentStatus: null,
        notes: null,
        completedAt: null,
      });
    }
  }
  return rows;
}

async function mockKitchenApis(page: Page, counts: Counts = DEFAULT_COUNTS) {
  const dataset = makeDataset(counts);
  const envelope = (data: unknown) => JSON.stringify({ success: true, message: "ok", data });

  await page.route("**/api/auth/me", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: envelope({
        id: "user-1",
        name: "Owner",
        email: "owner@test.local",
        role: "OWNER",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        restaurantName: "Testaurant",
        isVerified: true,
        restaurant: null,
        subscription: null,
      }),
    });
  });

  await page.route("**/api/notifications**", async (route) => {
    const isUnread = route.request().url().includes("unread-count");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: envelope(
        isUnread
          ? { count: 0 }
          : { notifications: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 } },
      ),
    });
  });

  await page.route("**/api/orders**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();

    if (method === "PATCH") {
      // Path is /api/orders/:id/status — the id is the second-to-last segment.
      const segments = url.pathname.split("/").filter(Boolean);
      const id = segments[segments.length - 2];
      const body = route.request().postDataJSON() as { status?: string };
      const row = dataset.find((r) => r.id === id);
      if (row && body.status) row.status = body.status;
      await route.fulfill({ status: 200, contentType: "application/json", body: envelope(row ?? null) });
      return;
    }

    const status = url.searchParams.get("status");
    const filtered = dataset
      .filter((r) => !status || r.status === status)
      .sort((a, b) => b.placedAt.localeCompare(a.placedAt));

    if (url.searchParams.has("page") || url.searchParams.has("pageSize")) {
      const pageNum = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("pageSize") ?? "20");
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const orders = filtered.slice((pageNum - 1) * pageSize, pageNum * pageSize);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: envelope({ orders, pagination: { page: pageNum, pageSize, total, totalPages } }),
      });
      return;
    }

    // Legacy bare-list shape (layout pending-count fetch).
    const limit = Number(url.searchParams.get("limit") ?? "0");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: envelope(limit > 0 ? filtered.slice(0, limit) : filtered),
    });
  });
}

async function gotoKitchen(page: Page, counts?: Counts) {
  await mockKitchenApis(page, counts);
  await page.goto("/login");
  await page.evaluate(() => window.sessionStorage.setItem("tabletap.token", "mock-token"));
  await page.goto("/restaurant/kitchen");
}

const column = (page: Page, label: string) =>
  page.locator(`section[aria-label="${label} orders"]`);

test("per-column pagination: navigation, totals, and empty columns", async ({ page }) => {
  await gotoKitchen(page);

  const newCol = column(page, "New");
  await expect(newCol.getByText("#125", { exact: true })).toBeVisible();
  await expect(newCol.getByText("#116", { exact: true })).toBeVisible();
  await expect(newCol.getByText("#115", { exact: true })).toHaveCount(0);
  await expect(newCol.getByText(/25 orders · Page 1 of 3/)).toBeVisible();
  await expect(newCol.getByRole("button", { name: "Previous New page" })).toBeDisabled();

  await newCol.getByRole("button", { name: "Next New page" }).click();
  await expect(newCol.getByText("#115", { exact: true })).toBeVisible();
  await expect(newCol.getByText("#125", { exact: true })).toHaveCount(0);
  await expect(newCol.getByText(/25 orders · Page 2 of 3/)).toBeVisible();

  await newCol.getByRole("button", { name: "Previous New page" }).click();
  await expect(newCol.getByText(/25 orders · Page 1 of 3/)).toBeVisible();
  await expect(newCol.getByText("#125", { exact: true })).toBeVisible();

  const prepCol = column(page, "Preparing");
  await expect(prepCol.getByText(/12 orders · Page 1 of 2/)).toBeVisible();
  await prepCol.getByRole("button", { name: "Next Preparing page" }).click();
  await expect(prepCol.getByText(/12 orders · Page 2 of 2/)).toBeVisible();
  await expect(prepCol.getByText("#201", { exact: true })).toBeVisible();
  await expect(prepCol.getByRole("button", { name: "Next Preparing page" })).toBeDisabled();

  const servedCol = column(page, "Served");
  await expect(servedCol.getByText(/3 orders · Page 1 of 1/)).toBeVisible();
  await expect(servedCol.getByRole("button", { name: "Next Served page" })).toBeDisabled();

  const readyCol = column(page, "Ready");
  await expect(readyCol.getByText(/0 orders · Page 1 of 1/)).toBeVisible();
  await expect(readyCol.getByText("No orders")).toBeVisible();
});

test("advancing an order refreshes source and destination column counts", async ({ page }) => {
  await gotoKitchen(page);

  const newCol = column(page, "New");
  const prepCol = column(page, "Preparing");
  await expect(newCol.getByText(/25 orders/)).toBeVisible();
  await expect(prepCol.getByText(/12 orders/)).toBeVisible();

  const card = page.locator("article", { hasText: "#125" });
  await card.getByRole("button", { name: /move to preparing/i }).click();

  await expect(newCol.getByText(/24 orders/)).toBeVisible();
  await expect(newCol.getByText("#125", { exact: true })).toHaveCount(0);
  await expect(prepCol.getByText(/13 orders/)).toBeVisible();
  await expect(prepCol.getByText("#125", { exact: true })).toBeVisible();
});

test("emptying the last page clamps back to the previous page", async ({ page }) => {
  await gotoKitchen(page, {
    New: { count: 0, start: 0 },
    Preparing: { count: 0, start: 0 },
    Ready: { count: 0, start: 0 },
    Served: { count: 11, start: 301 },
    Completed: { count: 0, start: 0 },
  });

  const servedCol = column(page, "Served");
  await expect(servedCol.getByText(/11 orders · Page 1 of 2/)).toBeVisible();
  await servedCol.getByRole("button", { name: "Next Served page" }).click();
  await expect(servedCol.getByText(/11 orders · Page 2 of 2/)).toBeVisible();
  await expect(servedCol.getByText("#301", { exact: true })).toBeVisible();

  // Advance the sole page-2 order to Completed: Served drops to one page
  // and the column must clamp to page 1 instead of stranding on page 2.
  const card = page.locator("article", { hasText: "#301" });
  await card.getByRole("button", { name: /move to completed/i }).click();

  await expect(servedCol.getByText(/10 orders · Page 1 of 1/)).toBeVisible();
  await expect(servedCol.getByText("#301", { exact: true })).toHaveCount(0);
  await expect(column(page, "Completed").getByText(/1 order · Page 1 of 1/)).toBeVisible();
});
