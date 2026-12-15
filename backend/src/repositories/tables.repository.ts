import { prisma } from "../config/prisma.js";
import type { Prisma, Table, Restaurant } from "../generated/prisma/client.js";

/**
 * Table repository — database operations for the Table model.
 *
 * All queries are scoped by restaurantId so a restaurant can never access
 * another restaurant's tables. Uniqueness of (restaurantId, number) is
 * enforced by the DB constraint and surfaced as P2002 → 409 by the global
 * error middleware.
 */

export interface CreateTableData {
  number: number;
  capacity: number;
  status: string;
  enabled?: boolean;
  qrToken?: string;
}

export interface UpdateTableData {
  number?: number;
  capacity?: number;
  status?: string;
  enabled?: boolean;
  qrToken?: string;
}

export interface TableRepository {
  findManyByRestaurantId(restaurantId: string): Promise<Table[]>;
  findTableByRestaurantAndId(
    restaurantId: string,
    id: string,
  ): Promise<Table | null>;
  findTableByRestaurantAndNumber(
    restaurantId: string,
    number: number,
  ): Promise<Table | null>;
  /**
   * Look up a table by its QR token, joining through to the owning
   * restaurant. Used by the public customer flow to resolve which
   * restaurant + table a scanned token belongs to — the token is the only
   * thing the client is trusted to supply. Returns null for an unknown or
   * already-regenerated token.
   */
  findByQrToken(qrToken: string): Promise<(Table & { restaurant: Restaurant }) | null>;
  create(
    restaurantId: string,
    data: CreateTableData,
    tx?: Prisma.TransactionClient,
  ): Promise<Table>;
  update(
    restaurantId: string,
    id: string,
    data: UpdateTableData,
  ): Promise<Table>;
  delete(restaurantId: string, id: string): Promise<void>;
}

export class TableRepositoryImpl implements TableRepository {
  async findManyByRestaurantId(restaurantId: string): Promise<Table[]> {
    return prisma.table.findMany({
      where: { restaurantId },
      orderBy: { number: "asc" },
    });
  }

  async findTableByRestaurantAndId(
    restaurantId: string,
    id: string,
  ): Promise<Table | null> {
    return prisma.table.findFirst({
      where: { id, restaurantId },
    });
  }

  async findTableByRestaurantAndNumber(
    restaurantId: string,
    number: number,
  ): Promise<Table | null> {
    return prisma.table.findFirst({
      where: { restaurantId, number },
    });
  }

  async create(
    restaurantId: string,
    data: CreateTableData,
    tx?: Prisma.TransactionClient,
  ): Promise<Table> {
    return (tx ?? prisma).table.create({
      data: {
        ...data,
        restaurantId,
        // Default the operational status for new tables when the caller does
        // not supply one.
        status: data.status ?? "Available",
      },
    });
  }

  /**
   * Resolve a table (and its owning restaurant) from a QR token. The token
   * is unique across all restaurants, so this is a global lookup — the
   * restaurant is reached via the relation, never trusted from the client.
   */
  async findByQrToken(
    qrToken: string,
  ): Promise<(Table & { restaurant: Restaurant }) | null> {
    return prisma.table.findFirst({
      where: { qrToken },
      include: { restaurant: true },
    });
  }

  async update(
    restaurantId: string,
    id: string,
    data: UpdateTableData,
  ): Promise<Table> {
    await this.assertTableBelongsToRestaurant(restaurantId, id);
    return prisma.table.update({
      where: { id },
      data,
    });
  }

  async delete(restaurantId: string, id: string): Promise<void> {
    await this.assertTableBelongsToRestaurant(restaurantId, id);
    await prisma.table.delete({
      where: { id },
    });
  }

  /**
   * Scoped lookup that throws P2025-equivalent when the table does not
   * exist or belongs to a different restaurant. Mirrors the menu
   * repository's ownership pattern.
   */
  private async assertTableBelongsToRestaurant(
    restaurantId: string,
    id: string,
  ): Promise<void> {
    const found = await prisma.table.findFirst({
      where: { id, restaurantId },
      select: { id: true },
    });
    if (!found) {
      const error = new Error("Record to update or delete does not exist.");
      (error as { code?: string }).code = "P2025";
      throw error;
    }
  }
}

export const tableRepository: TableRepository = new TableRepositoryImpl();
