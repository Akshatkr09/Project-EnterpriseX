import { app } from "./app.js";
import { config } from "./core/config.js";
import { logger } from "./core/logger.js";
import { prisma } from "./core/db.js";
import { closeRedis } from "./core/redis.js";
import { startJobWorker, stopJobWorker } from "./services/jobs.service.js";
import { seedDemoData } from "./seed/demo-data.js";

const server = app.listen(config.port, () => {
  logger.info("EnterpriseX API listening", {
    port: config.port,
    environment: config.NODE_ENV,
  });
  startJobWorker();

  if (config.AUTO_SEED_DEMO) {
    void seedDemoData()
      .then(() => logger.info("Demo data check complete"))
      .catch((error) => {
        logger.warn("Demo seed skipped", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info("Graceful shutdown started", { signal });
  stopJobWorker();
  const forced = setTimeout(() => {
    logger.error("Graceful shutdown timed out; forcing exit");
    process.exit(1);
  }, 10_000);
  forced.unref();

  server.close(async () => {
    try {
      await prisma.$disconnect();
      await closeRedis();
      logger.info("Graceful shutdown complete");
      process.exit(0);
    } catch (error) {
      logger.error("Shutdown error", {
        error: error instanceof Error ? error.message : String(error),
      });
      process.exit(1);
    }
  });
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled promise rejection", {
    reason: reason instanceof Error ? reason.message : String(reason),
  });
});
