import { Router } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../../core/db.js";
import { config } from "../../core/config.js";
import { asyncHandler, badRequest, unauthorized } from "../../core/errors.js";
import { logger } from "../../core/logger.js";
import { applyPayment } from "../payments/payments.service.js";

export const webhooksRouter = Router();

const eventSchema = z.object({
  eventId: z.string().min(4).max(100),
  type: z.literal("payment.succeeded"),
  invoiceId: z.string().min(1),
  amount: z.coerce.number().positive().max(1_000_000_000),
  reference: z.string().max(100).optional(),
});

/**
 * Payment provider webhook. The raw body is signed with HMAC-SHA256. Events
 * are recorded by provider event id, so provider retries never double-post a
 * payment; failed events can be retried safely.
 */
webhooksRouter.post(
  "/payment-events",
  asyncHandler(async (req, res) => {
    const signature = req.header("x-webhook-signature") ?? "";
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const expected = createHmac("sha256", config.WEBHOOK_SECRET).update(raw).digest("hex");
    const provided = signature.replace(/^sha256=/, "").toLowerCase();
    const valid =
      provided.length === expected.length &&
      timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
    if (!valid) throw unauthorized("Invalid webhook signature");

    const body = eventSchema.parse(req.body);
    const existing = await prisma.webhookEvent.findUnique({ where: { eventId: body.eventId } });
    if (existing?.status === "PROCESSED") {
      res.json({ received: true, duplicate: true });
      return;
    }

    if (!existing) {
      await prisma.webhookEvent.create({
        data: {
          eventId: body.eventId,
          type: body.type,
          payload: body as unknown as Prisma.InputJsonValue,
          status: "FAILED",
        },
      });
    }

    const invoice = await prisma.salesInvoice.findUnique({
      where: { id: body.invoiceId },
      select: { id: true, organizationId: true, createdById: true },
    });
    if (!invoice) throw badRequest("Unknown invoice reference");

    try {
      const payment = await applyPayment({
        organizationId: invoice.organizationId,
        actorId: invoice.createdById,
        invoiceType: "SALES",
        invoiceId: invoice.id,
        amount: body.amount,
        reference: body.reference ?? body.eventId,
        source: "WEBHOOK",
        notes: `Provider event ${body.eventId}`,
      });
      await prisma.webhookEvent.update({
        where: { eventId: body.eventId },
        data: { status: "PROCESSED", processedAt: new Date() },
      });
      res.json({ received: true, paymentNumber: payment.number });
    } catch (error) {
      logger.warn("Webhook payment processing failed", {
        eventId: body.eventId,
        error: error instanceof Error ? error.message : String(error),
      });
      await prisma.webhookEvent.update({
        where: { eventId: body.eventId },
        data: { status: "FAILED" },
      });
      throw error;
    }
  }),
);
