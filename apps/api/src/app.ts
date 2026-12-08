import path from "node:path";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import { config } from "./core/config.js";
import { requestContext } from "./middleware/request-context.js";
import { metricsMiddleware } from "./core/metrics.js";
import { errorHandler, notFoundHandler } from "./core/error-handler.js";
import { authenticate } from "./middleware/auth.js";
import { authRouter } from "./modules/auth/auth.router.js";
import { metaRouter } from "./modules/meta/meta.routes.js";
import { vendorsRouter } from "./modules/vendors/vendors.routes.js";
import { itemsRouter } from "./modules/items/items.routes.js";
import { purchaseOrdersRouter } from "./modules/purchase-orders/po.routes.js";
import { goodsReceiptsRouter } from "./modules/goods-receipts/gr.routes.js";
import { inventoryRouter } from "./modules/inventory/inventory.routes.js";
import { salesOrdersRouter } from "./modules/sales/sales.routes.js";
import { vendorInvoicesRouter, salesInvoicesRouter } from "./modules/invoices/invoices.routes.js";
import { paymentsRouter } from "./modules/payments/payments.routes.js";
import { financeRouter } from "./modules/finance/finance.routes.js";
import { approvalsRouter } from "./modules/approvals/approvals.routes.js";
import { reportsRouter } from "./modules/reports/reports.routes.js";
import { auditRouter } from "./modules/audit/audit.routes.js";
import { incidentsRouter } from "./modules/incidents/incidents.routes.js";
import { dashboardRouter } from "./modules/dashboard/dashboard.routes.js";
import { integrationsRouter, documentsRouter } from "./modules/integrations/integrations.routes.js";
import { webhooksRouter } from "./modules/webhooks/webhooks.routes.js";
import { mockRouter } from "./modules/mock/mock.routes.js";
import { health } from "./modules/health/health.routes.js";

// The Vercel project's production domain and its per-deployment preview URLs
// (`project-enterprise-<hash>-<scope>.vercel.app`). Keeping these here means a
// preview deployment works even when `CORS_ORIGINS` was not updated for it.
const BUILT_IN_ORIGIN_PATTERNS = [/^https:\/\/project-enterprise[a-z0-9-]*\.vercel\.app$/i];

const isAllowedOrigin = (origin: string) =>
  BUILT_IN_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin)) ||
  config.corsOrigins.some((allowed) => {
    if (allowed === origin) return true;
    if (!allowed.includes("*")) return false;
    const pattern = allowed.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    return new RegExp(`^${pattern}$`).test(origin);
  });

export const app = express();

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || isAllowedOrigin(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    allowedHeaders: ["authorization", "content-type", "idempotency-key", "x-request-id", "x-webhook-signature"],
    exposedHeaders: ["x-request-id", "content-disposition"],
    maxAge: 600,
  }),
);
app.use(
  express.json({
    limit: "3mb",
    verify: (req, _res, buffer) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
    },
  }),
);
app.use(express.urlencoded({ extended: false, limit: "1mb" }));
app.use(cookieParser());
app.use(requestContext);
app.use(metricsMiddleware);

app.get("/health/live", health.live);
app.get("/health/ready", health.ready);
app.get("/metrics", health.metrics);

app.get("/api/v1/openapi.json", (_req, res) => {
  res.sendFile(path.resolve(process.cwd(), "openapi.json"));
});
app.get("/docs", (_req, res) => {
  res.type("html").send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>EnterpriseX API documentation</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: "/api/v1/openapi.json",
      dom_id: "#swagger-ui",
      deepLinking: true,
      persistAuthorization: true
    });
  </script>
</body>
</html>`);
});

// Public endpoints: provider webhook (HMAC verified) and the synthetic vendor
// mock used only for the integrations assessment.
app.use("/api/v1/webhooks", webhooksRouter);
app.use("/api/v1/mock", mockRouter);

app.use("/api/v1/auth", authRouter);

// Everything below requires a valid access token.
app.use("/api/v1", authenticate);

app.use("/api/v1/meta", metaRouter);
app.use("/api/v1/dashboard", dashboardRouter);
app.use("/api/v1/vendors", vendorsRouter);
app.use("/api/v1/items", itemsRouter);
app.use("/api/v1/purchase-orders", purchaseOrdersRouter);
app.use("/api/v1/goods-receipts", goodsReceiptsRouter);
app.use("/api/v1/inventory", inventoryRouter);
app.use("/api/v1/sales-orders", salesOrdersRouter);
app.use("/api/v1/vendor-invoices", vendorInvoicesRouter);
app.use("/api/v1/sales-invoices", salesInvoicesRouter);
app.use("/api/v1/payments", paymentsRouter);
app.use("/api/v1/finance", financeRouter);
app.use("/api/v1/approvals", approvalsRouter);
app.use("/api/v1/reports", reportsRouter);
app.use("/api/v1/audit", auditRouter);
app.use("/api/v1/incidents", incidentsRouter);
app.use("/api/v1/integrations", integrationsRouter);
app.use("/api/v1/documents", documentsRouter);

app.use(notFoundHandler);
app.use(errorHandler);
