import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../core/db.js";
import { asyncHandler, notFound } from "../../core/errors.js";
import { authUser, branchFilter, ensureBranchAccess } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { getPagination, paginated } from "../../core/money.js";
import { runIdempotent } from "../../core/idempotency.js";
import { createGoodsReceipt } from "./gr.service.js";

export const goodsReceiptsRouter = Router();

const schema = z.object({
  poId: z.string().min(1),
  warehouseId: z.string().optional(),
  notes: z.string().max(1000).optional().nullable(),
  lines: z
    .array(
      z.object({
        poLineId: z.string().min(1),
        quantity: z.coerce.number().positive().max(1_000_000),
      }),
    )
    .min(1)
    .max(100),
});

goodsReceiptsRouter.get(
  "/",
  requirePermission("gr:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize, skip, take } = getPagination(req);
    const poId = typeof req.query.poId === "string" ? req.query.poId : undefined;
    const branch = branchFilter(auth);
    const where = {
      organizationId: auth.organizationId,
      ...(branch ? { branchId: branch } : {}),
      ...(poId ? { poId } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.goodsReceipt.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        include: {
          po: { include: { vendor: { select: { name: true } }, warehouse: { select: { name: true } } } },
          _count: { select: { lines: true } },
        },
      }),
      prisma.goodsReceipt.count({ where }),
    ]);
    res.json(paginated(data, total, page, pageSize));
  }),
);

goodsReceiptsRouter.get(
  "/:id",
  requirePermission("gr:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const receipt = await prisma.goodsReceipt.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
      include: {
        lines: { include: { item: true, poLine: true } },
        po: { include: { vendor: true } },
        warehouse: true,
        receivedBy: { select: { id: true, name: true } },
      },
    });
    if (!receipt) throw notFound("Goods receipt not found");
    ensureBranchAccess(auth, receipt.branchId);
    res.json(receipt);
  }),
);

goodsReceiptsRouter.post(
  "/",
  requirePermission("gr:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = schema.parse(req.body);
    const result = await runIdempotent(req, "POST /goods-receipts", async () => {
      const receipt = await createGoodsReceipt(auth, body, req);
      return { statusCode: 201, body: receipt };
    });
    res.status(result.statusCode).json(result.body);
  }),
);
