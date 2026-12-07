import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../core/db.js";
import { asyncHandler, notFound } from "../../core/errors.js";
import { authUser, branchFilter, ensureBranchAccess } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { getPagination, paginated, parseDate } from "../../core/money.js";
import { runIdempotent } from "../../core/idempotency.js";
import {
  cancelSalesOrder,
  confirmSalesOrder,
  createSalesOrder,
  issueSalesInvoice,
} from "./sales.service.js";

export const salesOrdersRouter = Router();

const lineSchema = z.object({
  itemId: z.string().min(1),
  quantity: z.coerce.number().positive().max(1_000_000),
  unitPrice: z.coerce.number().min(0).max(1_000_000_000),
  taxRate: z.coerce.number().min(0).max(100).default(0),
});

const createSchema = z.object({
  warehouseId: z.string().min(1),
  customerName: z.string().trim().min(2).max(200),
  customerEmail: z.string().email().max(200).optional().or(z.literal("")).nullable(),
  lines: z.array(lineSchema).min(1).max(100),
});

salesOrdersRouter.get(
  "/",
  requirePermission("so:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize, skip, take } = getPagination(req);
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const branch = branchFilter(auth);
    const where = {
      organizationId: auth.organizationId,
      ...(branch ? { branchId: branch } : {}),
      ...(status ? { status: status as never } : {}),
      ...(q
        ? {
            OR: [
              { number: { contains: q, mode: "insensitive" as const } },
              { customerName: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      prisma.salesOrder.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        include: {
          warehouse: { select: { id: true, name: true } },
          _count: { select: { lines: true, invoices: true } },
        },
      }),
      prisma.salesOrder.count({ where }),
    ]);
    res.json(paginated(data, total, page, pageSize));
  }),
);

salesOrdersRouter.post(
  "/",
  requirePermission("so:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = createSchema.parse(req.body);
    const result = await runIdempotent(req, "POST /sales-orders", async () => {
      const so = await createSalesOrder(
        auth,
        {
          warehouseId: body.warehouseId,
          customerName: body.customerName,
          customerEmail: body.customerEmail || null,
          lines: body.lines,
        },
        req,
      );
      return { statusCode: 201, body: so };
    });
    res.status(result.statusCode).json(result.body);
  }),
);

salesOrdersRouter.get(
  "/:id",
  requirePermission("so:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const so = await prisma.salesOrder.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
      include: {
        lines: { include: { item: true } },
        warehouse: true,
        createdBy: { select: { id: true, name: true } },
        invoices: { include: { payments: true }, orderBy: { createdAt: "desc" } },
      },
    });
    if (!so) throw notFound("Sales order not found");
    ensureBranchAccess(auth, so.branchId);
    res.json(so);
  }),
);

salesOrdersRouter.post(
  "/:id/confirm",
  requirePermission("so:write"),
  asyncHandler(async (req, res) => {
    const so = await confirmSalesOrder(authUser(req), req.params.id, req);
    res.json(so);
  }),
);

salesOrdersRouter.post(
  "/:id/invoice",
  requirePermission("so:invoice"),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        invoiceDate: z.string().optional(),
        dueDate: z.string().optional(),
      })
      .parse(req.body ?? {});
    const invoice = await issueSalesInvoice(
      authUser(req),
      req.params.id,
      {
        invoiceDate: body.invoiceDate ? parseDate(body.invoiceDate, "invoiceDate") : undefined,
        dueDate: body.dueDate ? parseDate(body.dueDate, "dueDate") : undefined,
      },
      req,
    );
    res.status(201).json(invoice);
  }),
);

salesOrdersRouter.post(
  "/:id/cancel",
  requirePermission("so:write"),
  asyncHandler(async (req, res) => {
    const so = await cancelSalesOrder(authUser(req), req.params.id, req);
    res.json(so);
  }),
);
