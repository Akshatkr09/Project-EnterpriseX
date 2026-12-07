import { Prisma } from "@prisma/client";
import { prisma } from "../../core/db.js";
import { badRequest, conflict, notFound } from "../../core/errors.js";
import { ensureBranchAccess, ensureWarehouseAccess, type AuthUser } from "../../core/authz.js";
import { lineAmounts, money, num } from "../../core/money.js";
import { nextNumber } from "../../core/sequence.js";
import { audit } from "../../core/audit.js";
import { postJournal } from "../../services/journal.service.js";
import { lockStock, recordMovement, requireStock } from "../../services/stock.service.js";

export interface SoLineInput {
  itemId: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
}

export async function createSalesOrder(
  auth: AuthUser,
  input: {
    warehouseId: string;
    customerName: string;
    customerEmail?: string | null;
    lines: SoLineInput[];
  },
  request: import("express").Request,
) {
  if (!input.lines.length) throw badRequest("At least one sales order line is required");
  const warehouse = await prisma.warehouse.findFirst({
    where: { id: input.warehouseId, organizationId: auth.organizationId },
  });
  if (!warehouse) throw notFound("Warehouse not found");
  ensureBranchAccess(auth, warehouse.branchId);
  ensureWarehouseAccess(auth, warehouse.id);

  const itemIds = [...new Set(input.lines.map((line) => line.itemId))];
  const items = await prisma.item.findMany({
    where: { id: { in: itemIds }, organizationId: auth.organizationId, isActive: true },
  });
  if (items.length !== itemIds.length) throw badRequest("One or more items are invalid or inactive");

  let subtotal = 0;
  let taxTotal = 0;
  const lines = input.lines.map((line) => {
    const amounts = lineAmounts(line.quantity, line.unitPrice, line.taxRate);
    subtotal += num(amounts.net);
    taxTotal += num(amounts.tax);
    return {
      itemId: line.itemId,
      quantity: line.quantity,
      unitPrice: money(line.unitPrice),
      taxRate: new Prisma.Decimal(line.taxRate),
      lineTotal: amounts.gross,
    };
  });

  return prisma.$transaction(async (tx) => {
    const number = await nextNumber(tx, auth.organizationId, "SO", "SO");
    const so = await tx.salesOrder.create({
      data: {
        organizationId: auth.organizationId,
        branchId: warehouse.branchId,
        warehouseId: warehouse.id,
        number,
        customerName: input.customerName,
        customerEmail: input.customerEmail ?? null,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(subtotal + taxTotal),
        createdById: auth.id,
        lines: { create: lines },
      },
      include: { lines: { include: { item: true } }, warehouse: true },
    });
    await audit(tx, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "SALES_ORDER_CREATED",
      entityType: "SalesOrder",
      entityId: so.id,
      after: so,
      request,
    });
    return so;
  });
}

export async function confirmSalesOrder(
  auth: AuthUser,
  id: string,
  request: import("express").Request,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "SalesOrder" WHERE "id" = ${id} AND "organizationId" = ${auth.organizationId} FOR UPDATE`;
    const so = await tx.salesOrder.findFirst({
      where: { id, organizationId: auth.organizationId },
      include: { lines: { include: { item: true } } },
    });
    if (!so) throw notFound("Sales order not found");
    ensureBranchAccess(auth, so.branchId);
    ensureWarehouseAccess(auth, so.warehouseId);
    if (so.status !== "DRAFT") throw conflict("Only draft sales orders can be confirmed");

    let cogs = 0;
    for (const line of so.lines) {
      await lockStock(tx, so.warehouseId, line.itemId);
      const balance = await requireStock(
        tx,
        auth.organizationId,
        so.warehouseId,
        line.itemId,
        num(line.quantity),
      );
      const fallback = num(line.item.standardCost);
      const unitCost = balance.averageCost > 0 ? balance.averageCost : fallback;
      cogs += num(line.quantity) * unitCost;
      await recordMovement(tx, {
        organizationId: auth.organizationId,
        warehouseId: so.warehouseId,
        itemId: line.itemId,
        type: "ISSUE",
        quantity: -num(line.quantity),
        unitCost,
        refType: "SALES_ORDER",
        refId: so.id,
        createdById: auth.id,
      });
    }

    await postJournal(tx, {
      organizationId: auth.organizationId,
      branchId: so.branchId,
      memo: `Cost of goods sold for sales order ${so.number}`,
      sourceType: "SALES_ORDER",
      sourceId: so.id,
      createdById: auth.id,
      lines: [
        { accountCode: "5000", debit: cogs, description: "Cost of goods sold" },
        { accountCode: "1200", credit: cogs, description: "Inventory issued" },
      ],
    });

    const updated = await tx.salesOrder.update({
      where: { id: so.id },
      data: { status: "CONFIRMED" },
    });
    await audit(tx, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "SALES_ORDER_CONFIRMED",
      entityType: "SalesOrder",
      entityId: so.id,
      before: { status: so.status },
      after: { status: updated.status, cogs },
      request,
    });
    return updated;
  });
}

export async function issueSalesInvoice(
  auth: AuthUser,
  id: string,
  input: { invoiceDate?: Date; dueDate?: Date },
  request: import("express").Request,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "SalesOrder" WHERE "id" = ${id} AND "organizationId" = ${auth.organizationId} FOR UPDATE`;
    const so = await tx.salesOrder.findFirst({
      where: { id, organizationId: auth.organizationId },
      include: { lines: true, invoices: true },
    });
    if (!so) throw notFound("Sales order not found");
    ensureBranchAccess(auth, so.branchId);
    if (so.status !== "CONFIRMED") throw conflict("Only confirmed sales orders can be invoiced");
    if (so.invoices.length) throw conflict("This sales order has already been invoiced");

    const invoiceDate = input.invoiceDate ?? new Date();
    const dueDate = input.dueDate ?? new Date(invoiceDate.getTime() + 30 * 24 * 60 * 60 * 1000);
    if (dueDate < invoiceDate) throw badRequest("dueDate must be on or after invoiceDate");

    const number = await nextNumber(tx, auth.organizationId, "SALES_INVOICE", "SI", invoiceDate);
    const invoice = await tx.salesInvoice.create({
      data: {
        organizationId: auth.organizationId,
        branchId: so.branchId,
        soId: so.id,
        number,
        invoiceDate,
        dueDate,
        customerName: so.customerName,
        subtotal: so.subtotal,
        taxTotal: so.taxTotal,
        total: so.total,
        createdById: auth.id,
      },
    });

    const journalLines = [
      { accountCode: "1100", debit: num(so.total), description: `Receivable ${invoice.number}` },
      { accountCode: "4000", credit: num(so.subtotal), description: "Sales revenue" },
    ];
    if (num(so.taxTotal) > 0) {
      journalLines.push({
        accountCode: "2200",
        credit: num(so.taxTotal),
        description: "Sales tax payable",
      });
    }
    await postJournal(tx, {
      organizationId: auth.organizationId,
      branchId: so.branchId,
      date: invoiceDate,
      memo: `Sales invoice ${invoice.number} for ${so.number}`,
      sourceType: "SALES_INVOICE",
      sourceId: invoice.id,
      createdById: auth.id,
      lines: journalLines,
    });

    await tx.salesOrder.update({ where: { id: so.id }, data: { status: "INVOICED" } });
    await audit(tx, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "SALES_INVOICE_ISSUED",
      entityType: "SalesInvoice",
      entityId: invoice.id,
      after: invoice,
      request,
    });
    return invoice;
  });
}

export async function cancelSalesOrder(
  auth: AuthUser,
  id: string,
  request: import("express").Request,
) {
  return prisma.$transaction(async (tx) => {
    const so = await tx.salesOrder.findFirst({
      where: { id, organizationId: auth.organizationId },
      include: { invoices: true },
    });
    if (!so) throw notFound("Sales order not found");
    ensureBranchAccess(auth, so.branchId);
    if (so.status !== "DRAFT") throw conflict("Only draft sales orders can be cancelled");
    const updated = await tx.salesOrder.update({ where: { id: so.id }, data: { status: "CANCELLED" } });
    await audit(tx, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "SALES_ORDER_CANCELLED",
      entityType: "SalesOrder",
      entityId: so.id,
      before: { status: so.status },
      after: { status: updated.status },
      request,
    });
    return updated;
  });
}
