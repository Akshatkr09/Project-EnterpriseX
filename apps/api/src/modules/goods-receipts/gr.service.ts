import { Prisma } from "@prisma/client";
import { prisma } from "../../core/db.js";
import { badRequest, conflict, notFound } from "../../core/errors.js";
import { ensureBranchAccess, ensureWarehouseAccess, type AuthUser } from "../../core/authz.js";
import { money, num, qty as toQty } from "../../core/money.js";
import { nextNumber } from "../../core/sequence.js";
import { audit } from "../../core/audit.js";
import { postJournal } from "../../services/journal.service.js";
import { recordMovement } from "../../services/stock.service.js";

export async function createGoodsReceipt(
  auth: AuthUser,
  input: {
    poId: string;
    warehouseId?: string;
    notes?: string | null;
    lines: Array<{ poLineId: string; quantity: number }>;
  },
  request: import("express").Request,
) {
  if (!input.lines.length) throw badRequest("At least one receipt line is required");
  if (input.lines.some((line) => line.quantity <= 0)) {
    throw badRequest("Received quantities must be greater than zero");
  }

  return prisma.$transaction(async (tx) => {
    // Lock the PO so two receipts cannot over-receive the same line.
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "PurchaseOrder"
      WHERE "id" = ${input.poId} AND "organizationId" = ${auth.organizationId}
      FOR UPDATE
    `;
    if (!locked.length) throw notFound("Purchase order not found");

    const po = await tx.purchaseOrder.findFirst({
      where: { id: input.poId, organizationId: auth.organizationId },
      include: { lines: { include: { item: true } }, goodsReceipts: { include: { lines: true } } },
    });
    if (!po) throw notFound("Purchase order not found");
    ensureBranchAccess(auth, po.branchId);
    const warehouseId = input.warehouseId ?? po.warehouseId;
    ensureWarehouseAccess(auth, warehouseId);
    if (!["APPROVED", "PARTIALLY_RECEIVED"].includes(po.status)) {
      throw conflict(`Purchase order cannot be received while in ${po.status} status`);
    }

    const receiptLines = new Map<string, number>();
    for (const line of input.lines) {
      receiptLines.set(line.poLineId, (receiptLines.get(line.poLineId) ?? 0) + line.quantity);
    }

    const receivedLines = await tx.goodsReceiptLine.findMany({
      where: {
        poLine: { poId: po.id },
        receipt: { status: "POSTED" },
      },
      select: { poLineId: true, quantity: true },
    });
    const receivedMap = new Map<string, number>();
    for (const line of receivedLines) {
      receivedMap.set(line.poLineId, (receivedMap.get(line.poLineId) ?? 0) + num(line.quantity));
    }

    let receiptValue = 0;
    const data = input.lines.map((line) => {
      const poLine = po.lines.find((candidate) => candidate.id === line.poLineId);
      if (!poLine) throw badRequest("Receipt line does not belong to this purchase order");
      const already = receivedMap.get(line.poLineId) ?? 0;
      const remaining = num(poLine.quantity) - already;
      if (line.quantity > remaining + 0.0005) {
        throw conflict("Received quantity exceeds the remaining ordered quantity", {
          poLineId: line.poLineId,
          remaining: Number(remaining.toFixed(3)),
          receivedNow: line.quantity,
        });
      }
      receiptValue += line.quantity * num(poLine.unitPrice);
      return {
        poLineId: line.poLineId,
        itemId: poLine.itemId,
        quantity: toQty(line.quantity),
        unitCost: money(poLine.unitPrice),
      };
    });

    const number = await nextNumber(tx, auth.organizationId, "GR", "GR");
    const receipt = await tx.goodsReceipt.create({
      data: {
        organizationId: auth.organizationId,
        branchId: po.branchId,
        warehouseId,
        poId: po.id,
        number,
        receivedById: auth.id,
        notes: input.notes ?? null,
        lines: { create: data },
      },
      include: { lines: { include: { item: true } }, po: { include: { vendor: true } } },
    });

    for (const line of data) {
      await recordMovement(tx, {
        organizationId: auth.organizationId,
        warehouseId,
        itemId: line.itemId,
        type: "RECEIPT",
        quantity: num(line.quantity),
        unitCost: num(line.unitCost),
        refType: "GOODS_RECEIPT",
        refId: receipt.id,
        createdById: auth.id,
      });
    }

    await postJournal(tx, {
      organizationId: auth.organizationId,
      branchId: po.branchId,
      memo: `Goods receipt ${receipt.number} for purchase order ${po.number}`,
      sourceType: "GOODS_RECEIPT",
      sourceId: receipt.id,
      createdById: auth.id,
      lines: [
        { accountCode: "1200", debit: receiptValue, description: "Inventory received" },
        { accountCode: "2100", credit: receiptValue, description: "Goods received not invoiced" },
      ],
    });

    const totals = await tx.goodsReceiptLine.findMany({
      where: { poLine: { poId: po.id }, receipt: { status: "POSTED" } },
      select: { poLineId: true, quantity: true },
    });
    const receivedNow = new Map<string, number>();
    for (const line of totals) {
      receivedNow.set(line.poLineId, (receivedNow.get(line.poLineId) ?? 0) + num(line.quantity));
    }
    const fullyReceived = po.lines.every(
      (line) => (receivedNow.get(line.id) ?? 0) + 0.0005 >= num(line.quantity),
    );
    await tx.purchaseOrder.update({
      where: { id: po.id },
      data: { status: fullyReceived ? "RECEIVED" : "PARTIALLY_RECEIVED" },
    });

    await audit(tx, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "GOODS_RECEIPT_POSTED",
      entityType: "GoodsReceipt",
      entityId: receipt.id,
      after: { number: receipt.number, poId: po.id, value: receiptValue },
      request,
    });
    return receipt;
  });
}
