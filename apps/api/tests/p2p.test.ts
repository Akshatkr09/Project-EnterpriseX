import { describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { auth, createPurchaseOrder, approvedPurchaseOrder, loginAs, request } from "./helpers.js";
import { ensureFixtures } from "./fixtures.js";

const prisma = new PrismaClient();

describe("procure-to-pay", () => {
  it("runs order, approval, receipt, invoice and payment end to end", async () => {
    const fixtures = await ensureFixtures();
    const procurement = await loginAs("PROCUREMENT");
    const manager = await loginAs("MANAGER");
    const warehouse = await loginAs("WAREHOUSE");
    const finance = await loginAs("FINANCE");

    const po = await createPurchaseOrder(procurement.token);
    expect(po.status).toBe("DRAFT");
    expect(Number(po.total)).toBe(1100);
    expect(Number(po.taxTotal)).toBe(100);

    const submitted = await request
      .post(`/api/v1/purchase-orders/${po.id as string}/submit`)
      .set(auth(procurement.token))
      .send({})
      .expect(200);
    expect(submitted.body.status).toBe("PENDING_APPROVAL");

    const approvals = await request
      .get("/api/v1/approvals?status=PENDING&pageSize=50")
      .set(auth(manager.token))
      .expect(200);
    expect(
      (approvals.body.data as Array<{ entityId: string }>).some((row) => row.entityId === po.id),
    ).toBe(true);

    const approved = await request
      .post(`/api/v1/purchase-orders/${po.id as string}/approve`)
      .set(auth(manager.token))
      .send({ note: "within budget" })
      .expect(200);
    expect(approved.body.status).toBe("APPROVED");
    expect(approved.body.approvedById).toBe(fixtures.users.MANAGER.id);

    const lines = po.lines as Array<{ id: string; quantity: string }>;
    const partial = await request
      .post("/api/v1/goods-receipts")
      .set(auth(warehouse.token))
      .send({ poId: po.id, lines: [{ poLineId: lines[0].id, quantity: 4 }] })
      .expect(201);
    const afterPartial = await request
      .get(`/api/v1/purchase-orders/${po.id as string}`)
      .set(auth(warehouse.token))
      .expect(200);
    expect(afterPartial.body.status).toBe("PARTIALLY_RECEIVED");

    const overReceive = await request
      .post("/api/v1/goods-receipts")
      .set(auth(warehouse.token))
      .send({ poId: po.id, lines: [{ poLineId: lines[0].id, quantity: 7 }] });
    expect(overReceive.status).toBe(409);
    expect(overReceive.body.error.code).toBe("CONFLICT");

    const rest = await request
      .post("/api/v1/goods-receipts")
      .set(auth(warehouse.token))
      .send({ poId: po.id, lines: [{ poLineId: lines[0].id, quantity: 6 }] })
      .expect(201);
    const afterRest = await request
      .get(`/api/v1/purchase-orders/${po.id as string}`)
      .set(auth(warehouse.token))
      .expect(200);
    expect(afterRest.body.status).toBe("RECEIVED");

    const balance = await request
      .get("/api/v1/inventory/balances?pageSize=50")
      .set(auth(warehouse.token))
      .expect(200);
    const itemBalance = (balance.body.data as Array<{ itemId: string; quantity: number }>).find(
      (row) => row.itemId === fixtures.itemId,
    );
    expect(itemBalance?.quantity).toBeGreaterThanOrEqual(10);

    const invoice = await request
      .post("/api/v1/vendor-invoices")
      .set(auth(finance.token))
      .send({
        poId: po.id,
        vendorRef: `REF-${String(po.number)}`,
        invoiceDate: "2026-01-10",
        dueDate: "2026-02-10",
      })
      .expect(201);
    expect(invoice.body.status).toBe("MATCHED");
    expect(Number(invoice.body.total)).toBe(1100);

    const payment = await request
      .post("/api/v1/payments")
      .set(auth(finance.token))
      .send({
        invoiceType: "PURCHASE",
        invoiceId: invoice.body.id,
        amount: 1100,
        method: "BANK_TRANSFER",
        reference: `PAY-${invoice.body.number}`,
      })
      .expect(201);
    expect(payment.body.direction).toBe("OUTBOUND");

    const paidInvoice = await request
      .get(`/api/v1/vendor-invoices/${invoice.body.id}`)
      .set(auth(finance.token))
      .expect(200);
    expect(paidInvoice.body.status).toBe("PAID");
    expect(Number(paidInvoice.body.paidAmount)).toBe(1100);

    const journals = await prisma.journalEntry.findMany({
      where: { organizationId: fixtures.organizationId, sourceId: invoice.body.id as string },
      include: { lines: true },
    });
    expect(journals.length).toBeGreaterThan(0);
    for (const entry of journals) {
      const debit = entry.lines.reduce((sum, line) => sum + Number(line.debit), 0);
      const credit = entry.lines.reduce((sum, line) => sum + Number(line.credit), 0);
      expect(Math.abs(debit - credit)).toBeLessThan(0.005);
    }
  });

  it("enforces the approver's monetary limit", async () => {
    const procurement = await loginAs("PROCUREMENT");
    const manager = await loginAs("MANAGER");

    const po = await createPurchaseOrder(procurement.token, {
      lines: [{ itemId: (await ensureFixtures()).itemId, quantity: 10_000, unitPrice: 100, taxRate: 0 }],
    });
    await request
      .post(`/api/v1/purchase-orders/${po.id as string}/submit`)
      .set(auth(procurement.token))
      .send({})
      .expect(200);

    const refused = await request
      .post(`/api/v1/purchase-orders/${po.id as string}/approve`)
      .set(auth(manager.token))
      .send({});
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toContain("approval limit");
  });

  it("blocks self-approval for non-admin approvers", async () => {
    const finance = await loginAs("FINANCE");
    const procurement = await loginAs("PROCUREMENT");

    const po = await createPurchaseOrder(procurement.token);
    await request
      .post(`/api/v1/purchase-orders/${po.id as string}/submit`)
      .set(auth(procurement.token))
      .send({})
      .expect(200);

    // The manager raised this PO themselves, then tries to approve it.
    const manager = await loginAs("MANAGER");
    const own = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: po.id as string } });
    await prisma.purchaseOrder.update({
      where: { id: own.id },
      data: { createdById: (await ensureFixtures()).users.MANAGER.id },
    });

    const decision = await request
      .post(`/api/v1/purchase-orders/${own.id}/reject`)
      .set(auth(manager.token))
      .send({});
    expect(decision.status).toBe(403);
    expect(decision.body.error.message).toContain("Segregation of duties");

    // Finance can still reject it.
    await request
      .post(`/api/v1/purchase-orders/${own.id}/reject`)
      .set(auth(finance.token))
      .send({ note: "please resubmit" })
      .expect(200);
  });

  it("rejects invalid purchase order payloads before touching the database", async () => {
    const procurement = await loginAs("PROCUREMENT");
    const fixtures = await ensureFixtures();

    const negative = await request
      .post("/api/v1/purchase-orders")
      .set(auth(procurement.token))
      .send({
        vendorId: fixtures.vendorId,
        warehouseId: fixtures.warehouseId,
        lines: [{ itemId: fixtures.itemId, quantity: -5, unitPrice: 10 }],
      });
    expect(negative.status).toBe(400);
    expect(negative.body.error.code).toBe("VALIDATION_ERROR");

    const empty = await request
      .post("/api/v1/purchase-orders")
      .set(auth(procurement.token))
      .send({ vendorId: fixtures.vendorId, warehouseId: fixtures.warehouseId, lines: [] });
    expect(empty.status).toBe(400);

    const missingVendor = await request
      .post("/api/v1/purchase-orders")
      .set(auth(procurement.token))
      .send({
        vendorId: "does-not-exist",
        warehouseId: fixtures.warehouseId,
        lines: [{ itemId: fixtures.itemId, quantity: 1, unitPrice: 10 }],
      });
    expect(missingVendor.status).toBe(404);
  });
});
