import type { Request, Response } from "express";
import { prisma } from "../../core/db.js";
import { metricsText } from "../../core/metrics.js";
import { logger } from "../../core/logger.js";
import { asyncHandler } from "../../core/errors.js";

export const health = {
  live: (_req: Request, res: Response) => {
    res.json({ status: "ok", service: "enterprisex-api", uptime: process.uptime() });
  },
  ready: asyncHandler(async (_req: Request, res: Response) => {
    let dbReady = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReady = true;
    } catch (error) {
      logger.error("Readiness check failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    res.status(dbReady ? 200 : 503).json({
      status: dbReady ? "ready" : "not_ready",
      checks: { database: dbReady },
      uptime: process.uptime(),
    });
  }),
  metrics: asyncHandler(async (_req: Request, res: Response) => {
    let dbReady = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReady = true;
    } catch {
      dbReady = false;
    }
    res.type("text/plain; version=0.0.4");
    res.send(metricsText(dbReady, false));
  }),
};
