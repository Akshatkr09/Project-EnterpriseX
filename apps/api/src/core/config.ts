import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

// Local development: apps/api/.env wins, then repository root .env.
// Containers and CI supply real environment variables.
dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_NAME: z.string().default("EnterpriseX"),
  APP_URL: z.string().default("http://localhost:3100"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  PORT: z.coerce.number().int().positive().optional(),
  DATABASE_URL: z
    .string()
    .default("postgresql://enterprisex:enterprisex@localhost:5432/enterprisex?schema=public"),
  REDIS_URL: z.string().optional().default("redis://localhost:6395"),
  JWT_ACCESS_SECRET: z.string().min(16).default("dev-access-secret-change-me-0000000000000000000000000000"),
  JWT_REFRESH_SECRET: z.string().min(16).default("dev-refresh-secret-change-me-000000000000000000000000000"),
  ACCESS_TOKEN_TTL: z.string().default("15m"),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  COOKIE_SECURE: z
    .string()
    .default("false")
    .transform((value) => value === "true"),
  COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),
  FINANCE_SERVICE_URL: z.string().default("http://localhost:8005"),
  FINANCE_SERVICE_TOKEN: z.string().default("dev-internal-token-change-me"),
  WEBHOOK_SECRET: z.string().default("dev-webhook-secret-change-me"),
  STORAGE_DIR: z.string().default("./storage"),
  MOCK_VENDOR_API_URL: z.string().default("http://localhost:4000/api/v1/mock/vendor-api"),
  MOCK_EMAIL_MODE: z.string().default("console"),
  CORS_ORIGINS: z.string().default("http://localhost:3100,http://127.0.0.1:3100"),
  // Creates the demo organization/users when the database has no users yet.
  // Safe to leave on: it is a single count query once data exists.
  AUTO_SEED_DEMO: z
    .string()
    .default("true")
    .transform((value) => value !== "false"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Print only field names, never values (they may contain secrets).
  console.error(
    "Invalid configuration:",
    parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
  );
  process.exit(1);
}

export const config = {
  ...parsed.data,
  port: parsed.data.PORT ?? parsed.data.API_PORT,
  isProd: parsed.data.NODE_ENV === "production",
  corsOrigins: parsed.data.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  storageDir: path.resolve(process.cwd(), parsed.data.STORAGE_DIR),
};
