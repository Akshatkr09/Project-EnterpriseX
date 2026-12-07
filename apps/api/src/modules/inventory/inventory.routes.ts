import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../core/db.js";
import { asyncHandler, badRequest, notFound } from "../../core/errors.js";
import {
  authUser,
  branchFilter,
  ensureBranchAccess,
  ensureWarehouseAccess,
} from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { getPagination, money, num, paginated } from "../../core/money.js";
import { audit } from "../../core/audit.js";
import { postJournal } from "../../services/journal.service.js";
import { lockStock, recordMovement, stockBalance } from "../../services/stock.service.js";

export const inventoryRouter = Router();

inventoryRouter.get(
  "/balances",
  requirePermission("inventory:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize } = getPagination(req);
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const warehouseId = typeof req.query.warehouseId === "string" ? req.query.warehouseId : undefined;

    const warehouses = await prisma.warehouse.findMany({
      where: {
        organizationId: auth.organizationId,
        ...(warehouseId ? { id: warehouseId } : {}),
        ...(branchFilter(auth) ? { branchId: branchFilter(auth)! } : {}),
        ...(auth.role === "WAREHOUSE" && auth.warehouseId ? { id: auth.warehouseId } : {}),
      },
    });
    const warehouseIds = warehouses.map((warehouse) => warehouse.id);
    if (!warehouseIds.length) {
      res.json(paginated([], 0, page, pageSize));
      return;
    }
    const grouped = await prisma.stockMovement.groupBy({
      by: ["itemId", "warehouseId"],
      where: { organizationId: auth.organizationId, warehouseId: { in: warehouseIds } },
      _sum: { quantity: true, value: true },
    });
    const itemIds = [...new Set(grouped.map((row) => row.itemId))];
    const items = await prisma.item.findMany({
      where: {
        organizationId: auth.organizationId,
        id: { in: itemIds },
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: "insensitive" as const } },
                { sku: { contains: q, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
    });
    const itemMap = new Map(items.map((item) => [item.id, item]));
    const warehouseMap = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse]));
    const rows = grouped
      .filter((row) => itemMap.has(row.itemId))
      .map((row) => {
        const item = itemMap.get(row.itemId)!;
        const quantity = num(row._sum.quantity);
        const value = num(row._sum.value);
        return {
          itemId: row.itemId,
          sku: item.sku,
          itemName: item.name,
          unit: item.unit,
          reorderLevel: item.reorderLevel,
          warehouseId: row.warehouseId,
          warehouseName: warehouseMap.get(row.warehouseId)?.name ?? "",
          quantity: Number(quantity.toFixed(3)),
          value: Number(value.toFixed(2)),
          averageCost: quantity > 0 ? Number((value / quantity).toFixed(2)) : 0,
          lowStock: quantity <= item.reorderLevel,
        };
      })
      .sort((a, b) => a.itemName.localeCompare(b.itemName));

    const start = (page - 1) * pageSize;
    res.json(paginated(rows.slice(start, start + pageSize), rows.length, page, pageSize));
  }),
);

inventoryRouter.get(
  "/movements",
  requirePermission("inventory:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize, skip, take } = getPagination(req);
    const itemId = typeof req.query.itemId === "string" ? req.query.itemId : undefined;
    const warehouseId = typeof req.query.warehouseId === "string" ? req.query.warehouseId : undefined;
    const where = {
      organizationId: auth.organizationId,
      ...(itemId ? { itemId } : {}),
      ...(warehouseId ? { warehouseId } : {}),
      ...(auth.role === "WAREHOUSE" && auth.warehouseId ? { warehouseId: auth.warehouseId } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        include: {
          item: { select: { sku: true, name: true } },
          warehouse: { select: { name: true } },
        },
      }),
      prisma.stockMovement.count({ where }),
    ]);
    res.json(paginated(data, total, page, pageSize));
  }),
);

inventoryRouter.post(
  "/adjustments",
  requirePermission("inventory:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = z
      .object({
        itemId: z.string().min(1),
        warehouseId: z.string().min(1),
        quantity: z.coerce.number().refine((value) => value !== 0, "Quantity cannot be zero"),
        unitCost: z.coerce.number().min(0).optional(),
        reason: z.string().trim().min(3).max(300),
      })
      .parse(req.body);

    const warehouse = await prisma.warehouse.findFirst({
      where: { id: body.warehouseId, organizationId: auth.organizationId },
    });
    if (!warehouse) throw notFound("Warehouse not found");
    ensureBranchAccess(auth, warehouse.branchId);
    ensureWarehouseAccess(auth, warehouse.id);
    const item = await prisma.item.findFirst({
      where: { id: body.itemId, organizationId: auth.organizationId, isActive: true },
    });
    if (!item) throw notFound("Item not found");

    const movement = await prisma.$transaction(async (tx) => {
      await lockStock(tx, body.warehouseId, body.itemId);
      const balance = await stockBalance(tx, auth.organizationId, body.warehouseId, body.itemId);
      if (body.quantity < 0 && balance.quantity + body.quantity < -0.0005) {
        throw badRequest("Adjustment would make stock negative", {
          available: Number(balance.quantity.toFixed(3)),
        });
      }
      const unitCost =
        body.unitCost ?? (balance.averageCost > 0 ? balance.averageCost : num(item.standardCost));
      const created = await recordMovement(tx, {
        organizationId: auth.organizationId,
        warehouseId: body.warehouseId,
        itemId: body.itemId,
        type: "ADJUSTMENT",
        quantity: body.quantity,
        unitCost,
        refType: "ADJUSTMENT",
        refId: `${auth.id}-${Date.now()}`,
        createdById: auth.id,
      });
      const value = Math.abs(Number(money(body.quantity * unitCost)));
      if (value > 0) {
        await postJournal(tx, {
          organizationId: auth.organizationId,
          branchId: warehouse.branchId,
          memo: `Inventory adjustment: ${body.reason}`,
          sourceType: "STOCK_ADJUSTMENT",
          sourceId: created.id,
          createdById: auth.id,
          lines:
            body.quantity > 0
              ? [
                  { accountCode: "1200", debit: value, description: body.reason },
                  { accountCode: "5300", credit: value, description: "Inventory adjustment" },
                ]
              : [
                  { accountCode: "5300", debit: value, description: "Inventory adjustment" },
                  { accountCode: "1200", credit: value, description: body.reason },
                ],
        });
      }
      await audit(tx, {
        organizationId: auth.organizationId,
        actorId: auth.id,
        action: "STOCK_ADJUSTED",
        entityType: "StockMovement",
        entityId: created.id,
        after: {
          itemId: body.itemId,
          warehouseId: body.warehouseId,
          quantity: body.quantity,
          unitCost,
          reason: body.reason,
        },
        request: req,
      });
      return created;
    });
    res.status(201).json(movement);
  }),
);
