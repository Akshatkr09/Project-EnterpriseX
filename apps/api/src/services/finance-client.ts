import { config } from "../core/config.js";
import { AppError } from "../core/errors.js";
import { logger } from "../core/logger.js";

async function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Calls the FastAPI finance/reporting service with a hard timeout and bounded
 * retries. Only safe (read-only) GET requests are retried.
 */
export async function financeRequest(
  path: string,
  query: Record<string, string | number | undefined>,
  setup?: { organizationId: string; from?: string; to?: string },
): Promise<{ contentType: string; body: string }> {
  const url = new URL(path, config.FINANCE_SERVICE_URL);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  if (setup?.organizationId) url.searchParams.set("organizationId", setup.organizationId);

  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          "x-internal-token": config.FINANCE_SERVICE_TOKEN,
          accept: "application/json, text/csv",
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        if (response.status < 500 && response.status !== 429) {
          const text = await response.text();
          logger.warn("Finance service rejected report request", {
            status: response.status,
            path,
            body: text.slice(0, 300),
          });
          throw new AppError(502, "REPORTING_ERROR", "Reporting service rejected the request");
        }
        throw new Error(`Finance service responded ${response.status}`);
      }
      return {
        contentType: response.headers.get("content-type") ?? "application/json",
        body: await response.text(),
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      lastError = error;
      if (attempt < 3) await delay(250 * attempt);
    }
  }
  logger.error("Finance service unavailable", {
    path,
    error: lastError instanceof Error ? lastError.message : String(lastError),
  });
  throw new AppError(503, "REPORTING_UNAVAILABLE", "Reporting service is temporarily unavailable");
}

export async function verifyVendorRemote(vendorId: string): Promise<{
  vendorId: string;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  score: number;
  checkedAt: string;
}> {
  const url = new URL(`${config.MOCK_VENDOR_API_URL.replace(/\/$/, "")}/${encodeURIComponent(vendorId)}`);
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(2000),
        headers: { accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Vendor API responded ${response.status}`);
      return (await response.json()) as {
        vendorId: string;
        riskLevel: "LOW" | "MEDIUM" | "HIGH";
        score: number;
        checkedAt: string;
      };
    } catch (error) {
      lastError = error;
      if (attempt < 3) await delay(200 * attempt);
    }
  }
  logger.warn("Vendor verification failed after retries", {
    vendorId,
    error: lastError instanceof Error ? lastError.message : String(lastError),
  });
  throw new AppError(503, "VENDOR_API_UNAVAILABLE", "Vendor verification service is unavailable");
}
