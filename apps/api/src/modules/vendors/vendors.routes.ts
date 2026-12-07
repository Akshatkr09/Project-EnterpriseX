import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../core/db.js";
import { asyncHandler, notFound } from "../../core/errors.js";
import { authUser } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { audit } from "../../core/audit.js";
import { getPagination, paginated } from "../../core/money.js";

export const vendorsRouter = Router();

const vendorSchema = z.object({
  code: z.string().trim().min(2).max(30).regex(/^[A-Za-z0-9-]+$/, "Use letters, numbers and hyphens"),
  name: z.string().trim().min(2).max(200),
  email: z.string().email().max(200).optional().or(z.literal("")),
  phone: z.string().trim().max(40).optional().or(z.literal("")),
  taxId: z.string().trim().max(40).optional().or(z.literal("")),
  address: z.string().trim().max(500).optional().or(z.literal("")),
});

vendorsRouter.get(
  "/",
  requirePermission("vendors:read"),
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
              { code: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      prisma.vendor.findMany({
        where,
        orderBy: { name: "asc" },
        skip,
        take,
        include: { _count: { select: { purchaseOrders: true, invoices: true } } },
      }),
      prisma.vendor.count({ where }),
    ]);
    res.json(paginated(data, total, page, pageSize));
  }),
);

vendorsRouter.get(
  "/:id",
  requirePermission("vendors:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const vendor = await prisma.vendor.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
      include: {
        purchaseOrders: { orderBy: { createdAt: "desc" }, take: 10 },
        invoices: { orderBy: { createdAt: "desc" }, take: 10 },
      },
    });
    if (!vendor) throw notFound("Vendor not found");
    res.json(vendor);
  }),
);

vendorsRouter.post(
  "/",
  requirePermission("vendors:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = vendorSchema.parse(req.body);
    const vendor = await prisma.vendor.create({
      data: {
        organizationId: auth.organizationId,
        code: body.code.toUpperCase(),
        name: body.name,
        email: body.email || null,
        phone: body.phone || null,
        taxId: body.taxId || null,
        address: body.address || null,
      },
    });
    await audit(prisma, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "VENDOR_CREATED",
      entityType: "Vendor",
      entityId: vendor.id,
      after: vendor,
      request: req,
    });
    res.status(201).json(vendor);
  }),
);

vendorsRouter.patch(
  "/:id",
  requirePermission("vendors:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = vendorSchema.partial().extend({ isActive: z.boolean().optional() }).parse(req.body);
    const existing = await prisma.vendor.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
    });
    if (!existing) throw notFound("Vendor not found");
    const updated = await prisma.vendor.update({
      where: { id: existing.id },
      data: {
        ...(body.code ? { code: body.code.toUpperCase() } : {}),
        ...(body.name ? { name: body.name } : {}),
        ...(body.email !== undefined ? { email: body.email || null } : {}),
        ...(body.phone !== undefined ? { phone: body.phone || null } : {}),
        ...(body.taxId !== undefined ? { taxId: body.taxId || null } : {}),
        ...(body.address !== undefined ? { address: body.address || null } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      },
    });
    await audit(prisma, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "VENDOR_UPDATED",
      entityType: "Vendor",
      entityId: updated.id,
      before: existing,
      after: updated,
      request: req,
    });
    res.json(updated);
  }),
);
