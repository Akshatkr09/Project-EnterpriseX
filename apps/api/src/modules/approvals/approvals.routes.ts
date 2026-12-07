import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../core/db.js";
import { asyncHandler, badRequest, notFound } from "../../core/errors.js";
import { authUser } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { getPagination, paginated } from "../../core/money.js";
import { decidePurchaseOrder } from "../purchase-orders/po.service.js";

export const approvalsRouter = Router();

approvalsRouter.get(
  "/",
  requirePermission("approvals:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize, skip, take } = getPagination(req);
    const status = typeof req.query.status === "string" ? req.query.status : "PENDING";
    const where = {
      organizationId: auth.organizationId,
      ...(status === "ALL" ? {} : { status: status as never }),
    };
    const [approvals, total] = await Promise.all([
      prisma.approval.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        include: {
          requestedBy: { select: { id: true, name: true, role: true } },
          decidedBy: { select: { id: true, name: true } },
        },
      }),
      prisma.approval.count({ where }),
    ]);

    const poIds = approvals.filter((row) => row.entityType === "PurchaseOrder").map((row) => row.entityId);
    const purchaseOrders = poIds.length
      ? await prisma.purchaseOrder.findMany({
          where: { id: { in: poIds }, organizationId: auth.organizationId },
          select: {
            id: true,
            number: true,
            status: true,
            vendor: { select: { name: true } },
            warehouse: { select: { name: true } },
          },
        })
      : [];
    const poMap = new Map(purchaseOrders.map((po) => [po.id, po]));

    res.json(
      paginated(
        approvals.map((approval) => ({
          ...approval,
          entity: poMap.get(approval.entityId) ?? null,
        })),
        total,
        page,
        pageSize,
      ),
    );
  }),
);

approvalsRouter.post(
  "/:id/approve",
  requirePermission("po:approve"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = z.object({ note: z.string().max(500).optional() }).parse(req.body ?? {});
    const approval = await prisma.approval.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId, status: "PENDING" },
    });
    if (!approval) throw notFound("Pending approval not found");
    if (approval.entityType !== "PurchaseOrder") {
      throw badRequest("This approval type is not supported by this endpoint");
    }
    const po = await decidePurchaseOrder(auth, approval.entityId, "APPROVED", body.note, req);
    res.json({ approval, purchaseOrder: po });
  }),
);

approvalsRouter.post(
  "/:id/reject",
  requirePermission("po:approve"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = z.object({ note: z.string().max(500).optional() }).parse(req.body ?? {});
    const approval = await prisma.approval.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId, status: "PENDING" },
    });
    if (!approval) throw notFound("Pending approval not found");
    if (approval.entityType !== "PurchaseOrder") {
      throw badRequest("This approval type is not supported by this endpoint");
    }
    const po = await decidePurchaseOrder(auth, approval.entityId, "REJECTED", body.note, req);
    res.json({ approval, purchaseOrder: po });
  }),
);
