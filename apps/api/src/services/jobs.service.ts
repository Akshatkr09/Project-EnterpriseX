import { Prisma, type Job } from "@prisma/client";
import { prisma } from "../core/db.js";
import { logger } from "../core/logger.js";
import { verifyVendorRemote } from "./finance-client.js";

async function sendMockEmail(payload: Record<string, unknown>) {
  if (payload.simulateFailure === true) {
    throw new Error("Simulated email provider failure");
  }
  logger.info("Mock email sent", {
    to: typeof payload.to === "string" ? payload.to : "unknown",
    subject: typeof payload.subject === "string" ? payload.subject : "(no subject)",
    mode: "console",
  });
}

async function runJob(job: Job) {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  if (job.type === "EMAIL") {
    await sendMockEmail(payload);
    return { delivered: true };
  }
  if (job.type === "VENDOR_VERIFY") {
    const result = await verifyVendorRemote(String(payload.vendorId));
    return { ...result };
  }
  return { processed: true };
}

/**
 * Atomically claims a pending job, then runs it. Failed jobs are retried with
 * linear backoff until maxAttempts; the error is retained for operators.
 */
export async function runJobById(id: string) {
  const claimed = await prisma.job.updateMany({
    where: { id, status: "PENDING" },
    data: { runAt: new Date(Date.now() + 60_000), attempts: { increment: 1 } },
  });
  if (!claimed.count) {
    const current = await prisma.job.findUnique({ where: { id } });
    if (!current) throw new Error("Job not found");
    return current;
  }
  const job = await prisma.job.findUniqueOrThrow({ where: { id } });
  try {
    const result = await runJob(job);
    return await prisma.job.update({
      where: { id: job.id },
      data: {
        status: "COMPLETED",
        lastError: null,
        payload: { ...(job.payload as object), result } as Prisma.InputJsonValue,
      },
    });
  } catch (error) {
    const attempts = job.attempts;
    const message = error instanceof Error ? error.message.slice(0, 500) : "Unknown job failure";
    const failed = attempts >= job.maxAttempts;
    logger.warn("Background job failed", {
      jobId: job.id,
      type: job.type,
      attempts,
      failed,
      error: message,
    });
    return prisma.job.update({
      where: { id: job.id },
      data: {
        status: failed ? "FAILED" : "PENDING",
        lastError: message,
        runAt: new Date(Date.now() + attempts * 5_000),
      },
    });
  }
}

export async function createJob(input: {
  organizationId: string;
  type: "EMAIL" | "VENDOR_VERIFY" | "DOCUMENT";
  payload: Prisma.InputJsonValue;
  maxAttempts?: number;
}) {
  return prisma.job.create({
    data: {
      organizationId: input.organizationId,
      type: input.type,
      payload: input.payload,
      maxAttempts: input.maxAttempts ?? 3,
    },
  });
}

export async function processPendingJobs(limit = 10) {
  const jobs = await prisma.job.findMany({
    where: { status: "PENDING", runAt: { lte: new Date() } },
    orderBy: { runAt: "asc" },
    take: limit,
  });
  for (const job of jobs) {
    await runJobById(job.id);
  }
  return jobs.length;
}

let timer: NodeJS.Timeout | null = null;

export function startJobWorker() {
  if (timer) return;
  timer = setInterval(() => {
    processPendingJobs().catch((error) => {
      logger.error("Job worker cycle failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, 5000);
  timer.unref();
  logger.info("Background job worker started", { intervalMs: 5000 });
}

export function stopJobWorker() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
