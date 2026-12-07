import { Prisma } from "@prisma/client";
import { prisma } from "../../core/db.js";
import { badRequest, conflict, notFound } from "../../core/errors.js";
import { ensureBranchAccess, type AuthUser } from "../../core/authz.js";
import { lineAmounts, money, num } from "../../core/money.js";
import { nextNumber } from "../../core/sequence.js";
import { audit } from "../../core/audit.js";
import { postJournal } from "../../services/journal.service.js";

export async function createVendorInvoice(
  auth: AuthUser,
  input: {
    poId: string;
    vendorRef: string;
    invoiceDate: Date;
    dueDate: Date;
    notes?: string | null;
    lines?: Array<{ poLineId: string; quantity: number; unitPrice: number }>;
  },
  request: import("express").Request,
) {
  if (input.dueDate < input.invoiceDate) throw badRequest("dueDate must be on or after invoiceDate");

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${input.poId} AND "organizationId" = ${auth.organizationId} FOR UPDATE`;
    const po = await tx.purchaseOrder.findFirst({
      where: { id: input.poId, organizationId: auth.organizationId },
      include: {
        lines: { include: { item: true } },
        goodsReceipts: { where: { status: "POSTED" }, include: { lines: true } },
        invoices: { where: { status: { not: "VOID" } }, include: { lines: true } },
      },
    });
    if (!po) throw notFound("Purchase order not found");
    ensureBranchAccess(auth, po.branchId);
    if (!["PARTIALLY_RECEIVED", "RECEIVED"].includes(po.status)) {
      throw conflict("Goods must be received before an invoice can be matched");
    }

    const received = new Map<string, number>();
    for (const receipt of po.goodsReceipts) {
      for (const line of receipt.lines) {
        received.set(line.poLineId, (received.get(line.poLineId) ?? 0) + num(line.quantity));
      }
    }
    const invoiced = new Map<string, number>();
    for (const invoice of po.invoices) {
      for (const line of invoice.lines) {
        invoiced.set(line.poLineId, (invoiced.get(line.poLineId) ?? 0) + num(line.quantity));
      }
    }

    const requested =
      input.lines ??
      po.lines
        .map((line) => ({
          poLineId: line.id,
          quantity: Number(
            Math.max(
              0,
              (received.get(line.id) ?? 0) - (invoiced.get(line.id) ?? 0),
            ).toFixed(3),
          ),
          unitPrice: num(line.unitPrice),
        }))
        .filter((line) => line.quantity > 0.0005);

    if (!requested.length) {
      throw conflict("There is no received quantity left to invoice for this purchase order");
    }

    const normalized = requested.map((line) => {
      const poLine = po.lines.find((candidate) => candidate.id === line.poLineId);
      if (!poLine) throw badRequest("Invoice line does not belong to this purchase order");
      const available =
        (received.get(line.poLineId) ?? 0) - (invoiced.get(line.poLineId) ?? 0);
      if (line.quantity <= 0) throw badRequest("Invoice quantities must be greater than zero");
      if (line.quantity > available + 0.0005) {
        throw conflict("Invoice quantity exceeds received, uninvoiced quantity", {
          poLineId: line.poLineId,
          available: Number(available.toFixed(3)),
          requested: line.quantity,
        });
      }
      const priceDifference = Math.abs(line.unitPrice - num(poLine.unitPrice));
      if (priceDifference > 0.01) {
        throw conflict("Invoice price does not match the purchase order", {
          poLineId: line.poLineId,
          orderedPrice: num(poLine.unitPrice),
          invoicePrice: line.unitPrice,
        });
      }
      const amounts = lineAmounts(line.quantity, line.unitPrice, num(poLine.taxRate));
      return {
        poLineId: line.poLineId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        taxRate: num(poLine.taxRate),
        net: num(amounts.net),
        tax: num(amounts.tax),
        gross: num(amounts.gross),
      };
    });

    const subtotal = normalized.reduce((sum, line) => sum + line.net, 0);
    const taxTotal = normalized.reduce((sum, line) => sum + line.tax, 0);
    const total = subtotal + taxTotal;

    const number = await nextNumber(tx, auth.organizationId, "VENDOR_INVOICE", "VI", input.invoiceDate);
    const invoice = await tx.vendorInvoice.create({
      data: {
        organizationId: auth.organizationId,
        branchId: po.branchId,
        vendorId: po.vendorId,
        poId: po.id,
        number,
        vendorRef: input.vendorRef,
        invoiceDate: input.invoiceDate,
        dueDate: input.dueDate,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(total),
        status: "MATCHED",
        createdById: auth.id,
        lines: {
          create: normalized.map((line) => ({
            poLineId: line.poLineId,
            quantity: line.quantity,
            unitPrice: money(line.unitPrice),
            taxRate: new Prisma.Decimal(line.taxRate),
            lineTotal: money(line.gross),
          })),
        },
      },
      include: { lines: true, vendor: true, po: true },
    });

    const journalLines = [
      { accountCode: "2100", debit: subtotal, description: "Clear goods received not invoiced" },
      { accountCode: "2000", credit: total, description: `Payable ${invoice.number}` },
    ];
    if (taxTotal > 0) {
      journalLines.splice(1, 0, {
        accountCode: "1310",
        debit: taxTotal,
        description: "Input tax receivable",
      });
    }
    await postJournal(tx, {
      organizationId: auth.organizationId,
      branchId: po.branchId,
      date: input.invoiceDate,
      memo: `Vendor invoice ${invoice.number} matched to ${po.number}`,
      sourceType: "VENDOR_INVOICE",
      sourceId: invoice.id,
      createdById: auth.id,
      lines: journalLines,
    });

    await audit(tx, {
      organizationId: auth.organizationId,
      actorId: auth.id,
      action: "VENDOR_INVOICE_MATCHED",
      entityType: "VendorInvoice",
      entityId: invoice.id,
      after: invoice,
      request,
    });
    return invoice;
  });
}
