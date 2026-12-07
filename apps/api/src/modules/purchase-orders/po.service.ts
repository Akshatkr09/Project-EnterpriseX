import { Prisma } from "@prisma/client";
import { prisma } from "../../core/db.js";
import { badRequest, conflict, forbidden, notFound } from "../../core/errors.js";
import { lineAmounts, money, num } from "../../core/money.js";
import { nextNumber } from "../../core/sequence.js";
import { audit } from "../../core/audit.js";
import {
  assertApprovalLimit,
  ensureBranchAccess,
  ensureWarehouseAccess,
  type AuthUser,
} from "../../core/authz.js";

export interface PoLineInput {
  itemId: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
}

export async function createPurchaseOrder(
  auth: AuthUser,
  input: {
    vendorId: string;
    warehouseId: string;
    expectedDate?: Date | null;
    notes?: string | null;
    lines: PoLineInput[];
  },
  request: import("express").Request,
) {
  if (!input.lines.length) throw badRequest("At least one purchase order line is required");
  const [vendor, warehouse, items] = await Promise.all([
    prisma.vendor.findFirst({ where: { id: input.vendorId, organizationId: auth.organizationId, isActive: true } }),
    prisma.warehouse.findFirst({ where: { id: input.warehouseId, organizationId: auth.organizationId } }),
    prisma.item.findMany({
      where: { id: { in: input.lines.map((line) => line.itemId) }, organizationId: auth.organizationId, isActive: true },
    }),
  ]);
  if (!vendor) throw notFound("Vendor not found or inactive");
  if (!warehouse) throw notFound("Warehouse not found");
  ensureBranchAccess(auth, warehouse.branchId);
  ensureWarehouseAccess(auth, warehouse.id);
  if (items.length !== new Set(input.lines.map((line) => line.itemId)).size) {
    throw badRequest("One or more items are invalid or inactive");
  }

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
  const total = subtotal + taxTotal;

  const po = await prisma.$transaction(async (tx) => {
    const number = await nextNumber(tx, auth.organizationId, "PO", "PO");
    const created = await tx.purchaseOrder.create({
      data: {
        organizationId: auth.organizationId,
        branchId: warehouse.branchId,
        warehouseId: warehouse.id,
        vendorId: vendor.id,
        number,
        expectedDate: input.expectedDate ?? null,
        notes: input.notes ?? null,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(total),
        createdById: auth.id,
        lines: { create: lines },
      },
      include: { lines: { include: { item: true } }, vendor: true, warehouse: true },
    });
    await audit(tx, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "PURCHASE_ORDER_CREATED",
      entityType: "PurchaseOrder",
      entityId: created.id,
      after: created,
      request,
    });
    return created;
  });
  return po;
}

export async function submitPurchaseOrder(
  auth: AuthUser,
  id: string,
  request: import("express").Request,
) {
  return prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findFirst({
      where: { id, organizationId: auth.organizationId },
      include: { lines: true },
    });
    if (!po) throw notFound("Purchase order not found");
    ensureBranchAccess(auth, po.branchId);
    if (po.status !== "DRAFT") throw conflict("Only draft purchase orders can be submitted");

    const updated = await tx.purchaseOrder.update({
      where: { id: po.id },
      data: { status: "PENDING_APPROVAL" },
    });
    await tx.approval.create({
      data: {
        organizationId: auth.organizationId,
        entityType: "PurchaseOrder",
        entityId: po.id,
        amount: po.total,
        requestedById: auth.id,
      },
    });
    await audit(tx, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "PURCHASE_ORDER_SUBMITTED",
      entityType: "PurchaseOrder",
      entityId: po.id,
      before: { status: po.status },
      after: { status: updated.status },
      request,
    });
    return updated;
  });
}

export async function decidePurchaseOrder(
  auth: AuthUser,
  id: string,
  decision: "APPROVED" | "REJECTED",
  note: string | undefined,
  request: import("express").Request,
) {
  return prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findFirst({
      where: { id, organizationId: auth.organizationId },
      include: { lines: true },
    });
    if (!po) throw notFound("Purchase order not found");
    if (po.status !== "PENDING_APPROVAL") {
      throw conflict("Only purchase orders pending approval can be decided");
    }
    if (po.createdById === auth.id && auth.role !== "ADMIN") {
      throw forbidden("Segregation of duties: you cannot approve your own purchase order");
    }
    if (decision === "APPROVED") assertApprovalLimit(auth, num(po.total));

    const status = decision === "APPROVED" ? "APPROVED" : "DRAFT";
    const updated = await tx.purchaseOrder.update({
      where: { id: po.id },
      data: {
        status,
        ...(decision === "APPROVED" ? { approvedById: auth.id, approvedAt: new Date() } : {}),
      },
    });
    await tx.approval.updateMany({
      where: { organizationId: auth.organizationId, entityType: "PurchaseOrder", entityId: po.id, status: "PENDING" },
      data: { status: decision, decidedById: auth.id, decidedAt: new Date(), note: note ?? null },
    });
    await audit(tx, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: `PURCHASE_ORDER_${decision}`,
      entityType: "PurchaseOrder",
      entityId: po.id,
      before: { status: po.status },
      after: { status: updated.status, note },
      request,
    });
    return updated;
  });
}

export async function cancelPurchaseOrder(
  auth: AuthUser,
  id: string,
  request: import("express").Request,
) {
  return prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findFirst({
      where: { id, organizationId: auth.organizationId },
      include: { goodsReceipts: true, invoices: true },
    });
    if (!po) throw notFound("Purchase order not found");
    ensureBranchAccess(auth, po.branchId);
    if (po.goodsReceipts.length || po.invoices.length) {
      throw conflict("Purchase order has receipts or invoices and cannot be cancelled");
    }
    if (po.status === "CANCELLED") throw conflict("Purchase order is already cancelled");
    if (po.status === "RECEIVED") throw conflict("Received purchase orders cannot be cancelled");

    const updated = await tx.purchaseOrder.update({
      where: { id: po.id },
      data: { status: "CANCELLED" },
    });
    await tx.approval.updateMany({
      where: { organizationId: auth.organizationId, entityType: "PurchaseOrder", entityId: po.id, status: "PENDING" },
      data: { status: "REJECTED", decidedById: auth.id, decidedAt: new Date(), note: "PO cancelled" },
    });
    await audit(tx, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "PURCHASE_ORDER_CANCELLED",
      entityType: "PurchaseOrder",
      entityId: po.id,
      before: { status: po.status },
      after: { status: updated.status },
      request,
    });
    return updated;
  });
}

export async function updatePurchaseOrder(
  auth: AuthUser,
  id: string,
  input: {
    vendorId?: string;
    warehouseId?: string;
    expectedDate?: Date | null;
    notes?: string | null;
    lines?: PoLineInput[];
  },
  request: import("express").Request,
) {
  return prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findFirst({
      where: { id, organizationId: auth.organizationId },
      include: { lines: true },
    });
    if (!po) throw notFound("Purchase order not found");
    ensureBranchAccess(auth, po.branchId);
    if (po.status !== "DRAFT") throw conflict("Only draft purchase orders can be edited");

    const warehouseId = input.warehouseId ?? po.warehouseId;
    const warehouse = await tx.warehouse.findFirst({
      where: { id: warehouseId, organizationId: auth.organizationId },
    });
    if (!warehouse) throw notFound("Warehouse not found");
    ensureBranchAccess(auth, warehouse.branchId);
    ensureWarehouseAccess(auth, warehouse.id);

    let totals = { subtotal: num(po.subtotal), taxTotal: num(po.taxTotal), total: num(po.total) };
    let linesData: Prisma.PurchaseOrderLineCreateWithoutPoInput[] | undefined;
    if (input.lines) {
      if (!input.lines.length) throw badRequest("At least one line is required");
      const itemIds = [...new Set(input.lines.map((line) => line.itemId))];
      const items = await tx.item.findMany({
        where: { id: { in: itemIds }, organizationId: auth.organizationId, isActive: true },
      });
      if (items.length !== itemIds.length) throw badRequest("One or more items are invalid");
      let subtotal = 0;
      let taxTotal = 0;
      linesData = input.lines.map((line) => {
        const amounts = lineAmounts(line.quantity, line.unitPrice, line.taxRate);
        subtotal += num(amounts.net);
        taxTotal += num(amounts.tax);
        return {
          item: { connect: { id: line.itemId } },
          quantity: line.quantity,
          unitPrice: money(line.unitPrice),
          taxRate: new Prisma.Decimal(line.taxRate),
          lineTotal: amounts.gross,
        };
      });
      totals = { subtotal, taxTotal, total: subtotal + taxTotal };
    }

    if (linesData) {
      await tx.purchaseOrderLine.deleteMany({ where: { poId: po.id } });
    }
    const updated = await tx.purchaseOrder.update({
      where: { id: po.id },
      data: {
        warehouseId,
        vendorId: input.vendorId ?? po.vendorId,
        expectedDate: input.expectedDate === undefined ? po.expectedDate : input.expectedDate,
        notes: input.notes === undefined ? po.notes : input.notes,
        subtotal: money(totals.subtotal),
        taxTotal: money(totals.taxTotal),
        total: money(totals.total),
        ...(linesData ? { lines: { create: linesData } } : {}),
      },
      include: { lines: { include: { item: true } }, vendor: true, warehouse: true },
    });
    await audit(tx, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "PURCHASE_ORDER_UPDATED",
      entityType: "PurchaseOrder",
      entityId: po.id,
      before: po,
      after: updated,
      request,
    });
    return updated;
  });
}
