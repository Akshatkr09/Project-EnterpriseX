/**
 * Manual demo seed: `npm run db:seed`.
 *
 * The demo dataset itself lives in `src/seed/demo-data.ts` so the API can also
 * run it at boot (see `AUTO_SEED_DEMO` in `src/core/config.ts`).
 */
import { seedDemoData } from "../src/seed/demo-data.js";
import { prisma } from "../src/core/db.js";

seedDemoData()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
