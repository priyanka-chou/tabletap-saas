import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

/**
 * PHASE 19 — mocked unit tests for dynamic menu categories:
 *   - name validation (trim/empty/length), sortOrder/active typing
 *   - reorder payload validation (duplicates, empty, blank ids)
 *   - resolveCategoryForItem: by id, by legacy name (insensitive),
 *     cross-tenant/missing → 404, inactive → 400, neither → 400
 *   - delete blocked while referenced → 409 CATEGORY_IN_USE
 *   - create duplicate (case-insensitive) → 409
 * Prisma delegates are stubbed — no database required.
 *
 * Run: npm run build && node --test test/phase19-categories-unit.test.mjs
 */

const { prisma } = await import("../dist/config/prisma.js");
const {
  validateCreateMenuCategory,
  validateUpdateMenuCategory,
  validateReorderCategories,
  validateDeleteMenuCategory,
} = await import("../dist/validations/menuCategories.validation.js");
const {
  createCategory,
  deleteCategory,
  resolveCategoryForItem,
} = await import("../dist/services/menuCategories.service.js");

const originals = {
  categoryFindFirst: prisma.menuCategory.findFirst,
  categoryFindMany: prisma.menuCategory.findMany,
  categoryAggregate: prisma.menuCategory.aggregate,
  categoryCreate: prisma.menuCategory.create,
  itemCount: prisma.menuItem.count,
  transaction: prisma.$transaction,
};

afterEach(() => {
  prisma.menuCategory.findFirst = originals.categoryFindFirst;
  prisma.menuCategory.findMany = originals.categoryFindMany;
  prisma.menuCategory.aggregate = originals.categoryAggregate;
  prisma.menuCategory.create = originals.categoryCreate;
  prisma.menuItem.count = originals.itemCount;
  prisma.$transaction = originals.transaction;
});

// ── Validation ──────────────────────────────────────────────────────────────

test("validation: create trims names, rejects empty and over-long", () => {
  assert.deepEqual(validateCreateMenuCategory({ name: "  Beverages " }), {
    name: "Beverages",
  });
  assert.throws(() => validateCreateMenuCategory({ name: "   " }), /non-empty/);
  assert.throws(() => validateCreateMenuCategory({}), /non-empty/);
  assert.throws(
    () => validateCreateMenuCategory({ name: "x".repeat(41) }),
    /at most 40/,
  );
  assert.throws(
    () => validateCreateMenuCategory({ name: "Ok", sortOrder: -1 }),
    /sortOrder/,
  );
});

test("validation: update fields typed strictly", () => {
  assert.deepEqual(
    validateUpdateMenuCategory({ active: false, sortOrder: 3 }),
    { sortOrder: 3, active: false },
  );
  assert.throws(
    () => validateUpdateMenuCategory({ active: "yes" }),
    /boolean/,
  );
  assert.throws(
    () => validateUpdateMenuCategory({ sortOrder: 1.5 }),
    /sortOrder/,
  );
});

test("validation: reorder rejects duplicates/empties/blanks", () => {
  assert.deepEqual(validateReorderCategories({ order: [" a ", "b"] }), {
    order: ["a", "b"],
  });
  assert.throws(() => validateReorderCategories({ order: [] }), /non-empty/);
  assert.throws(
    () => validateReorderCategories({ order: ["a", "a"] }),
    /duplicate/,
  );
  assert.throws(
    () => validateReorderCategories({ order: [""] }),
    /non-empty string/,
  );
});

test("validation: delete reassignment id trimmed/optional", () => {
  assert.deepEqual(validateDeleteMenuCategory(undefined), {});
  assert.deepEqual(validateDeleteMenuCategory({}), {});
  assert.deepEqual(
    validateDeleteMenuCategory({ reassignToCategoryId: " cat-1 " }),
    { reassignToCategoryId: "cat-1" },
  );
  assert.throws(
    () => validateDeleteMenuCategory({ reassignToCategoryId: "  " }),
    /non-empty/,
  );
});

// ── resolveCategoryForItem ──────────────────────────────────────────────────

function stubTx(row) {
  return { menuCategory: { findFirst: async () => row } };
}

const CATEGORY = { id: "cat-1", restaurantId: "rest-1", name: "Beverages", active: true };

test("resolve: by id returns canonical row; missing → 404; inactive → 400", async () => {
  assert.deepEqual(
    await resolveCategoryForItem("rest-1", { categoryId: "cat-1" }, stubTx(CATEGORY)),
    { id: "cat-1", name: "Beverages" },
  );
  await assert.rejects(
    resolveCategoryForItem("rest-1", { categoryId: "nope" }, stubTx(null)),
    (e) => e.status === 404,
  );
  await assert.rejects(
    resolveCategoryForItem(
      "rest-1",
      { categoryId: "cat-1" },
      stubTx({ ...CATEGORY, active: false }),
    ),
    (e) => e.status === 400 && /inactive/i.test(e.message),
  );
});

test("resolve: by legacy name (insensitive); unknown name → 400; zero-categories lazily seeds defaults", async () => {
  const found = await resolveCategoryForItem(
    "rest-1",
    { categoryName: "beverages" },
    stubTx(CATEGORY),
  );
  assert.equal(found.id, "cat-1");

  // Restaurant already has categories → unknown name is a strict 400.
  await assert.rejects(
    resolveCategoryForItem(
      "rest-1",
      { categoryName: "Nope" },
      {
        menuCategory: {
          findFirst: async () => null,
          count: async () => 4,
        },
      },
    ),
    (e) => e.status === 400,
  );

  // Zero categories → legacy defaults are seeded, then resolution succeeds.
  let findCalls = 0;
  const seeded = await resolveCategoryForItem(
    "rest-1",
    { categoryName: "Starters" },
    {
      menuCategory: {
        findFirst: async () => {
          findCalls += 1;
          return findCalls > 1
            ? { id: "cat-starters", name: "Starters", active: true }
            : null;
        },
        count: async () => 0,
        createMany: async () => ({ count: 4 }),
      },
    },
  );
  assert.deepEqual(seeded, { id: "cat-starters", name: "Starters" });

  await assert.rejects(
    resolveCategoryForItem("rest-1", {}, stubTx(CATEGORY)),
    (e) => e.status === 400,
  );
});

// ── Service guards ──────────────────────────────────────────────────────────

test("create: case-insensitive duplicate name → 409", async () => {
  prisma.menuCategory.findFirst = async () => CATEGORY; // insensitive hit
  await assert.rejects(
    createCategory("rest-1", { name: "beverages" }),
    (e) => e.status === 409,
  );
});

test("delete: referenced category without reassignment → 409 CATEGORY_IN_USE", async () => {
  prisma.menuCategory.findFirst = async () => CATEGORY;
  prisma.$transaction = async (cb) =>
    cb({
      menuItem: { count: async () => 3 },
      menuCategory: { delete: async () => ({}) },
    });
  await assert.rejects(
    deleteCategory("rest-1", "cat-1"),
    (e) => e.status === 409 && e.code === "CATEGORY_IN_USE",
  );
});

test("delete: reassignment to self → 400", async () => {
  prisma.menuCategory.findFirst = async () => CATEGORY;
  await assert.rejects(
    deleteCategory("rest-1", "cat-1", "cat-1"),
    (e) => e.status === 400,
  );
});
