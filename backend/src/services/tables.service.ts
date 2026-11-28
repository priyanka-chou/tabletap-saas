import type { Table } from "../generated/prisma/client.js";
import { tableRepository } from "../repositories/tables.repository.js";
import { AppError } from "../error/AppError.js";
import type {
  CreateTableInput,
  UpdateTableInput,
  TableStatus,
} from "../validations/tables.validation.js";

/**
 * Tables service — business rules for the Tables module.
 *
 * - All operations are scoped to a single restaurant.
 * - Uniqueness of (restaurantId, number) is enforced by the DB; the global
 *   error middleware maps P2002 → 409 with a field hint.
 */

/** List every table for a restaurant, ordered by number. */
export async function getTables(restaurantId: string): Promise<Table[]> {
  return tableRepository.findManyByRestaurantId(restaurantId);
}

/**
 * Create a new table. The number must be unique within the restaurant.
 *
 * @throws AppError (404) when the restaurant does not exist (FK violation →
 *   P2003 → 404-equivalent by the global error middleware).
 */
export async function createTable(
  restaurantId: string,
  data: CreateTableInput,
): Promise<Table> {
  return tableRepository.create(restaurantId, data);
}

/**
 * Update a table's number, capacity, and/or status.
 *
 * @throws AppError (404) when the table does not exist or belongs to a
 *   different restaurant.
 */
export async function updateTable(
  restaurantId: string,
  id: string,
  data: UpdateTableInput,
): Promise<Table> {
  const table = await tableRepository.findTableByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!table) {
    throw new AppError("Table not found", 404);
  }
  return tableRepository.update(restaurantId, id, data);
}

/** Fast-path status change for the inline buttons on the Tables page. */
export async function updateTableStatus(
  restaurantId: string,
  id: string,
  status: TableStatus,
): Promise<Table> {
  const table = await tableRepository.findTableByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!table) {
    throw new AppError("Table not found", 404);
  }
  return tableRepository.update(restaurantId, id, { status });
}

/**
 * Delete a table. The DB cascade on Order.tableId → SET NULL means
 * existing orders on that table keep working (tableId just becomes null).
 *
 * @throws AppError (404) when the table does not exist or belongs to a
 *   different restaurant.
 */
export async function deleteTable(
  restaurantId: string,
  id: string,
): Promise<{ id: string; deleted: boolean }> {
  const table = await tableRepository.findTableByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!table) {
    throw new AppError("Table not found", 404);
  }
  await tableRepository.delete(restaurantId, id);
  return { id, deleted: true };
}
