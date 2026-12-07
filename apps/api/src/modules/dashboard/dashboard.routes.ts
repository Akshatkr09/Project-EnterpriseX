import { Router } from "express";
import { prisma } from "../../core/db.js";
import { asyncHandler } from "../../core/errors.js";
import { authUser } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { num } from "../../core/money.js";

export const dashboardRouter = Router();

dashboardRouter.get(
  "/",
  requirePermission("dashboard:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const organizationId = auth.organizationId;
    const since = new Date();
    since.setUTCMonth(since.getUTCMonth() - 5);
    since.setUTCDate(1);
    since.setUTCHours(0, 0, 0, 0);

    const [
      pendingApprovals,
      pendingPurchaseOrders,
      stockAggregate,
      arAggregate,
      apAggregate,
      items,
      recentAudit,
      groupedStock,
      revenueSeries,
    ] = await Promise.all([
      prisma.approval.count({ where: { organizationId, status: "PENDING" } }),
      prisma.purchaseOrder.count({
        where: { organizationId, status: { in: ["PENDING_APPROVAL", "APPROVED", "PARTIALLY_RECEIVED"] } },
      }),
      prisma.stockMovement.aggregate({
        where: { organizationId },
        _sum: { quantity: true, value: true },
      }),
      prisma.salesInvoice.aggregate({
        where: { organizationId, status: { in: ["ISSUED", "PARTIALLY_PAID"] } },
        _sum: { total: true, paidAmount: true },
      }),
      prisma.vendorInvoice.aggregate({
        where: { organizationId, status: { in: ["MATCHED", "PARTIALLY_PAID"] } },
        _sum: { total: true, paidAmount: true },
      }),
      prisma.item.findMany({
        where: { organizationId, isActive: true },
        select: { id: true, sku: true, name: true, reorderLevel: true },
      }),
      prisma.auditLog.findMany({
        where: { organizationId },
        orderBy: { createdAt: "desc" },
        take: 8,
        include: { actor: { select: { name: true, role: true } } },
      }),
      prisma.stockMovement.groupBy({
        by: ["itemId"],
        where: { organizationId },
        _sum: { quantity: true, value: true },
      }),
      prisma.$queryRaw<Array<{ month: string; revenue: string | null; expense: string | null }>>`
        SELECT to_char(j."date", 'YYYY-MM') AS month,
               SUM(CASE WHEN a."type" = 'REVENUE' THEN l."credit" - l."debit" ELSE 0 END) AS revenue,
               SUM(CASE WHEN a."type" = 'EXPENSE' THEN l."debit" - l."credit" ELSE 0 END) AS expense
        FROM "JournalEntry" j
        JOIN "JournalLine" l ON l."entryId" = j."id"
        JOIN "Account" a ON a."id" = l."accountId"
        WHERE j."organizationId" = ${organizationId}
          AND j."status" = 'POSTED'
          AND j."date" >= ${since}
        GROUP BY 1
        ORDER BY 1
      `,
    ]);

    const itemMap = new Map(items.map((item) => [item.id, item]));
    const lowStock = groupedStock
      .map((row) => ({
        item: itemMap.get(row.itemId),
        quantity: num(row._sum.quantity),
      }))
      .filter((row) => row.item && row.quantity <= row.item.reorderLevel)
      .sort((a, b) => a.quantity - b.quantity)
      .slice(0, 6)
      .map((row) => ({
        sku: row.item!.sku,
        name: row.item!.name,
        quantity: Number(row.quantity.toFixed(3)),
        reorderLevel: row.item!.reorderLevel,
      }));

    const arOutstanding = num(arAggregate._sum.total) - num(arAggregate._sum.paidAmount);
    const apOutstanding = num(apAggregate._sum.total) - num(apAggregate._sum.paidAmount);

    res.json({
      kpis: {
        pendingApprovals,
        pendingPurchaseOrders,
        inventoryValue: Number(num(stockAggregate._sum.value).toFixed(2)),
        inventoryQuantity: Number(num(stockAggregate._sum.quantity).toFixed(3)),
        receivableOutstanding: Number(arOutstanding.toFixed(2)),
        payableOutstanding: Number(apOutstanding.toFixed(2)),
      },
      lowStock,
      recentActivity: recentAudit,
      series: revenueSeries.map((row) => ({
        month: row.month,
        revenue: Number(row.revenue ?? 0),
        expense: Number(row.expense ?? 0),
      })),
    });
  }),
);
