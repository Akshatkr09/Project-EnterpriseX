import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../core/db.js";
import { asyncHandler, notFound } from "../../core/errors.js";
import { authUser, branchFilter, ensureBranchAccess } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { getPagination, paginated, parseDate } from "../../core/money.js";
import { runIdempotent } from "../../core/idempotency.js";
import {
  cancelPurchaseOrder,
  createPurchaseOrder,
  decidePurchaseOrder,
  submitPurchaseOrder,
  updatePurchaseOrder,
} from "./po.service.js";

export const purchaseOrdersRouter = Router();

const lineSchema = z.object({
  itemId: z.string().min(1),
  quantity: z.coerce.number().positive().max(1_000_000),
  unitPrice: z.coerce.number().min(0).max(1_000_000_000),
  taxRate: z.coerce.number().min(0).max(100).default(0),
});

const createSchema = z.object({
  vendorId: z.string().min(1),
  warehouseId: z.string().min(1),
  expectedDate: z.string().optional().nullable(),
  notes: z.string().max(1000).optional().nullable(),
  lines: z.array(lineSchema).min(1).max(100),
});

purchaseOrdersRouter.get(
  "/",
  requirePermission("po:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize, skip, take } = getPagination(req);
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const vendorId = typeof req.query.vendorId === "string" ? req.query.vendorId : undefined;
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const branch = branchFilter(auth);

    const where = {
      organizationId: auth.organizationId,
      ...(branch ? { branchId: branch } : {}),
      ...(status ? { status: status as never } : {}),
      ...(vendorId ? { vendorId } : {}),
      ...(q
        ? {
            OR: [
              { number: { contains: q, mode: "insensitive" as const } },
              { vendor: { name: { contains: q, mode: "insensitive" as const } } },
            ],
          }
        : {}),
    };

    const [data, total] = await Promise.all([
      prisma.purchaseOrder.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        include: {
          vendor: { select: { id: true, name: true, code: true } },
          warehouse: { select: { id: true, name: true, code: true } },
          _count: { select: { lines: true, goodsReceipts: true, invoices: true } },
        },
      }),
      prisma.purchaseOrder.count({ where }),
    ]);
    res.json(paginated(data, total, page, pageSize));
  }),
);

purchaseOrdersRouter.post(
  "/",
  requirePermission("po:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = createSchema.parse(req.body);
    const result = await runIdempotent(req, "POST /purchase-orders", async () => {
      const po = await createPurchaseOrder(
        auth,
        {
          vendorId: body.vendorId,
          warehouseId: body.warehouseId,
          expectedDate: body.expectedDate ? parseDate(body.expectedDate, "expectedDate") : null,
          notes: body.notes ?? null,
          lines: body.lines,
        },
        req,
      );
      return { statusCode: 201, body: po };
    });
    res.status(result.statusCode).json(result.body);
  }),
);

purchaseOrdersRouter.get(
  "/:id",
  requirePermission("po:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const po = await prisma.purchaseOrder.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
      include: {
        vendor: true,
        warehouse: true,
        branch: true,
        createdBy: { select: { id: true, name: true, email: true } },
        approvedBy: { select: { id: true, name: true } },
        lines: { include: { item: true } },
        goodsReceipts: { include: { lines: true }, orderBy: { createdAt: "desc" } },
        invoices: { include: { payments: true }, orderBy: { createdAt: "desc" } },
      },
    });
    if (!po) throw notFound("Purchase order not found");
    ensureBranchAccess(auth, po.branchId);
    res.json(po);
  }),
);

purchaseOrdersRouter.patch(
  "/:id",
  requirePermission("po:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = createSchema.partial().extend({ lines: z.array(lineSchema).min(1).optional() }).parse(req.body);
    const updated = await updatePurchaseOrder(auth, req.params.id, {
      vendorId: body.vendorId,
      warehouseId: body.warehouseId,
      expectedDate:
        body.expectedDate === undefined
          ? undefined
          : body.expectedDate
            ? parseDate(body.expectedDate, "expectedDate")
            : null,
      notes: body.notes,
      lines: body.lines,
    }, req);
    res.json(updated);
  }),
);

purchaseOrdersRouter.post(
  "/:id/submit",
  requirePermission("po:submit"),
  asyncHandler(async (req, res) => {
    const updated = await submitPurchaseOrder(authUser(req), req.params.id, req);
    res.json(updated);
  }),
);

purchaseOrdersRouter.post(
  "/:id/approve",
  requirePermission("po:approve"),
  asyncHandler(async (req, res) => {
    const body = z.object({ note: z.string().max(500).optional() }).parse(req.body ?? {});
    const updated = await decidePurchaseOrder(authUser(req), req.params.id, "APPROVED", body.note, req);
    res.json(updated);
  }),
);

purchaseOrdersRouter.post(
  "/:id/reject",
  requirePermission("po:approve"),
  asyncHandler(async (req, res) => {
    const body = z.object({ note: z.string().max(500).optional() }).parse(req.body ?? {});
    const updated = await decidePurchaseOrder(authUser(req), req.params.id, "REJECTED", body.note, req);
    res.json(updated);
  }),
);

purchaseOrdersRouter.post(
  "/:id/cancel",
  requirePermission("po:write"),
  asyncHandler(async (req, res) => {
    const updated = await cancelPurchaseOrder(authUser(req), req.params.id, req);
    res.json(updated);
  }),
);
