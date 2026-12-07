import { Prisma } from "@prisma/client";
import { prisma } from "../../core/db.js";
import { badRequest, conflict, notFound } from "../../core/errors.js";
import { money, num } from "../../core/money.js";
import { nextNumber } from "../../core/sequence.js";
import { audit } from "../../core/audit.js";
import { postJournal } from "../../services/journal.service.js";

export interface ApplyPaymentInput {
  organizationId: string;
  actorId: string;
  invoiceType: "PURCHASE" | "SALES";
  invoiceId: string;
  amount: number;
  method?: "BANK_TRANSFER" | "CARD" | "CASH" | "OTHER";
  reference?: string | null;
  notes?: string | null;
  paymentDate?: Date;
  source?: string;
  request?: import("express").Request;
}

export async function applyPayment(input: ApplyPaymentInput) {
  return prisma.$transaction(async (tx) => {
    if (input.invoiceType === "PURCHASE") {
      await tx.$queryRaw`SELECT "id" FROM "VendorInvoice" WHERE "id" = ${input.invoiceId} AND "organizationId" = ${input.organizationId} FOR UPDATE`;
    } else {
      await tx.$queryRaw`SELECT "id" FROM "SalesInvoice" WHERE "id" = ${input.invoiceId} AND "organizationId" = ${input.organizationId} FOR UPDATE`;
    }

    const paymentDate = input.paymentDate ?? new Date();
    const direction = input.invoiceType === "PURCHASE" ? "OUTBOUND" : "INBOUND";

    if (input.invoiceType === "PURCHASE") {
      const invoice = await tx.vendorInvoice.findFirst({
        where: { id: input.invoiceId, organizationId: input.organizationId },
        include: { vendor: true },
      });
      if (!invoice) throw notFound("Vendor invoice not found");
      if (!["MATCHED", "PARTIALLY_PAID"].includes(invoice.status)) {
        throw conflict(`Invoice cannot be paid while in ${invoice.status} status`);
      }
      const outstanding = num(invoice.total) - num(invoice.paidAmount);
      if (input.amount <= 0) throw badRequest("Payment amount must be greater than zero");
      if (input.amount > outstanding + 0.005) {
        throw conflict("Payment exceeds the outstanding invoice balance", {
          outstanding: Number(outstanding.toFixed(2)),
        });
      }
      const newPaid = num(invoice.paidAmount) + input.amount;
      const fullyPaid = newPaid + 0.005 >= num(invoice.total);
      const number = await nextNumber(tx, input.organizationId, "PAYMENT", "PAY", paymentDate);
      const payment = await tx.payment.create({
        data: {
          organizationId: input.organizationId,
          branchId: invoice.branchId,
          number,
          direction,
          method: input.method ?? "BANK_TRANSFER",
          amount: money(input.amount),
          paymentDate,
          reference: input.reference ?? null,
          notes: input.notes ?? null,
          vendorInvoiceId: invoice.id,
          createdById: input.actorId,
        },
      });
      await tx.vendorInvoice.update({
        where: { id: invoice.id },
        data: {
          paidAmount: money(newPaid),
          status: fullyPaid ? "PAID" : "PARTIALLY_PAID",
        },
      });
      await postJournal(tx, {
        organizationId: input.organizationId,
        branchId: invoice.branchId,
        date: paymentDate,
        memo: `${input.source ?? "Payment"} ${payment.number} to ${invoice.vendor.name}`,
        sourceType: "PAYMENT",
        sourceId: payment.id,
        createdById: input.actorId,
        lines: [
          { accountCode: "2000", debit: input.amount, description: "Accounts payable" },
          { accountCode: "1010", credit: input.amount, description: "Bank payment" },
        ],
      });
      await audit(tx, {
        organizationId: input.organizationId,
        actorId: input.actorId,
        action: input.source === "WEBHOOK" ? "PAYMENT_RECEIVED_WEBHOOK" : "PAYMENT_MADE",
        entityType: "Payment",
        entityId: payment.id,
        after: { number: payment.number, invoiceId: invoice.id, amount: input.amount },
        request: input.request,
      });
      return payment;
    }

    const invoice = await tx.salesInvoice.findFirst({
      where: { id: input.invoiceId, organizationId: input.organizationId },
    });
    if (!invoice) throw notFound("Sales invoice not found");
    if (!["ISSUED", "PARTIALLY_PAID"].includes(invoice.status)) {
      throw conflict(`Invoice cannot be paid while in ${invoice.status} status`);
    }
    const outstanding = num(invoice.total) - num(invoice.paidAmount);
    if (input.amount <= 0) throw badRequest("Payment amount must be greater than zero");
    if (input.amount > outstanding + 0.005) {
      throw conflict("Payment exceeds the outstanding invoice balance", {
        outstanding: Number(outstanding.toFixed(2)),
      });
    }
    const newPaid = num(invoice.paidAmount) + input.amount;
    const fullyPaid = newPaid + 0.005 >= num(invoice.total);
    const number = await nextNumber(tx, input.organizationId, "PAYMENT", "PAY", paymentDate);
    const payment = await tx.payment.create({
      data: {
        organizationId: input.organizationId,
        branchId: invoice.branchId,
        number,
        direction,
        method: input.method ?? "BANK_TRANSFER",
        amount: money(input.amount),
        paymentDate,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        salesInvoiceId: invoice.id,
        createdById: input.actorId,
      },
    });
    await tx.salesInvoice.update({
      where: { id: invoice.id },
      data: {
        paidAmount: money(newPaid),
        status: fullyPaid ? "PAID" : "PARTIALLY_PAID",
      },
    });
    await postJournal(tx, {
      organizationId: input.organizationId,
      branchId: invoice.branchId,
      date: paymentDate,
      memo: `${input.source ?? "Payment"} ${payment.number} from ${invoice.customerName}`,
      sourceType: "PAYMENT",
      sourceId: payment.id,
      createdById: input.actorId,
      lines: [
        { accountCode: "1010", debit: input.amount, description: "Bank receipt" },
        { accountCode: "1100", credit: input.amount, description: "Accounts receivable" },
      ],
    });
    await audit(tx, {
      organizationId: input.organizationId,
      actorId: input.actorId,
      action: input.source === "WEBHOOK" ? "PAYMENT_RECEIVED_WEBHOOK" : "PAYMENT_RECEIVED",
      entityType: "Payment",
      entityId: payment.id,
      after: { number: payment.number, invoiceId: invoice.id, amount: input.amount },
      request: input.request,
    });
    return payment;
  });
}

export const paymentMethodSchema = Prisma.validator<Prisma.PaymentDefaultArgs>()({
  select: { method: true },
});
