-- AlterTable: menu_categories.restaurantId ON DELETE RESTRICT -> CASCADE.
-- Categories are owned children of their restaurant, so deleting a
-- restaurant takes its categories with it. Menu items are unaffected:
-- menu_items.categoryId remains ON DELETE RESTRICT, so a category in
-- use still cannot be deleted underneath its items.
-- Rollback: recreate the FK with ON DELETE RESTRICT.
ALTER TABLE "menu_categories" DROP CONSTRAINT "menu_categories_restaurantId_fkey";
ALTER TABLE "menu_categories" ADD CONSTRAINT "menu_categories_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
