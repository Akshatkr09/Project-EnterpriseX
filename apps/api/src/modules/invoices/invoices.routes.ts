import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../core/db.js";
import { asyncHandler, notFound } from "../../core/errors.js";
import { authUser, branchFilter, ensureBranchAccess } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { getPagination, paginated, parseDate } from "../../core/money.js";
import { runIdempotent } from "../../core/idempotency.js";
import { createVendorInvoice } from "./vendor-invoice.service.js";

export const vendorInvoicesRouter = Router();
export const salesInvoicesRouter = Router();

const createSchema = z.object({
  poId: z.string().min(1),
  vendorRef: z.string().trim().min(2).max(100),
  invoiceDate: z.string(),
  dueDate: z.string(),
  notes: z.string().max(1000).optional().nullable(),
  lines: z
    .array(
      z.object({
        poLineId: z.string().min(1),
        quantity: z.coerce.number().positive().max(1_000_000),
        unitPrice: z.coerce.number().min(0).max(1_000_000_000),
      }),
    )
    .min(1)
    .max(100)
    .optional(),
});

vendorInvoicesRouter.get(
  "/",
  requirePermission("invoice:read"),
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
              { vendorRef: { contains: q, mode: "insensitive" as const } },
              { vendor: { name: { contains: q, mode: "insensitive" as const } } },
            ],
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      prisma.vendorInvoice.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        include: {
          vendor: { select: { id: true, name: true } },
          po: { select: { id: true, number: true } },
          _count: { select: { lines: true, payments: true } },
        },
      }),
      prisma.vendorInvoice.count({ where }),
    ]);
    res.json(paginated(data, total, page, pageSize));
  }),
);

vendorInvoicesRouter.post(
  "/",
  requirePermission("invoice:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = createSchema.parse(req.body);
    const result = await runIdempotent(req, "POST /vendor-invoices", async () => {
      const invoice = await createVendorInvoice(
        auth,
        {
          poId: body.poId,
          vendorRef: body.vendorRef,
          invoiceDate: parseDate(body.invoiceDate, "invoiceDate"),
          dueDate: parseDate(body.dueDate, "dueDate"),
          notes: body.notes ?? null,
          lines: body.lines,
        },
        req,
      );
      return { statusCode: 201, body: invoice };
    });
    res.status(result.statusCode).json(result.body);
  }),
);

vendorInvoicesRouter.get(
  "/:id",
  requirePermission("invoice:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const invoice = await prisma.vendorInvoice.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
      include: {
        vendor: true,
        po: { include: { lines: { include: { item: true } } } },
        lines: true,
        payments: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!invoice) throw notFound("Vendor invoice not found");
    ensureBranchAccess(auth, invoice.branchId);
    res.json(invoice);
  }),
);

salesInvoicesRouter.get(
  "/",
  requirePermission("invoice:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize, skip, take } = getPagination(req);
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const branch = branchFilter(auth);
    const where = {
      organizationId: auth.organizationId,
      ...(branch ? { branchId: branch } : {}),
      ...(status ? { status: status as never } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.salesInvoice.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
        include: {
          so: { select: { id: true, number: true } },
          _count: { select: { payments: true } },
        },
      }),
      prisma.salesInvoice.count({ where }),
    ]);
    res.json(paginated(data, total, page, pageSize));
  }),
);

salesInvoicesRouter.get(
  "/:id",
  requirePermission("invoice:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const invoice = await prisma.salesInvoice.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
      include: {
        so: { include: { lines: { include: { item: true } } } },
        payments: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!invoice) throw notFound("Sales invoice not found");
    ensureBranchAccess(auth, invoice.branchId);
    res.json(invoice);
  }),
);
