import { Router } from "express";
import { createHash } from "node:crypto";
import { asyncHandler } from "../../core/errors.js";

export const mockRouter = Router();

/**
 * Deterministic mock of a third-party vendor risk API. Used only for the
 * integration assessment; it is not presented as a real external service.
 */
mockRouter.get(
  "/vendor-api/:vendorId",
  asyncHandler(async (req, res) => {
    if (req.query.fail === "true") {
      res.status(500).json({ error: "Simulated vendor provider outage" });
      return;
    }
    if (req.query.delay === "true") {
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    const digest = createHash("sha256").update(req.params.vendorId).digest();
    const score = digest[0] % 100;
    res.json({
      vendorId: req.params.vendorId,
      riskLevel: score >= 90 ? "HIGH" : score >= 70 ? "MEDIUM" : "LOW",
      score,
      checkedAt: new Date().toISOString(),
      provider: "mock-vendor-risk-v1",
    });
  }),
);
