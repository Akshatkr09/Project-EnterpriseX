import { PrismaClient, type Role } from "@prisma/client";
import bcrypt from "bcryptjs";

/**
 * Deterministic fixtures for the integration suite. A dedicated test database
 * is truncated once per run so tests never touch development data.
 */
export interface Fixtures {
  organizationId: string;
  branchId: string;
  warehouseId: string;
  vendorId: string;
  secondVendorId: string;
  itemId: string;
  secondItemId: string;
  users: Record<Role, { id: string; email: string; approvals: number }>;
}

const globalCache = globalThis as typeof globalThis & { __exFixtures?: Fixtures };

const ACCOUNTS = [
  { code: "1000", name: "Cash", type: "ASSET" },
  { code: "1010", name: "Bank", type: "ASSET" },
  { code: "1100", name: "Accounts Receivable", type: "ASSET" },
  { code: "1200", name: "Inventory", type: "ASSET" },
  { code: "1310", name: "Input Tax Receivable", type: "ASSET" },
  { code: "2000", name: "Accounts Payable", type: "LIABILITY" },
  { code: "2100", name: "Goods Received Not Invoiced", type: "LIABILITY" },
  { code: "2200", name: "Sales Tax Payable", type: "LIABILITY" },
  { code: "3000", name: "Retained Earnings", type: "EQUITY" },
  { code: "4000", name: "Sales Revenue", type: "REVENUE" },
  { code: "5000", name: "Cost of Goods Sold", type: "EXPENSE" },
  { code: "5100", name: "Operating Expenses", type: "EXPENSE" },
  { code: "5200", name: "Purchase Price Variance", type: "EXPENSE" },
  { code: "5300", name: "Inventory Adjustment", type: "EXPENSE" },
] as const;

const PASSWORD = "Password123!";

const USERS: Array<{ role: Role; email: string; name: string; approvals?: number }> = [
  { role: "ADMIN", email: "admin@test.enterprisex", name: "Admin Tester", approvals: 10_000_000 },
  { role: "PROCUREMENT", email: "procurement@test.enterprisex", name: "Procurement Tester" },
  { role: "WAREHOUSE", email: "warehouse@test.enterprisex", name: "Warehouse Tester" },
  { role: "SALES", email: "sales@test.enterprisex", name: "Sales Tester" },
  { role: "FINANCE", email: "finance@test.enterprisex", name: "Finance Tester", approvals: 2_000_000 },
  { role: "MANAGER", email: "manager@test.enterprisex", name: "Manager Tester", approvals: 500_000 },
];

export async function ensureFixtures(prisma = new PrismaClient()): Promise<Fixtures> {
  if (globalCache.__exFixtures) return globalCache.__exFixtures;

  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (tables.length > 0) {
    const list = tables.map((row) => `"${row.tablename}"`).join(", ");
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  }

  const organization = await prisma.organization.create({ data: { name: "EnterpriseX Test Org" } });
  const branch = await prisma.branch.create({
    data: { organizationId: organization.id, code: "TST", name: "Test Branch" },
  });
  const warehouse = await prisma.warehouse.create({
    data: { organizationId: organization.id, branchId: branch.id, code: "TWH", name: "Test Warehouse" },
  });

  await prisma.account.createMany({
    data: ACCOUNTS.map((account) => ({ ...account, organizationId: organization.id })),
  });

  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const users = {} as Fixtures["users"];
  for (const spec of USERS) {
    const created = await prisma.user.create({
      data: {
        organizationId: organization.id,
        branchId: branch.id,
        warehouseId: spec.role === "WAREHOUSE" ? warehouse.id : null,
        email: spec.email,
        name: spec.name,
        role: spec.role,
        approvalLimit: spec.approvals ?? null,
        passwordHash,
      },
    });
    users[spec.role] = { id: created.id, email: created.email, approvals: spec.approvals ?? 0 };
  }

  const vendor = await prisma.vendor.create({
    data: { organizationId: organization.id, code: "TEST-V", name: "Test Vendor" },
  });
  const secondVendor = await prisma.vendor.create({
    data: { organizationId: organization.id, code: "TEST-V2", name: "Second Vendor" },
  });

  const item = await prisma.item.create({
    data: {
      organizationId: organization.id,
      sku: "ITEM-A",
      name: "Test Item A",
      standardCost: 100,
      salePrice: 200,
      reorderLevel: 5,
    },
  });
  const secondItem = await prisma.item.create({
    data: {
      organizationId: organization.id,
      sku: "ITEM-B",
      name: "Test Item B",
      standardCost: 50,
      salePrice: 90,
      reorderLevel: 5,
    },
  });

  const fixtures: Fixtures = {
    organizationId: organization.id,
    branchId: branch.id,
    warehouseId: warehouse.id,
    vendorId: vendor.id,
    secondVendorId: secondVendor.id,
    itemId: item.id,
    secondItemId: secondItem.id,
    users,
  };
  globalCache.__exFixtures = fixtures;
  await prisma.$disconnect();
  return fixtures;
}

export const TEST_PASSWORD = PASSWORD;
