import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../core/db.js";
import { asyncHandler, notFound } from "../../core/errors.js";
import { authUser } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { audit } from "../../core/audit.js";
import { getPagination, paginated } from "../../core/money.js";

export const itemsRouter = Router();

const itemSchema = z.object({
  sku: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9-]+$/),
  name: z.string().trim().min(2).max(200),
  unit: z.string().trim().min(1).max(20).default("unit"),
  standardCost: z.coerce.number().min(0).max(1_000_000_000),
  salePrice: z.coerce.number().min(0).max(1_000_000_000),
  reorderLevel: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

itemsRouter.get(
  "/",
  requirePermission("inventory:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize, skip, take } = getPagination(req);
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const where = {
      organizationId: auth.organizationId,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" as const } },
              { sku: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      prisma.item.findMany({ where, orderBy: { name: "asc" }, skip, take }),
      prisma.item.count({ where }),
    ]);
    res.json(paginated(data, total, page, pageSize));
  }),
);

itemsRouter.post(
  "/",
  requirePermission("inventory:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = itemSchema.parse(req.body);
    const item = await prisma.item.create({
      data: {
        organizationId: auth.organizationId,
        sku: body.sku.toUpperCase(),
        name: body.name,
        unit: body.unit,
        standardCost: body.standardCost,
        salePrice: body.salePrice,
        reorderLevel: body.reorderLevel,
      },
    });
    await audit(prisma, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "ITEM_CREATED",
      entityType: "Item",
      entityId: item.id,
      after: item,
      request: req,
    });
    res.status(201).json(item);
  }),
);

itemsRouter.patch(
  "/:id",
  requirePermission("inventory:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = itemSchema.partial().extend({ isActive: z.boolean().optional() }).parse(req.body);
    const existing = await prisma.item.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
    });
    if (!existing) throw notFound("Item not found");
    const updated = await prisma.item.update({
      where: { id: existing.id },
      data: {
        ...(body.sku ? { sku: body.sku.toUpperCase() } : {}),
        ...(body.name ? { name: body.name } : {}),
        ...(body.unit ? { unit: body.unit } : {}),
        ...(body.standardCost !== undefined ? { standardCost: body.standardCost } : {}),
        ...(body.salePrice !== undefined ? { salePrice: body.salePrice } : {}),
        ...(body.reorderLevel !== undefined ? { reorderLevel: body.reorderLevel } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      },
    });
    await audit(prisma, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "ITEM_UPDATED",
      entityType: "Item",
      entityId: updated.id,
      before: existing,
      after: updated,
      request: req,
    });
    res.json(updated);
  }),
);
