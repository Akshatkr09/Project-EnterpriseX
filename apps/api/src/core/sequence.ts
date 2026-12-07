import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";

/**
 * Concurrency-safe document numbering. The upsert takes a row lock, so two
 * simultaneous requests can never receive the same number.
 */
export async function nextNumber(
  tx: Prisma.TransactionClient,
  organizationId: string,
  type: string,
  prefix: string,
  date = new Date(),
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ value: number }>>`
    INSERT INTO "DocumentSequence" ("id", "organizationId", "type", "value")
    VALUES (${randomUUID()}, ${organizationId}, ${type}, 1)
    ON CONFLICT ("organizationId", "type")
    DO UPDATE SET "value" = "DocumentSequence"."value" + 1
    RETURNING "value"
  `;
  const value = rows[0]?.value ?? 1;
  return `${prefix}-${date.getUTCFullYear()}-${String(value).padStart(5, "0")}`;
}
