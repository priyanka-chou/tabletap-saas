-- AlterTable: dynamic menu categories (Phase 19, step 1 of 2).
-- Additive only: creates menu_categories, adds nullable
-- menu_items.categoryId, backfills one category per distinct
-- (restaurantId, legacy category name), and points every existing
-- menu item at its category. The legacy menu_items.category string
-- column is preserved (kept in sync by the service layer during the
-- transition); no rows are deleted or rewritten.
-- Rollback: ALTER TABLE "menu_items" DROP CONSTRAINT "menu_items_categoryId_fkey";
--           ALTER TABLE "menu_items" DROP COLUMN "categoryId";
--           DROP TABLE "menu_categories";

-- CreateTable
CREATE TABLE "menu_categories" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "menu_categories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "menu_categories_restaurantId_name_key" ON "menu_categories"("restaurantId", "name");

-- CreateIndex
CREATE INDEX "menu_categories_restaurantId_idx" ON "menu_categories"("restaurantId");

-- AddForeignKey
ALTER TABLE "menu_categories" ADD CONSTRAINT "menu_categories_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable (additive, nullable during the transition)
ALTER TABLE "menu_items" ADD COLUMN "categoryId" TEXT;

-- Backfill: one category per distinct (restaurant, legacy category name),
-- sortOrder by first appearance within the restaurant.
INSERT INTO "menu_categories" ("id", "restaurantId", "name", "sortOrder", "active", "createdAt", "updatedAt")
SELECT
    'backfill-' || md5(distinct_cat."restaurantId" || ':' || distinct_cat."name"),
    distinct_cat."restaurantId",
    distinct_cat."name",
    (ROW_NUMBER() OVER (PARTITION BY distinct_cat."restaurantId" ORDER BY distinct_cat.first_at) - 1)::INTEGER,
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM (
    SELECT "restaurantId", category AS "name", MIN("createdAt") AS first_at
    FROM "menu_items"
    GROUP BY "restaurantId", category
) AS distinct_cat;

-- Backfill: point every existing item at its category.
UPDATE "menu_items" AS mi
SET "categoryId" = mc."id"
FROM "menu_categories" AS mc
WHERE mc."restaurantId" = mi."restaurantId"
  AND mc."name" = mi."category";

-- CreateIndex
CREATE INDEX "menu_items_categoryId_idx" ON "menu_items"("categoryId");

-- AddForeignKey (RESTRICT: a referenced category can never silently vanish)
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "menu_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
