import supertest from "supertest";
import type { Role } from "@prisma/client";
import { app } from "../src/app.js";
import { ensureFixtures, TEST_PASSWORD } from "./fixtures.js";

export const request = supertest(app);

export async function loginAs(role: Role): Promise<{ token: string; user: Record<string, unknown> }> {
  const fixtures = await ensureFixtures();
  const response = await request
    .post("/api/v1/auth/login")
    .send({ email: fixtures.users[role].email, password: TEST_PASSWORD });
  if (response.status !== 200) {
    throw new Error(`Login failed for ${role}: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return { token: response.body.accessToken as string, user: response.body.user as Record<string, unknown> };
}

export function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

export async function createPurchaseOrder(
  token: string,
  overrides: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const fixtures = await ensureFixtures();
  const response = await request
    .post("/api/v1/purchase-orders")
    .set(auth(token))
    .send({
      vendorId: fixtures.vendorId,
      warehouseId: fixtures.warehouseId,
      lines: [{ itemId: fixtures.itemId, quantity: 10, unitPrice: 100, taxRate: 10 }],
      ...overrides,
    });
  if (response.status !== 201) {
    throw new Error(`Create PO failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return response.body as Record<string, unknown>;
}

export async function approvedPurchaseOrder(
  procurementToken: string,
  managerToken: string,
): Promise<Record<string, unknown>> {
  const po = await createPurchaseOrder(procurementToken);
  const submitted = await request
    .post(`/api/v1/purchase-orders/${po.id as string}/submit`)
    .set(auth(procurementToken))
    .send({});
  if (submitted.status !== 200) throw new Error(`Submit failed: ${JSON.stringify(submitted.body)}`);
  const approved = await request
    .post(`/api/v1/purchase-orders/${po.id as string}/approve`)
    .set(auth(managerToken))
    .send({ note: "approved in test" });
  if (approved.status !== 200) throw new Error(`Approve failed: ${JSON.stringify(approved.body)}`);
  // The decision response is the bare order; fetch the full document so callers
  // have line ids for receiving.
  const detail = await request
    .get(`/api/v1/purchase-orders/${po.id as string}`)
    .set(auth(managerToken));
  if (detail.status !== 200) throw new Error(`PO fetch failed: ${JSON.stringify(detail.body)}`);
  return detail.body as Record<string, unknown>;
}

export async function receivePurchaseOrder(
  warehouseToken: string,
  po: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const lines = (po.lines as Array<Record<string, unknown>>).map((line) => ({
    poLineId: line.id as string,
    quantity: Number(line.quantity),
  }));
  const response = await request
    .post("/api/v1/goods-receipts")
    .set(auth(warehouseToken))
    .send({ poId: po.id as string, lines });
  if (response.status !== 201) {
    throw new Error(`Goods receipt failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return response.body as Record<string, unknown>;
}
