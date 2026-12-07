import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../core/db.js";
import { asyncHandler, conflict, notFound } from "../../core/errors.js";
import { authUser } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { getPagination, num, paginated, parseDate, round2 } from "../../core/money.js";
import { audit } from "../../core/audit.js";
import { postJournal } from "../../services/journal.service.js";

export const financeRouter = Router();

financeRouter.get(
  "/accounts",
  requirePermission("finance:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const accounts = await prisma.account.findMany({
      where: { organizationId: auth.organizationId },
      orderBy: { code: "asc" },
    });
    res.json({ data: accounts });
  }),
);

financeRouter.post(
  "/accounts",
  requirePermission("finance:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = z
      .object({
        code: z.string().regex(/^[0-9]{4,8}$/, "Account code must be 4-8 digits"),
        name: z.string().trim().min(2).max(150),
        type: z.enum(["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"]),
      })
      .parse(req.body);
    const account = await prisma.account.create({
      data: { organizationId: auth.organizationId, ...body },
    });
    await audit(prisma, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "ACCOUNT_CREATED",
      entityType: "Account",
      entityId: account.id,
      after: account,
      request: req,
    });
    res.status(201).json(account);
  }),
);

financeRouter.get(
  "/journal-entries",
  requirePermission("finance:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize, skip, take } = getPagination(req);
    const sourceType = typeof req.query.sourceType === "string" ? req.query.sourceType : undefined;
    const where = {
      organizationId: auth.organizationId,
      ...(sourceType ? { sourceType } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.journalEntry.findMany({
        where,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        skip,
        take,
        include: {
          lines: { include: { account: { select: { code: true, name: true } } } },
          createdBy: { select: { name: true } },
        },
      }),
      prisma.journalEntry.count({ where }),
    ]);
    res.json(
      paginated(
        data.map((entry) => ({
          ...entry,
          totalDebit: round2(entry.lines.reduce((sum, line) => sum + num(line.debit), 0)),
          totalCredit: round2(entry.lines.reduce((sum, line) => sum + num(line.credit), 0)),
        })),
        total,
        page,
        pageSize,
      ),
    );
  }),
);

financeRouter.get(
  "/journal-entries/:id",
  requirePermission("finance:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const entry = await prisma.journalEntry.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
      include: { lines: { include: { account: true } }, createdBy: { select: { name: true } } },
    });
    if (!entry) throw notFound("Journal entry not found");
    res.json(entry);
  }),
);

financeRouter.post(
  "/journal-entries",
  requirePermission("finance:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = z
      .object({
        date: z.string().optional(),
        memo: z.string().trim().min(3).max(500),
        lines: z
          .array(
            z.object({
              accountCode: z.string().min(1),
              debit: z.coerce.number().min(0).default(0),
              credit: z.coerce.number().min(0).default(0),
              description: z.string().max(300).optional(),
            }),
          )
          .min(2)
          .max(100),
      })
      .parse(req.body);

    const entry = await prisma.$transaction(async (tx) => {
      const journal = await postJournal(tx, {
        organizationId: auth.organizationId,
        branchId: auth.branchId,
        date: body.date ? parseDate(body.date, "date") : undefined,
        memo: body.memo,
        sourceType: "MANUAL",
        createdById: auth.id,
        lines: body.lines,
      });
      await audit(tx, {
        organizationId: auth.organizationId,
        actorId: auth.id,
        action: "JOURNAL_POSTED",
        entityType: "JournalEntry",
        entityId: journal.id,
        after: journal,
        request: req,
      });
      return journal;
    });
    res.status(201).json(entry);
  }),
);

financeRouter.get(
  "/fiscal-periods",
  requirePermission("finance:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const periods = await prisma.fiscalPeriod.findMany({
      where: { organizationId: auth.organizationId },
      orderBy: [{ year: "desc" }, { month: "desc" }],
      take: 48,
    });
    res.json({ data: periods });
  }),
);

financeRouter.patch(
  "/fiscal-periods/:id",
  requirePermission("finance:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = z.object({ status: z.enum(["OPEN", "CLOSED"]) }).parse(req.body);
    const existing = await prisma.fiscalPeriod.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
    });
    if (!existing) throw notFound("Fiscal period not found");
    if (existing.status === body.status) throw conflict("Fiscal period already has this status");
    const updated = await prisma.fiscalPeriod.update({
      where: { id: existing.id },
      data: { status: body.status },
    });
    await audit(prisma, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "FISCAL_PERIOD_UPDATED",
      entityType: "FiscalPeriod",
      entityId: updated.id,
      before: existing,
      after: updated,
      request: req,
    });
    res.json(updated);
  }),
);
