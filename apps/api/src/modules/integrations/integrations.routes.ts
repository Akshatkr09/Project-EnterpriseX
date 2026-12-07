import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { mkdir, writeFile, access } from "node:fs/promises";
import { prisma } from "../../core/db.js";
import { config } from "../../core/config.js";
import { asyncHandler, badRequest, conflict, notFound, AppError } from "../../core/errors.js";
import { authUser } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { dateRange, getPagination, paginated, round2 } from "../../core/money.js";
import { audit } from "../../core/audit.js";
import { createJob, runJobById } from "../../services/jobs.service.js";

export const integrationsRouter = Router();
export const documentsRouter = Router();

integrationsRouter.get(
  "/jobs",
  requirePermission("integrations:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { page, pageSize, skip, take } = getPagination(req);
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const where = {
      organizationId: auth.organizationId,
      ...(status ? { status: status as never } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.job.findMany({ where, orderBy: { createdAt: "desc" }, skip, take }),
      prisma.job.count({ where }),
    ]);
    res.json(paginated(data, total, page, pageSize));
  }),
);

integrationsRouter.post(
  "/jobs/:id/retry",
  requirePermission("integrations:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const job = await prisma.job.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
    });
    if (!job) throw notFound("Job not found");
    if (job.status !== "FAILED") throw conflict("Only failed jobs can be retried");
    const requeued = await prisma.job.update({
      where: { id: job.id },
      data: { status: "PENDING", runAt: new Date(), lastError: null },
    });
    const processed = await runJobById(requeued.id);
    await audit(prisma, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "JOB_RETRIED",
      entityType: "Job",
      entityId: job.id,
      after: { status: processed.status, attempts: processed.attempts },
      request: req,
    });
    res.json(processed);
  }),
);

integrationsRouter.post(
  "/notifications",
  requirePermission("integrations:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = z
      .object({
        to: z.string().email().max(200),
        subject: z.string().trim().min(2).max(200),
        message: z.string().trim().min(2).max(5000),
        entityType: z.string().max(50).optional(),
        entityId: z.string().max(100).optional(),
        simulateFailure: z.boolean().optional(),
      })
      .parse(req.body);
    const job = await createJob({
      organizationId: auth.organizationId,
      type: "EMAIL",
      payload: {
        to: body.to,
        subject: body.subject,
        message: body.message,
        entityType: body.entityType,
        entityId: body.entityId,
        simulateFailure: body.simulateFailure ?? false,
      },
    });
    await audit(prisma, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "NOTIFICATION_QUEUED",
      entityType: "Job",
      entityId: job.id,
      after: { to: body.to, subject: body.subject },
      request: req,
    });
    res.status(202).json(job);
  }),
);

integrationsRouter.post(
  "/vendors/:id/verify",
  requirePermission("integrations:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const vendor = await prisma.vendor.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
    });
    if (!vendor) throw notFound("Vendor not found");
    const job = await createJob({
      organizationId: auth.organizationId,
      type: "VENDOR_VERIFY",
      payload: { vendorId: vendor.id },
    });
    const processed = await runJobById(job.id);
    if (processed.status !== "COMPLETED") {
      throw new AppError(503, "VENDOR_API_UNAVAILABLE", "Vendor verification service is unavailable");
    }
    const result = (processed.payload as { result?: unknown }).result;
    await audit(prisma, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "VENDOR_VERIFIED",
      entityType: "Vendor",
      entityId: vendor.id,
      after: result ?? null,
      request: req,
    });
    res.json({ vendorId: vendor.id, verification: result });
  }),
);

integrationsRouter.get(
  "/accounting/export",
  requirePermission("integrations:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { from, to } = dateRange(req, 90);
    const entries = await prisma.journalEntry.findMany({
      where: {
        organizationId: auth.organizationId,
        date: { gte: from, lte: to },
        status: "POSTED",
      },
      orderBy: [{ date: "asc" }, { number: "asc" }],
      include: { lines: { include: { account: true } } },
    });
    const escape = (value: string | number) => {
      const text = String(value);
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const rows = [
      ["entryNumber", "date", "memo", "sourceType", "accountCode", "accountName", "debit", "credit", "currency"],
    ];
    for (const entry of entries) {
      for (const line of entry.lines) {
        rows.push([
          entry.number,
          entry.date.toISOString().slice(0, 10),
          entry.memo,
          entry.sourceType ?? "",
          line.account.code,
          line.account.name,
          round2(line.debit).toFixed(2),
          round2(line.credit).toFixed(2),
          "USD",
        ]);
      }
    }
    const csv = rows.map((row) => row.map(escape).join(",")).join("\n");
    res.setHeader("content-type", "text/csv; charset=utf-8");
    res.setHeader("content-disposition", "attachment; filename=enterprisex-accounting-export.csv");
    res.send(csv);
  }),
);

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      out.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  out.push(current.trim());
  return out;
}

integrationsRouter.post(
  "/accounting/import-accounts",
  requirePermission("integrations:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = z.object({ csv: z.string().min(10).max(200_000) }).parse(req.body);
    const lines = body.csv.split(/\r?\n/).filter((line) => line.trim().length > 0);
    if (lines.length < 2) throw badRequest("CSV must contain a header and at least one account");
    const header = parseCsvLine(lines[0]).map((value) => value.toLowerCase());
    const codeIndex = header.indexOf("code");
    const nameIndex = header.indexOf("name");
    const typeIndex = header.indexOf("type");
    if (codeIndex < 0 || nameIndex < 0 || typeIndex < 0) {
      throw badRequest("CSV header must include code, name and type");
    }
    const types = ["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"];
    const parsed = lines.slice(1).map((line, index) => {
      const cells = parseCsvLine(line);
      const code = cells[codeIndex];
      const name = cells[nameIndex];
      const type = (cells[typeIndex] ?? "").toUpperCase();
      if (!/^[0-9]{4,8}$/.test(code ?? "")) throw badRequest(`Row ${index + 2}: invalid account code`);
      if (!name || name.length > 150) throw badRequest(`Row ${index + 2}: invalid account name`);
      if (!types.includes(type)) throw badRequest(`Row ${index + 2}: invalid account type`);
      return { code, name, type: type as "ASSET" };
    });
    const uniqueCodes = new Set(parsed.map((row) => row.code));
    if (uniqueCodes.size !== parsed.length) throw badRequest("CSV contains duplicate account codes");

    const existing = await prisma.account.count({
      where: { organizationId: auth.organizationId, code: { in: parsed.map((row) => row.code) } },
    });
    if (existing > 0) throw conflict("One or more account codes already exist");

    await prisma.$transaction(async (tx) => {
      await tx.account.createMany({
        data: parsed.map((row) => ({ ...row, organizationId: auth.organizationId })),
      });
      await audit(tx, {
        organizationId: auth.organizationId,
        actorId: auth.id,
        action: "ACCOUNTS_IMPORTED",
        entityType: "Account",
        entityId: "bulk",
        after: { count: parsed.length },
        request: req,
      });
    });
    res.status(201).json({ imported: parsed.length });
  }),
);

const ALLOWED_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "text/csv",
  "text/plain",
]);

documentsRouter.post(
  "/",
  requirePermission("documents:write"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const body = z
      .object({
        entityType: z.string().trim().min(2).max(50),
        entityId: z.string().trim().min(1).max(100),
        name: z.string().trim().min(1).max(200),
        mimeType: z.string().trim().max(100),
        contentBase64: z.string().min(1),
      })
      .parse(req.body);
    if (!ALLOWED_MIME.has(body.mimeType)) {
      throw badRequest("Unsupported file type. Allowed: PDF, PNG, JPEG, CSV, TXT");
    }
    const buffer = Buffer.from(body.contentBase64, "base64");
    if (!buffer.length || buffer.length > 2 * 1024 * 1024) {
      throw badRequest("Document must be between 1 byte and 2 MB");
    }
    const safeName = body.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
    const relativePath = path.join(auth.organizationId, `${randomUUID()}-${safeName}`);
    const absolutePath = path.resolve(config.storageDir, relativePath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, buffer);

    const document = await prisma.document.create({
      data: {
        organizationId: auth.organizationId,
        entityType: body.entityType,
        entityId: body.entityId,
        name: body.name,
        mimeType: body.mimeType,
        size: buffer.length,
        storagePath: relativePath,
        uploadedById: auth.id,
      },
    });
    await audit(prisma, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "DOCUMENT_UPLOADED",
      entityType: body.entityType,
      entityId: body.entityId,
      after: { documentId: document.id, name: body.name, size: buffer.length },
      request: req,
    });
    res.status(201).json(document);
  }),
);

documentsRouter.get(
  "/",
  requirePermission("documents:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { entityType, entityId } = req.query;
    const documents = await prisma.document.findMany({
      where: {
        organizationId: auth.organizationId,
        ...(typeof entityType === "string" ? { entityType } : {}),
        ...(typeof entityId === "string" ? { entityId } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { uploadedBy: { select: { name: true } } },
    });
    res.json({ data: documents });
  }),
);

documentsRouter.get(
  "/:id/download",
  requirePermission("documents:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const document = await prisma.document.findFirst({
      where: { id: req.params.id, organizationId: auth.organizationId },
    });
    if (!document) throw notFound("Document not found");
    const absolutePath = path.resolve(config.storageDir, document.storagePath);
    const root = path.resolve(config.storageDir);
    if (!absolutePath.startsWith(root + path.sep)) throw badRequest("Invalid document path");
    try {
      await access(absolutePath);
    } catch {
      throw notFound("Document file is missing from storage");
    }
    res.type(document.mimeType);
    res.setHeader("content-disposition", `attachment; filename="${document.name.replace(/["\r\n]/g, "")}"`);
    res.sendFile(absolutePath);
  }),
);
