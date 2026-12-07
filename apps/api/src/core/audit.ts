import type { Prisma, PrismaClient } from "@prisma/client";
import type { Request } from "express";

type Db = PrismaClient | Prisma.TransactionClient;

export interface AuditInput {
  organizationId: string;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  request?: Request;
}

function plain(value: unknown): unknown {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return { note: "unserialisable audit payload" };
  }
}

export async function audit(db: Db, input: AuditInput) {
  await db.auditLog.create({
    data: {
      organizationId: input.organizationId,
      actorId: input.actorId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: plain(input.before) as Prisma.InputJsonValue | undefined,
      after: plain(input.after) as Prisma.InputJsonValue | undefined,
      requestId: input.request?.requestId,
      ip: input.request?.ip,
    },
  });
}
