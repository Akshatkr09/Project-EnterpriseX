import { Router } from "express";
import { asyncHandler } from "../../core/errors.js";
import { authUser } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";
import { dateRange } from "../../core/money.js";
import { cacheGet, cacheSet } from "../../core/redis.js";
import { financeRequest } from "../../services/finance-client.js";

export const reportsRouter = Router();

reportsRouter.get(
  "/summary",
  requirePermission("reports:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { from, to } = dateRange(req, 90);
    const key = `report:summary:${auth.organizationId}:${from.toISOString().slice(0, 10)}:${to.toISOString().slice(0, 10)}`;
    const cached = await cacheGet<unknown>(key);
    if (cached) {
      res.json(cached);
      return;
    }
    const result = await financeRequest("/api/v1/reports/summary", {
      from: from.toISOString(),
      to: to.toISOString(),
      organizationId: auth.organizationId,
    });
    const body = JSON.parse(result.body);
    await cacheSet(key, body, 20);
    res.json(body);
  }),
);

reportsRouter.get(
  "/financials",
  requirePermission("reports:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { from, to } = dateRange(req, 365);
    const result = await financeRequest("/api/v1/reports/financials", {
      from: from.toISOString(),
      to: to.toISOString(),
      organizationId: auth.organizationId,
    });
    res.json(JSON.parse(result.body));
  }),
);

reportsRouter.get(
  "/inventory",
  requirePermission("reports:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const result = await financeRequest("/api/v1/reports/inventory", {
      organizationId: auth.organizationId,
    });
    res.json(JSON.parse(result.body));
  }),
);

reportsRouter.get(
  "/aging",
  requirePermission("reports:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const result = await financeRequest("/api/v1/reports/aging", {
      organizationId: auth.organizationId,
    });
    res.json(JSON.parse(result.body));
  }),
);

reportsRouter.get(
  "/export/journal.csv",
  requirePermission("reports:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const { from, to } = dateRange(req, 90);
    const result = await financeRequest(
      "/api/v1/reports/export/journal.csv",
      { from: from.toISOString(), to: to.toISOString() },
      { organizationId: auth.organizationId },
    );
    res.setHeader("content-type", "text/csv; charset=utf-8");
    res.setHeader("content-disposition", "attachment; filename=enterprisex-journal.csv");
    res.send(result.body);
  }),
);
