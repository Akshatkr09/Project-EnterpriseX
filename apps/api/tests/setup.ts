import { afterAll, beforeAll } from "vitest";
import { ensureFixtures } from "./fixtures.js";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://enterprisex:enterprisex@127.0.0.1:5450/enterprisex_test?schema=public";
process.env.REDIS_URL = "";
process.env.JWT_ACCESS_SECRET = "test-access-secret-that-is-long-enough-000000";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret-that-is-long-enough-00000";
process.env.WEBHOOK_SECRET = "test-webhook-secret";
process.env.FINANCE_SERVICE_URL = "http://127.0.0.1:9";
process.env.CORS_ORIGINS = "http://localhost:3100";

beforeAll(async () => {
  await ensureFixtures();
}, 60_000);

afterAll(() => {
  // Prisma singletons are process-wide; nothing to close explicitly here.
});
