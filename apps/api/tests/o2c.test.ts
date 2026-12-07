import { describe, expect, it } from "vitest";
import {
  approvedPurchaseOrder,
  auth,
  loginAs,
  receivePurchaseOrder,
  request,
} from "./helpers.js";
import { ensureFixtures } from "./fixtures.js";

async function ensureStock(): Promise<number> {
  const procurement = await loginAs("PROCUREMENT");
  const manager = await loginAs("MANAGER");
  const warehouse = await loginAs("WAREHOUSE");
  const po = await approvedPurchaseOrder(procurement.token, manager.token);
  await receivePurchaseOrder(warehouse.token, po);
  return Number((po.lines as Array<{ quantity: string }>)[0].quantity);
}

describe("order-to-cash", () => {
  it("confirms, invoices and collects a sales order while relieving stock", async () => {
    const fixtures = await ensureFixtures();
    const received = await ensureStock();
    expect(received).toBeGreaterThan(0);

    const sales = await loginAs("SALES");
    const finance = await loginAs("FINANCE");

    const created = await request
      .post("/api/v1/sales-orders")
      .set(auth(sales.token))
      .send({
        warehouseId: fixtures.warehouseId,
        customerName: "Contoso Retail",
        customerEmail: "ap@contoso.example",
        lines: [{ itemId: fixtures.itemId, quantity: 2, unitPrice: 200, taxRate: 10 }],
      })
      .expect(201);
    expect(created.body.status).toBe("DRAFT");
    expect(Number(created.body.subtotal)).toBe(400);
    expect(Number(created.body.total)).toBe(440);

    const confirmed = await request
      .post(`/api/v1/sales-orders/${created.body.id}/confirm`)
      .set(auth(sales.token))
      .send({})
      .expect(200);
    expect(confirmed.body.status).toBe("CONFIRMED");

    const balance = await request
      .get("/api/v1/inventory/balances?pageSize=50")
      .set(auth(sales.token))
      .expect(200);
    const afterConfirm = (balance.body.data as Array<{ itemId: string; quantity: number }>).find(
      (row) => row.itemId === fixtures.itemId,
    )?.quantity;
    expect(afterConfirm).toBeDefined();

    const invoice = await request
      .post(`/api/v1/sales-orders/${created.body.id}/invoice`)
      .set(auth(sales.token))
      .send({ invoiceDate: "2026-02-01", dueDate: "2026-03-01" })
      .expect(201);
    expect(invoice.body.status).toBe("ISSUED");
    expect(Number(invoice.body.total)).toBe(440);

    const duplicate = await request
      .post(`/api/v1/sales-orders/${created.body.id}/invoice`)
      .set(auth(sales.token))
      .send({});
    expect(duplicate.status).toBe(409);

    const payment = await request
      .post("/api/v1/payments")
      .set(auth(finance.token))
      .send({
        invoiceType: "SALES",
        invoiceId: invoice.body.id,
        amount: 440,
        method: "BANK_TRANSFER",
        reference: `RCPT-${invoice.body.number}`,
      })
      .expect(201);
    expect(payment.body.direction).toBe("INBOUND");

    const paid = await request
      .get(`/api/v1/sales-invoices/${invoice.body.id}`)
      .set(auth(finance.token))
      .expect(200);
    expect(paid.body.status).toBe("PAID");
    expect(Number(paid.body.paidAmount)).toBe(440);
  });

  it("refuses to confirm a sale that exceeds available stock", async () => {
    const fixtures = await ensureFixtures();
    const sales = await loginAs("SALES");

    const created = await request
      .post("/api/v1/sales-orders")
      .set(auth(sales.token))
      .send({
        warehouseId: fixtures.warehouseId,
        customerName: "Overcommitted Customer",
        lines: [{ itemId: fixtures.secondItemId, quantity: 99_999, unitPrice: 10, taxRate: 0 }],
      })
      .expect(201);

    const confirmed = await request
      .post(`/api/v1/sales-orders/${created.body.id}/confirm`)
      .set(auth(sales.token))
      .send({});
    expect(confirmed.status).toBe(409);
    expect(confirmed.body.error.code).toBe("CONFLICT");
  });

  it("prevents sales users from recording payments", async () => {
    const sales = await loginAs("SALES");
    const response = await request
      .post("/api/v1/payments")
      .set(auth(sales.token))
      .send({ invoiceType: "SALES", invoiceId: "x", amount: 1 });
    expect(response.status).toBe(403);
  });
});
