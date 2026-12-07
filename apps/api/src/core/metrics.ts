import type { NextFunction, Request, Response } from "express";

export const metrics = {
  requestsTotal: 0,
  errorsTotal: 0,
  durationMsTotal: 0,
  startedAt: new Date(),
};

export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  const started = Date.now();
  res.on("finish", () => {
    metrics.requestsTotal += 1;
    metrics.durationMsTotal += Date.now() - started;
    if (res.statusCode >= 500) metrics.errorsTotal += 1;
  });
  next();
}

export function metricsText(dbReady: boolean, redisReady: boolean) {
  const uptime = (Date.now() - metrics.startedAt.getTime()) / 1000;
  return [
    "# HELP enterprisex_up API process is up",
    "# TYPE enterprisex_up gauge",
    "enterprisex_up 1",
    "# HELP enterprisex_uptime_seconds API process uptime",
    "# TYPE enterprisex_uptime_seconds gauge",
    `enterprisex_uptime_seconds ${uptime.toFixed(0)}`,
    "# HELP enterprisex_http_requests_total Total HTTP requests",
    "# TYPE enterprisex_http_requests_total counter",
    `enterprisex_http_requests_total ${metrics.requestsTotal}`,
    "# HELP enterprisex_http_errors_total Total HTTP 5xx responses",
    "# TYPE enterprisex_http_errors_total counter",
    `enterprisex_http_errors_total ${metrics.errorsTotal}`,
    "# HELP enterprisex_http_duration_ms_total Cumulative request duration",
    "# TYPE enterprisex_http_duration_ms_total counter",
    `enterprisex_http_duration_ms_total ${metrics.durationMsTotal}`,
    "# HELP enterprisex_db_ready Database readiness",
    "# TYPE enterprisex_db_ready gauge",
    `enterprisex_db_ready ${dbReady ? 1 : 0}`,
    "# HELP enterprisex_redis_ready Redis availability",
    "# TYPE enterprisex_redis_ready gauge",
    `enterprisex_redis_ready ${redisReady ? 1 : 0}`,
    "",
  ].join("\n");
}
