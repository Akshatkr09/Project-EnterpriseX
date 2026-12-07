import { Prisma } from "@prisma/client";
import { conflict } from "../core/errors.js";
import { money, num, qty } from "../core/money.js";

type Tx = Prisma.TransactionClient;

/** Serialises stock calculations per warehouse+item for the transaction. */
export async function lockStock(tx: Tx, warehouseId: string, itemId: string) {
  await tx.$queryRaw<Array<{ lock: string }>>`
    SELECT pg_advisory_xact_lock(hashtext(${`${warehouseId}:${itemId}`}))::text AS lock
  `;
}

export async function stockBalance(
  tx: Tx,
  organizationId: string,
  warehouseId: string,
  itemId: string,
) {
  const agg = await tx.stockMovement.aggregate({
    where: { organizationId, warehouseId, itemId },
    _sum: { quantity: true, value: true },
  });
  const quantity = num(agg._sum.quantity);
  const value = num(agg._sum.value);
  const averageCost = quantity > 0 ? value / quantity : 0;
  return { quantity, value, averageCost };
}

export async function recordMovement(
  tx: Tx,
  input: {
    organizationId: string;
    warehouseId: string;
    itemId: string;
    type: "RECEIPT" | "ISSUE" | "ADJUSTMENT";
    quantity: number;
    unitCost: number;
    refType: string;
    refId: string;
    createdById: string;
    createdAt?: Date;
  },
) {
  const quantity = qty(input.quantity);
  const value = money(new Prisma.Decimal(quantity).mul(input.unitCost));
  return tx.stockMovement.create({
    data: {
      organizationId: input.organizationId,
      warehouseId: input.warehouseId,
      itemId: input.itemId,
      type: input.type,
      quantity,
      unitCost: money(input.unitCost),
      value,
      refType: input.refType,
      refId: input.refId,
      createdById: input.createdById,
      createdAt: input.createdAt,
    },
  });
}

export async function requireStock(
  tx: Tx,
  organizationId: string,
  warehouseId: string,
  itemId: string,
  requested: number,
) {
  const balance = await stockBalance(tx, organizationId, warehouseId, itemId);
  if (balance.quantity + 0.0005 < requested) {
    throw conflict("Insufficient stock for this item", {
      itemId,
      requested,
      available: balance.quantity,
    });
  }
  return balance;
}
