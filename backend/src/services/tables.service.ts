import type { Table } from "../generated/prisma/client.js";
import { tableRepository } from "../repositories/tables.repository.js";
import { AppError } from "../error/AppError.js";
import { randomBytes } from "node:crypto";
import type {
  CreateTableInput,
  UpdateTableInput,
  TableStatus,
} from "../validations/tables.validation.js";
import {
  assertWithinPlanLimit,
  withPlanLimitLock,
} from "./planLimits.service.js";

/**
 * Tables service — business rules for the Tables module.
 *
 * - All operations are scoped to a single restaurant.
 * - Uniqueness of (restaurantId, number) is enforced by the DB; the global
 *   error middleware maps P2002 → 409 with a field hint.
 * - Each table carries a random, unique QR token (qrToken) generated here.
 *   The token is the customer-facing identifier: the QR encodes a URL with
 *   the token, and the public order flow resolves restaurant + table from
 *   the token only.
 */

/**
 * Generate an unpredictable, high-entropy QR token.
 *
 * Uses crypto.randomBytes so tokens are not sequential or guessable (we
 * explicitly do not reuse the table id or number as the token). 16 random
 * bytes → 32 hex chars is compact enough to fit comfortably in a scannable
 * QR while remaining effectively unique.
 */
export function generateQrToken(): string {
  return randomBytes(16).toString("hex");
}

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
  // Plan-limit gate (Phase 15): count-check + insert inside the shared
  // per-restaurant advisory-lock transaction, so concurrent creates
  // cannot jointly exceed the plan's maxTables. At-limit throws
  // 403 PLAN_LIMIT_REACHED; null limits are unlimited.
  return withPlanLimitLock(restaurantId, async (tx) => {
    await assertWithinPlanLimit(tx, restaurantId, "tables");
    // Every table gets a fresh, unique QR token and is enabled by default
    // so it is immediately usable for customer ordering.
    return tableRepository.create(
      restaurantId,
      {
        ...data,
        enabled: data.enabled ?? true,
        qrToken: generateQrToken(),
      },
      tx,
    );
  });
}

/**
 * Issue a brand-new QR token for a table, invalidating the previous one.
 * Used when a table's QR code is lost / compromised or when the owner
 * simply wants a fresh code. Ownership is enforced (404) when the table is
 * not the caller's.
 *
 * @throws AppError (404) when the table does not exist or belongs to a
 *   different restaurant.
 */
export async function regenerateTableQr(
  restaurantId: string,
  id: string,
): Promise<Table> {
  const table = await tableRepository.findTableByRestaurantAndId(
    restaurantId,
    id,
  );
  if (!table) {
    throw new AppError("Table not found", 404);
  }
  return tableRepository.update(restaurantId, id, {
    qrToken: generateQrToken(),
  });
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
