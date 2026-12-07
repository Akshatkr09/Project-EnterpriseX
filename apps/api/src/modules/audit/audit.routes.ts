import { Router } from "express";
import { prisma } from "../../core/db.js";
import { asyncHandler } from "../../core/errors.js";
import { authUser } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { getPagination, paginated, parseDate } from "../../core/money.js";

export const auditRouter = Router();

auditRouter.get(
  "/",
  requirePermission("audit:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize, skip, take } = getPagination(req);
    const entityType = typeof req.query.entityType === "string" ? req.query.entityType : undefined;
    const action = typeof req.query.action === "string" ? req.query.action : undefined;
    const actorId = typeof req.query.actorId === "string" ? req.query.actorId : undefined;
    const from = typeof req.query.from === "string" ? parseDate(req.query.from, "from") : undefined;
    const to = typeof req.query.to === "string" ? parseDate(req.query.to, "to") : undefined;
    const where = {
      organizationId: auth.organizationId,
      ...(entityType ? { entityType } : {}),
      ...(action ? { action } : {}),
      ...(actorId ? { actorId } : {}),
      ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        include: { actor: { select: { id: true, name: true, email: true, role: true } } },
      }),
      prisma.auditLog.count({ where }),
    ]);
    res.json(paginated(data, total, page, pageSize));
  }),
);
