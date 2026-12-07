import { describe, expect, it } from "vitest";
import { auth, loginAs, request } from "./helpers.js";
import { ensureFixtures, TEST_PASSWORD } from "./fixtures.js";

describe("authentication", () => {
  it("signs in with valid credentials and returns an access token", async () => {
    const fixtures = await ensureFixtures();
    const response = await request
      .post("/api/v1/auth/login")
      .send({ email: fixtures.users.PROCUREMENT.email, password: TEST_PASSWORD });

    expect(response.status).toBe(200);
    expect(typeof response.body.accessToken).toBe("string");
    expect(response.body.user.email).toBe(fixtures.users.PROCUREMENT.email);
    expect(response.headers["set-cookie"]?.join(";")).toContain("ex_refresh");
  });

  it("rejects invalid credentials without leaking which field was wrong", async () => {
    const fixtures = await ensureFixtures();
    const response = await request
      .post("/api/v1/auth/login")
      .send({ email: fixtures.users.PROCUREMENT.email, password: "wrong-password" });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
    expect(JSON.stringify(response.body)).not.toContain("passwordHash");
  });

  it("rejects protected routes without a token", async () => {
    const response = await request.get("/api/v1/meta");
    expect(response.status).toBe(401);
  });

  it("exposes the current user with permissions", async () => {
    const { token } = await loginAs("FINANCE");
    const response = await request.get("/api/v1/auth/me").set(auth(token));

    expect(response.status).toBe(200);
    expect(response.body.user.role).toBe("FINANCE");
    expect(response.body.permissions).toContain("payment:write");
    expect(response.body.organization.name).toBe("EnterpriseX Test Org");
  });

  it("enforces role permissions on write endpoints", async () => {
    const warehouse = await loginAs("WAREHOUSE");
    const forbidden = await request.get("/api/v1/vendors").set(auth(warehouse.token));
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe("FORBIDDEN");

    const procurement = await loginAs("PROCUREMENT");
    const allowed = await request.get("/api/v1/vendors").set(auth(procurement.token));
    expect(allowed.status).toBe(200);
  });

  it("refuses to let a role approve a purchase order without the permission", async () => {
    const procurement = await loginAs("PROCUREMENT");
    const created = await request
      .post("/api/v1/purchase-orders")
      .set(auth(procurement.token))
      .send({
        vendorId: (await ensureFixtures()).vendorId,
        warehouseId: (await ensureFixtures()).warehouseId,
        lines: [{ itemId: (await ensureFixtures()).itemId, quantity: 1, unitPrice: 10, taxRate: 0 }],
      });
    expect(created.status).toBe(201);

    await request
      .post(`/api/v1/purchase-orders/${created.body.id}/submit`)
      .set(auth(procurement.token))
      .send({})
      .expect(200);

    const decision = await request
      .post(`/api/v1/purchase-orders/${created.body.id}/approve`)
      .set(auth(procurement.token))
      .send({});
    expect(decision.status).toBe(403);
  });
});
