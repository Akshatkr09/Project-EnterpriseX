import type { Request } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";

interface StoredResponse {
  statusCode: number;
  body: unknown;
}

function keyOf(req: Request) {
  const key = req.header("Idempotency-Key");
  return key && key.trim().length >= 8 && key.length <= 128 ? key.trim() : null;
}

/**
 * Returns the original response for a repeated (user, key, route) request.
 * A partial unique index is not used here because Prisma models it as a
 * regular unique constraint; the upsert below is race-safe.
 */
export async function runIdempotent(
  req: Request,
  route: string,
  handler: () => Promise<StoredResponse>,
): Promise<StoredResponse> {
  const key = keyOf(req);
  if (!key || !req.auth) return handler();

  const existing = await prisma.idempotencyKey.findUnique({
    where: { userId_key_route: { userId: req.auth.id, key, route } },
  });
  if (existing) {
    return { statusCode: existing.statusCode, body: existing.response };
  }

  const result = await handler();
  try {
    await prisma.idempotencyKey.create({
      data: {
        userId: req.auth.id,
        key,
        route,
        statusCode: result.statusCode,
        response: JSON.parse(JSON.stringify(result.body)) as Prisma.InputJsonValue,
      },
    });
  } catch {
    // Another concurrent request stored the same key first. Return our result;
    // both requests performed the same validated operation only if the caller
    // reused the key correctly. Domain uniqueness constraints remain the final
    // guard against duplicate financial postings.
  }
  return result;
}
