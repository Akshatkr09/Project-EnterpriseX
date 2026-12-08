import { Router } from "express";
import { prisma } from "../../core/db.js";
import { asyncHandler } from "../../core/errors.js";
import { authUser } from "../../core/authz.js";
import { requirePermission } from "../../middleware/rbac.js";

export const incidentsRouter = Router();

interface Finding {
  key: string;
  label: string;
  status: "OK" | "WARN";
  count: number;
  description: string;
  samples: unknown[];
}

function finding(
  key: string,
  label: string,
  description: string,
  samples: unknown[],
  count = samples.length,
): Finding {
  return {
    key,
    label,
    status: count > 0 ? "WARN" : "OK",
    count,
    description,
    samples: samples.slice(0, 10),
  };
}

/**
 * Read-only consistency sweep used for the incident-simulation assessment.
 * It detects the failures that matter most in an ERP: ledger imbalance,
 * duplicate/incorrect invoices, negative or mis-valued stock, partially
 * completed workflows and over-receipts. Recovery steps are in
 * docs/INCIDENTS.md.
 */
incidentsRouter.get(
  "/diagnostics",
  requirePermission("audit:read"),
  asyncHandler(async (req, res) => {
    const auth = authUser(req);
    const organizationId = auth.organizationId;

    const [
      unbalanced,
      duplicateInvoices,
      badInvoiceTotals,
      postingMismatch,
      negativeStock,
      valuation,
      receivedNoInvoice,
      confirmedNoInvoice,
      overReceipt,
      failedJobs,
      staleApprovals,
    ] = await Promise.all([
      prisma.$queryRaw<
        Array<{ id: string; number: string; debit: string; credit: string; memo: string }>
      >`
        SELECT je.id, je.number, je.memo,
               SUM(jl.debit)::text  AS debit,
               SUM(jl.credit)::text AS credit
        FROM "JournalEntry" je
        JOIN "JournalLine" jl ON jl."entryId" = je.id
        WHERE je."organizationId" = ${organizationId}
        GROUP BY je.id, je.number, je.memo
        HAVING SUM(jl.debit) <> SUM(jl.credit)
        ORDER BY je.number
        LIMIT 100
      `,
      prisma.$queryRaw<
        Array<{ vendorId: string; vendorRef: string; postings: bigint; total: string }>
      >`
        SELECT vi."vendorId", vi."vendorRef", COUNT(*) AS postings,
               SUM(vi.total)::text AS total
        FROM "VendorInvoice" vi
        WHERE vi."organizationId" = ${organizationId}
        GROUP BY vi."vendorId", vi."vendorRef"
        HAVING COUNT(*) > 1
        LIMIT 100
      `,
      prisma.$queryRaw<
        Array<{ id: string; number: string; subtotal: string; taxTotal: string; total: string }>
      >`
        SELECT id, number, subtotal::text, "taxTotal"::text, total::text
        FROM "VendorInvoice"
        WHERE "organizationId" = ${organizationId}
          AND total <> subtotal + "taxTotal"
        LIMIT 100
      `,
      prisma.$queryRaw<
        Array<{ id: string; number: string; lineTotal: string; total: string }>
      >`
        SELECT vi.id, vi.number, SUM(vil."lineTotal")::text AS "lineTotal",
               vi.total::text AS total
        FROM "VendorInvoice" vi
        JOIN "VendorInvoiceLine" vil ON vil."invoiceId" = vi.id
        WHERE vi."organizationId" = ${organizationId}
        GROUP BY vi.id, vi.number, vi.total
        HAVING SUM(vil."lineTotal") <> vi.total
        LIMIT 100
      `,
      prisma.$queryRaw<
        Array<{ itemId: string; warehouseId: string; quantity: string }>
      >`
        SELECT "itemId", "warehouseId", SUM(quantity)::text AS quantity
        FROM "StockMovement"
        WHERE "organizationId" = ${organizationId}
        GROUP BY "itemId", "warehouseId"
        HAVING SUM(quantity) < 0
        LIMIT 100
      `,
      prisma.$queryRaw<Array<{ ledger: string; stock: string }>>`
        SELECT
          (SELECT COALESCE(SUM(jl.debit - jl.credit), 0)
             FROM "JournalLine" jl
             JOIN "JournalEntry" je ON je.id = jl."entryId"
             JOIN "Account" a ON a.id = jl."accountId"
            WHERE je."organizationId" = ${organizationId} AND a.code = '1200')::text AS ledger,
          (SELECT COALESCE(SUM(value), 0)
             FROM "StockMovement"
            WHERE "organizationId" = ${organizationId})::text AS stock
      `,
      prisma.purchaseOrder.findMany({
        where: { organizationId, status: "RECEIVED", invoices: { none: {} } },
        select: { id: true, number: true, total: true, updatedAt: true },
        take: 100,
      }),
      prisma.salesOrder.findMany({
        where: { organizationId, status: "CONFIRMED", invoices: { none: {} } },
        select: { id: true, number: true, total: true, updatedAt: true },
        take: 100,
      }),
      prisma.$queryRaw<
        Array<{ poLineId: string; ordered: string; received: string }>
      >`
        SELECT pol.id AS "poLineId", pol.quantity::text AS ordered,
               COALESCE(SUM(grl.quantity), 0)::text AS received
        FROM "PurchaseOrderLine" pol
        JOIN "PurchaseOrder" po ON po.id = pol."poId"
        LEFT JOIN "GoodsReceiptLine" grl ON grl."poLineId" = pol.id
        WHERE po."organizationId" = ${organizationId}
        GROUP BY pol.id, pol.quantity
        HAVING COALESCE(SUM(grl.quantity), 0) > pol.quantity
        LIMIT 100
      `,
      prisma.job.count({ where: { organizationId, status: "FAILED" } }),
      prisma.approval.count({
        where: {
          organizationId,
          status: "PENDING",
          createdAt: { lt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) },
        },
      }),
    ]);

    const ledgerBalance = Number(valuation[0]?.ledger ?? 0);
    const stockValue = Number(valuation[0]?.stock ?? 0);
    const valuationDelta = Number((ledgerBalance - stockValue).toFixed(2));

    const checks: Finding[] = [
      finding(
        "unbalanced_journals",
        "Unbalanced journal entries",
        "Every posted entry must have total debits equal to total credits.",
        unbalanced,
      ),
      finding(
        "duplicate_invoices",
        "Duplicate vendor invoice postings",
        "The same vendor reference must never be posted twice; the database enforces a unique key, so a hit means imported/legacy data.",
        duplicateInvoices.map((row) => ({ ...row, postings: Number(row.postings) })),
      ),
      finding(
        "invoice_totals",
        "Invoice total mismatches",
        "Vendor invoice total must equal subtotal + tax, and the sum of its gross line totals must equal the invoice total.",
        [...badInvoiceTotals, ...postingMismatch],
      ),
      finding(
        "negative_stock",
        "Negative stock balances",
        "Issues must never take an item below zero in a warehouse.",
        negativeStock,
      ),
      {
        ...finding(
          "stock_valuation",
          "Stock valuation vs ledger",
          "The Inventory account (1200) must equal the signed value of the stock ledger.",
          Math.abs(valuationDelta) > 0.01
            ? [{ ledgerBalance, stockValue, delta: valuationDelta }]
            : [],
          Math.abs(valuationDelta) > 0.01 ? 1 : 0,
        ),
      },
      finding(
        "over_receipts",
        "Receipts exceeding ordered quantity",
        "Received quantity per line must not exceed the purchase order line quantity.",
        overReceipt,
      ),
      finding(
        "received_not_invoiced",
        "Received orders without an invoice",
        "Fully received purchase orders should be matched to a vendor invoice so GRNI clears.",
        receivedNoInvoice,
      ),
      finding(
        "confirmed_not_invoiced",
        "Confirmed sales orders without an invoice",
        "Confirmed orders have consumed stock and COGS; an invoice should follow promptly.",
        confirmedNoInvoice,
      ),
      finding(
        "failed_jobs",
        "Failed background jobs",
        "Integration jobs that exhausted retries need an operator decision.",
        failedJobs > 0 ? [{ failedJobs }] : [],
        failedJobs,
      ),
      finding(
        "stale_approvals",
        "Approvals pending over 3 days",
        "Long-pending approvals block the procure-to-pay workflow.",
        staleApprovals > 0 ? [{ pendingOver3Days: staleApprovals }] : [],
        staleApprovals,
      ),
    ];

    const incidents = checks.reduce((sum, check) => sum + check.count, 0);
    res.json({
      generatedAt: new Date().toISOString(),
      organizationId,
      status: incidents === 0 ? "HEALTHY" : "ATTENTION_REQUIRED",
      summary: {
        checks: checks.length,
        warnings: checks.filter((check) => check.status === "WARN").length,
        incidents,
      },
      checks,
    });
  }),
);
