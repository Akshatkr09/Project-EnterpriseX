import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/core/db.js";
import { auth, loginAs, request } from "./helpers.js";
import { ensureFixtures } from "./fixtures.js";

describe("incident diagnostics", () => {
  let managerToken: string;
  let salesToken: string;
  let injectedEntryId: string | null = null;

  beforeAll(async () => {
    managerToken = (await loginAs("MANAGER")).token;
    salesToken = (await loginAs("SALES")).token;
  });

  afterAll(async () => {
    if (injectedEntryId) {
      await prisma.journalEntry.delete({ where: { id: injectedEntryId } }).catch(() => undefined);
    }
  });

  it("returns every consistency check", async () => {
    const response = await request
      .get("/api/v1/incidents/diagnostics")
      .set(auth(managerToken))
      .expect(200);

    expect(response.body.summary.checks).toBe(10);
    expect(Array.isArray(response.body.checks)).toBe(true);
    const keys = response.body.checks.map((check: { key: string }) => check.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "unbalanced_journals",
        "negative_stock",
        "stock_valuation",
        "over_receipts",
        "failed_jobs",
      ]),
    );
  });

  it("detects an unbalanced journal entry", async () => {
    const fixtures = await ensureFixtures();
    const account = await prisma.account.findFirstOrThrow({
      where: { organizationId: fixtures.organizationId, code: "1000" },
    });
    const user = await prisma.user.findFirstOrThrow({
      where: { organizationId: fixtures.organizationId, role: "ADMIN" },
    });

    const entry = await prisma.journalEntry.create({
      data: {
        organizationId: fixtures.organizationId,
        branchId: fixtures.branchId,
        number: `INC-${Date.now()}`,
        date: new Date(),
        memo: "Injected imbalance for diagnostics test",
        createdById: user.id,
        lines: { create: [{ accountId: account.id, debit: 10, credit: 0 }] },
      },
    });
    injectedEntryId = entry.id;

    const response = await request
      .get("/api/v1/incidents/diagnostics")
      .set(auth(managerToken))
      .expect(200);

    const check = response.body.checks.find(
      (row: { key: string }) => row.key === "unbalanced_journals",
    );
    expect(check.status).toBe("WARN");
    expect(check.count).toBeGreaterThanOrEqual(1);
    expect(check.samples[0].id).toBe(entry.id);
  });

  it("denies roles without audit access", async () => {
    await request
      .get("/api/v1/incidents/diagnostics")
      .set(auth(salesToken))
      .expect(403);
  });
});
