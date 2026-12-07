import { Router } from "express";
import type { Request, Response } from "express";
import { prisma } from "../../core/db.js";
import { asyncHandler } from "../../core/errors.js";
import { authUser } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";

export const metaRouter = Router();

metaRouter.get(
  "/",
  requirePermission("meta:read"),
  asyncHandler(async (req: Request, res: Response) => {
    const auth = authUser(req);
    const [organization, branches, warehouses, departments, vendors, items, accounts] =
      await Promise.all([
        prisma.organization.findUnique({ where: { id: auth.organizationId } }),
        prisma.branch.findMany({
          where: { organizationId: auth.organizationId },
          orderBy: { name: "asc" },
        }),
        prisma.warehouse.findMany({
          where: {
            organizationId: auth.organizationId,
            ...(auth.role === "WAREHOUSE" && auth.warehouseId
              ? { id: auth.warehouseId }
              : {}),
          },
          orderBy: { name: "asc" },
        }),
        prisma.department.findMany({
          where: { organizationId: auth.organizationId },
          orderBy: { name: "asc" },
        }),
        prisma.vendor.findMany({
          where: { organizationId: auth.organizationId, isActive: true },
          orderBy: { name: "asc" },
          take: 500,
        }),
        prisma.item.findMany({
          where: { organizationId: auth.organizationId, isActive: true },
          orderBy: { name: "asc" },
          take: 500,
        }),
        prisma.account.findMany({
          where: { organizationId: auth.organizationId, isActive: true },
          orderBy: { code: "asc" },
        }),
      ]);

    res.json({
      organization,
      branches,
      warehouses,
      departments,
      vendors,
      items,
      accounts,
      currentUser: auth,
    });
  }),
);
