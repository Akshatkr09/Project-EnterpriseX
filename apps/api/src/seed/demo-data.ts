import type { Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { createPurchaseOrder, submitPurchaseOrder, decidePurchaseOrder } from "../modules/purchase-orders/po.service.js";
import { createGoodsReceipt } from "../modules/goods-receipts/gr.service.js";
import { createVendorInvoice } from "../modules/invoices/vendor-invoice.service.js";
import { applyPayment } from "../modules/payments/payments.service.js";
import {
  createSalesOrder,
  confirmSalesOrder,
  issueSalesInvoice,
} from "../modules/sales/sales.service.js";
import { postJournal } from "../services/journal.service.js";
import { recordMovement } from "../services/stock.service.js";
import type { AuthUser } from "../core/authz.js";
import { prisma } from "../core/db.js";
import type { Request } from "express";

const request = { requestId: "seed" } as Request;
const PASSWORD = "Password123!";

const ACCOUNTS: Array<{ code: string; name: string; type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE" }> = [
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
];

export async function seedDemoData(): Promise<void> {
  const userCount = await prisma.user.count();
  if (userCount > 0) {
    console.log("Seed skipped: users already exist.");
    return;
  }

  // A previous seed may have stopped half-way before creating users. Remove the
  // partial organization so the retry starts from a clean slate.
  const partial = await prisma.organization.findFirst({ where: { name: "EnterpriseX Demo" } });
  if (partial) {
    console.warn("Removing partially seeded organization before retrying the seed.");
    await prisma.organization.delete({ where: { id: partial.id } });
  }

  const organization = await prisma.organization.create({ data: { name: "EnterpriseX Demo" } });
  const branch = await prisma.branch.create({
    data: { organizationId: organization.id, code: "HQ", name: "Head Office" },
  });
  const warehouse = await prisma.warehouse.create({
    data: { organizationId: organization.id, branchId: branch.id, code: "MAIN", name: "Main Warehouse" },
  });
  const departments = await Promise.all(
    ["Finance", "Procurement", "Warehouse", "Sales"].map((name) =>
      prisma.department.create({ data: { organizationId: organization.id, name } }),
    ),
  );
  const department = (name: string) => departments.find((row) => row.name === name)!.id;
  const passwordHash = await bcrypt.hash(PASSWORD, 12);

  const usersSpec: Array<{
    email: string;
    name: string;
    role: Role;
    departmentId: string;
    approvalLimit?: number;
    warehouseId?: string;
  }> = [
    { email: "admin@enterprisex.dev", name: "Avery Admin", role: "ADMIN", departmentId: department("Finance"), approvalLimit: 10_000_000 },
    { email: "procurement@enterprisex.dev", name: "Priya Procurement", role: "PROCUREMENT", departmentId: department("Procurement") },
    { email: "warehouse@enterprisex.dev", name: "Wes Warehouse", role: "WAREHOUSE", departmentId: department("Warehouse"), warehouseId: warehouse.id },
    { email: "sales@enterprisex.dev", name: "Sara Sales", role: "SALES", departmentId: department("Sales") },
    { email: "finance@enterprisex.dev", name: "Farah Finance", role: "FINANCE", departmentId: department("Finance"), approvalLimit: 1_000_000 },
    { email: "manager@enterprisex.dev", name: "Morgan Manager", role: "MANAGER", departmentId: department("Finance"), approvalLimit: 500_000 },
  ];

  const users: Record<string, AuthUser> = {};
  for (const spec of usersSpec) {
    const created = await prisma.user.create({
      data: {
        organizationId: organization.id,
        branchId: branch.id,
        departmentId: spec.departmentId,
        warehouseId: spec.warehouseId ?? null,
        email: spec.email,
        name: spec.name,
        role: spec.role,
        approvalLimit: spec.approvalLimit ?? null,
        passwordHash,
      },
    });
    users[spec.role] = {
      id: created.id,
      organizationId: organization.id,
      branchId: branch.id,
      warehouseId: created.warehouseId,
      departmentId: created.departmentId,
      email: created.email,
      name: created.name,
      role: created.role,
      approvalLimit: created.approvalLimit?.toString() ?? null,
    };
  }

  await prisma.account.createMany({
    data: ACCOUNTS.map((account) => ({ ...account, organizationId: organization.id })),
  });

  const vendorSpecs = [
    { code: "ACME", name: "Acme Supplies", email: "sales@acme.example", taxId: "TX-ACME-001" },
    { code: "NORTHWIND", name: "Northwind Traders", email: "orders@northwind.example", taxId: "TX-NW-002" },
    { code: "GLOBEX", name: "Globex Office", email: "hello@globex.example", taxId: "TX-GX-003" },
  ];
  const vendors = await Promise.all(
    vendorSpecs.map((vendor) =>
      prisma.vendor.create({
        data: {
          organizationId: organization.id,
          code: vendor.code,
          name: vendor.name,
          email: vendor.email,
          taxId: vendor.taxId,
          address: "Synthetic demo address",
        },
      }),
    ),
  );

  const itemSpecs = [
    { sku: "LAPTOP-14", name: "14-inch Business Laptop", unit: "unit", standardCost: 900, salePrice: 1350, reorderLevel: 4 },
    { sku: "MONITOR-27", name: "27-inch Monitor", unit: "unit", standardCost: 300, salePrice: 450, reorderLevel: 3 },
    { sku: "DESK-CHAIR", name: "Ergonomic Desk Chair", unit: "unit", standardCost: 240, salePrice: 420, reorderLevel: 2 },
    { sku: "PRINTER-A4", name: "A4 Office Printer", unit: "unit", standardCost: 180, salePrice: 290, reorderLevel: 5 },
  ];
  const items = await Promise.all(
    itemSpecs.map((item) =>
      prisma.item.create({
        data: {
          organizationId: organization.id,
          sku: item.sku,
          name: item.name,
          unit: item.unit,
          standardCost: item.standardCost,
          salePrice: item.salePrice,
          reorderLevel: item.reorderLevel,
        },
      }),
    ),
  );
  const item = (sku: string) => items.find((row) => row.sku === sku)!;
  const vendor = (code: string) => vendors.find((row) => row.code === code)!;

  // Opening stock for printers (low stock after issue) and chairs.
  await prisma.$transaction(async (tx) => {
    await recordMovement(tx, {
      organizationId: organization.id,
      warehouseId: warehouse.id,
      itemId: item("PRINTER-A4").id,
      type: "RECEIPT",
      quantity: 2,
      unitCost: 180,
      refType: "OPENING_STOCK",
      refId: "seed-opening-printers",
      createdById: users.ADMIN.id,
    });
    await recordMovement(tx, {
      organizationId: organization.id,
      warehouseId: warehouse.id,
      itemId: item("DESK-CHAIR").id,
      type: "RECEIPT",
      quantity: 4,
      unitCost: 240,
      refType: "OPENING_STOCK",
      refId: "seed-opening-chairs",
      createdById: users.ADMIN.id,
    });
    await postJournal(tx, {
      organizationId: organization.id,
      branchId: branch.id,
      memo: "Opening inventory",
      sourceType: "OPENING_STOCK",
      sourceId: "seed-opening",
      createdById: users.ADMIN.id,
      lines: [
        { accountCode: "1200", debit: 2 * 180 + 4 * 240, description: "Opening inventory" },
        { accountCode: "3000", credit: 2 * 180 + 4 * 240, description: "Opening equity" },
      ],
    });
  });

  // Completed purchase-to-pay cycle.
  const po = await createPurchaseOrder(
    users.PROCUREMENT,
    {
      vendorId: vendor("ACME").id,
      warehouseId: warehouse.id,
      notes: "Q1 laptop refresh for the sales team",
      lines: [
        { itemId: item("LAPTOP-14").id, quantity: 10, unitPrice: 900, taxRate: 10 },
        { itemId: item("MONITOR-27").id, quantity: 5, unitPrice: 300, taxRate: 10 },
      ],
    },
    request,
  );
  await submitPurchaseOrder(users.PROCUREMENT, po.id, request);
  await decidePurchaseOrder(users.MANAGER, po.id, "APPROVED", "Approved for Q1", request);
  const receipt = await createGoodsReceipt(
    users.WAREHOUSE,
    {
      poId: po.id,
      notes: "All items received in good condition",
      lines: [
        { poLineId: po.lines[0].id, quantity: 10 },
        { poLineId: po.lines[1].id, quantity: 5 },
      ],
    },
    request,
  );
  await createVendorInvoice(
    users.FINANCE,
    {
      poId: po.id,
      vendorRef: "ACME-INV-2026-001",
      invoiceDate: new Date(),
      dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
    request,
  );
  const vendorInvoice = await prisma.vendorInvoice.findFirstOrThrow({
    where: { poId: po.id, organizationId: organization.id },
  });
  await applyPayment({
    organizationId: organization.id,
    actorId: users.FINANCE.id,
    invoiceType: "PURCHASE",
    invoiceId: vendorInvoice.id,
    amount: Number(vendorInvoice.total),
    method: "BANK_TRANSFER",
    reference: "ACME-PAY-001",
    request,
  });

  // Issued and paid sales cycle.
  const so = await createSalesOrder(
    users.SALES,
    {
      warehouseId: warehouse.id,
      customerName: "Contoso Retail",
      customerEmail: "ap@contoso.example",
      lines: [
        { itemId: item("LAPTOP-14").id, quantity: 3, unitPrice: 1350, taxRate: 10 },
        { itemId: item("MONITOR-27").id, quantity: 2, unitPrice: 450, taxRate: 10 },
      ],
    },
    request,
  );
  await confirmSalesOrder(users.SALES, so.id, request);
  const salesInvoice = await issueSalesInvoice(users.SALES, so.id, {}, request);
  await applyPayment({
    organizationId: organization.id,
    actorId: users.FINANCE.id,
    invoiceType: "SALES",
    invoiceId: salesInvoice.id,
    amount: Number(salesInvoice.total),
    method: "BANK_TRANSFER",
    reference: "CONTOSO-PAY-001",
    request,
  });

  // A pending approval for the manager to action in the UI.
  const pendingPo = await createPurchaseOrder(
    users.PROCUREMENT,
    {
      vendorId: vendor("GLOBEX").id,
      warehouseId: warehouse.id,
      notes: "Replacement office chairs",
      lines: [{ itemId: item("DESK-CHAIR").id, quantity: 6, unitPrice: 240, taxRate: 10 }],
    },
    request,
  );
  await submitPurchaseOrder(users.PROCUREMENT, pendingPo.id, request);

  // A draft sales order for the order-to-cash demonstration.
  await createSalesOrder(
    users.SALES,
    {
      warehouseId: warehouse.id,
      customerName: "Fabrikam Industries",
      customerEmail: "buyer@fabrikam.example",
      lines: [{ itemId: item("DESK-CHAIR").id, quantity: 1, unitPrice: 420, taxRate: 10 }],
    },
    request,
  );

  // One failed background job so operators can exercise the retry endpoint.
  await prisma.job.create({
    data: {
      organizationId: organization.id,
      type: "EMAIL",
      status: "FAILED",
      attempts: 3,
      maxAttempts: 3,
      lastError: "Simulated email provider failure",
      payload: {
        to: "finance@acme.example",
        subject: "Payment advice",
        message: "Synthetic failed notification for the retry demo.",
        simulateFailure: true,
      },
    },
  });

  console.log("Seed complete.");
  console.log("Demo users (password: Password123!):");
  for (const spec of usersSpec) console.log(`  ${spec.role.padEnd(12)} ${spec.email}`);
  console.log(`Purchase order ${po.number}, sales order ${so.number}, receipt ${receipt.number}.`);
}
