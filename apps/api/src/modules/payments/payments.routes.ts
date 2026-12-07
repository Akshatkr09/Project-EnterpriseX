import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../core/db.js";
import { asyncHandler, notFound } from "../../core/errors.js";
import { authUser, branchFilter } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { getPagination, paginated, parseDate } from "../../core/money.js";
import { runIdempotent } from "../../core/idempotency.js";
import { applyPayment } from "./payments.service.js";

export const paymentsRouter = Router();

const schema = z.object({
  invoiceType: z.enum(["PURCHASE", "SALES"]),
  invoiceId: z.string().min(1),
  amount: z.coerce.number().positive().max(1_000_000_000),
  method: z.enum(["BANK_TRANSFER", "CARD", "CASH", "OTHER"]).default("BANK_TRANSFER"),
  reference: z.string().trim().max(100).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
  paymentDate: z.string().optional(),
});

paymentsRouter.get(
  "/",
  requirePermission("payment:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize, skip, take } = getPagination(req);
    const direction = typeof req.query.direction === "string" ? req.query.direction : undefined;
    const branch = branchFilter(auth);
    const where = {
      organizationId: auth.organizationId,
      ...(branch ? { branchId: branch } : {}),
      ...(direction ? { direction: direction as never } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.payment.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        include: {
          vendorInvoice: { select: { id: true, number: true, vendor: { select: { name: true } } } },
          salesInvoice: { select: { id: true, number: true, customerName: true } },
          createdBy: { select: { id: true, name: true } },
        },
      }),
      prisma.payment.count({ where }),
    ]);
    res.json(paginated(data, total, page, pageSize));
  }),
);

paymentsRouter.post(
  "/",
  requirePermission("payment:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = schema.parse(req.body);
    const result = await runIdempotent(req, "POST /payments", async () => {
      const payment = await applyPayment({
        organizationId: auth.organizationId,
        actorId: auth.id,
        invoiceType: body.invoiceType,
        invoiceId: body.invoiceId,
        amount: body.amount,
        method: body.method,
        reference: body.reference ?? null,
        notes: body.notes ?? null,
        paymentDate: body.paymentDate ? parseDate(body.paymentDate, "paymentDate") : undefined,
        request: req,
      });
      return { statusCode: 201, body: payment };
    });
    res.status(result.statusCode).json(result.body);
  }),
);

paymentsRouter.get(
  "/:id",
  requirePermission("payment:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const payment = await prisma.payment.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
      include: { vendorInvoice: true, salesInvoice: true, createdBy: { select: { name: true } } },
    });
    if (!payment) throw notFound("Payment not found");
    res.json(payment);
  }),
);
