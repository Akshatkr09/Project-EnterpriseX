import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  approvedPurchaseOrder,
  auth,
  loginAs,
  receivePurchaseOrder,
  request,
} from "./helpers.js";
import { ensureFixtures } from "./fixtures.js";

const prisma = new PrismaClient();

async function issueSalesInvoice(): Promise<{ id: string; total: number; createdById: string }> {
  const fixtures = await ensureFixtures();
  const procurement = await loginAs("PROCUREMENT");
  const manager = await loginAs("MANAGER");
  const warehouse = await loginAs("WAREHOUSE");
  const sales = await loginAs("SALES");

  const po = await approvedPurchaseOrder(procurement.token, manager.token);
  await receivePurchaseOrder(warehouse.token, po);

  const so = await request
    .post("/api/v1/sales-orders")
    .set(auth(sales.token))
    .send({
      warehouseId: fixtures.warehouseId,
      customerName: "Webhook Customer",
      lines: [{ itemId: fixtures.itemId, quantity: 1, unitPrice: 250, taxRate: 0 }],
    })
    .expect(201);

  await request
    .post(`/api/v1/sales-orders/${so.body.id}/confirm`)
    .set(auth(sales.token))
    .send({})
    .expect(200);

  const invoice = await request
    .post(`/api/v1/sales-orders/${so.body.id}/invoice`)
    .set(auth(sales.token))
    .send({})
    .expect(201);

  return { id: invoice.body.id, total: Number(invoice.body.total), createdById: sales.user.id as string };
}

function sign(payload: unknown): { body: string; signature: string } {
  const body = JSON.stringify(payload);
  const signature = createHmac("sha256", "test-webhook-secret").update(body).digest("hex");
  return { body, signature };
}

describe("idempotency and webhooks", () => {
  it("returns the original response when a request key is replayed", async () => {
    const procurement = await loginAs("PROCUREMENT");
    const fixtures = await ensureFixtures();
    const key = `test-key-${Date.now()}`;
    const payload = {
      vendorId: fixtures.vendorId,
      warehouseId: fixtures.warehouseId,
      lines: [{ itemId: fixtures.itemId, quantity: 2, unitPrice: 50, taxRate: 0 }],
    };

    const first = await request
      .post("/api/v1/purchase-orders")
      .set(auth(procurement.token))
      .set("Idempotency-Key", key)
      .send(payload)
      .expect(201);
    const second = await request
      .post("/api/v1/purchase-orders")
      .set(auth(procurement.token))
      .set("Idempotency-Key", key)
      .send(payload)
      .expect(201);

    expect(second.body.id).toBe(first.body.id);
    const count = await prisma.purchaseOrder.count({
      where: { organizationId: fixtures.organizationId, number: first.body.number as string },
    });
    expect(count).toBe(1);
  });

  it("rejects a webhook with an invalid signature", async () => {
    const invoice = await issueSalesInvoice();
    const response = await request
      .post("/api/v1/webhooks/payment-events")
      .set("x-webhook-signature", "sha256=deadbeef")
      .send({
        eventId: `evt-bad-${Date.now()}`,
        type: "payment.succeeded",
        invoiceId: invoice.id,
        amount: 10,
      });
    expect(response.status).toBe(401);
  });

  it("posts a signed payment once and treats a replay as a duplicate", async () => {
    const invoice = await issueSalesInvoice();
    const event = {
      eventId: `evt-${Date.now()}`,
      type: "payment.succeeded" as const,
      invoiceId: invoice.id,
      amount: invoice.total,
      reference: "PROVIDER-REF-1",
    };
    const { body, signature } = sign(event);

    const first = await request
      .post("/api/v1/webhooks/payment-events")
      .set("content-type", "application/json")
      .set("x-webhook-signature", `sha256=${signature}`)
      .send(body)
      .expect(200);
    expect(first.body.received).toBe(true);
    expect(typeof first.body.paymentNumber).toBe("string");

    const replay = await request
      .post("/api/v1/webhooks/payment-events")
      .set("content-type", "application/json")
      .set("x-webhook-signature", `sha256=${signature}`)
      .send(body)
      .expect(200);
    expect(replay.body.duplicate).toBe(true);

    const payments = await prisma.payment.count({
      where: { organizationId: (await ensureFixtures()).organizationId, salesInvoiceId: invoice.id },
    });
    expect(payments).toBe(1);

    const stored = await prisma.salesInvoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(stored.status).toBe("PAID");
  });
});
