"use client";

import { useQuery } from "@tanstack/react-query";
import { Badge, Card, DataTable, EmptyState, LoadingBlock, Notice, PageHeader } from "@/components/ui";
import { apiRequest } from "@/lib/api";
import { date, money, titleCase } from "@/lib/format";
import type { Paginated, Payment } from "@/lib/types";

export default function PaymentsPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["payments"],
    queryFn: () => apiRequest<Paginated<Payment>>("/payments?pageSize=100"),
  });

  const payments = data?.data ?? [];
  const inflow = payments.filter((row) => row.direction === "INBOUND").reduce((sum, row) => sum + Number(row.amount), 0);
  const outflow = payments.filter((row) => row.direction === "OUTBOUND").reduce((sum, row) => sum + Number(row.amount), 0);

  return (
    <>
      <PageHeader
        title="Payments"
        description="Cash application against vendor and sales invoices. Each payment posts to the ledger."
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Customer receipts</p>
          <p className="mt-2 text-2xl font-semibold text-emerald-600">{money(inflow)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Vendor payments</p>
          <p className="mt-2 text-2xl font-semibold text-rose-600">{money(outflow)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Net cash movement</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900">{money(inflow - outflow)}</p>
        </div>
      </div>

      <Card title="Payment register" description={data ? `${data.meta.total} payments` : undefined} padded={false}>
        {isLoading ? (
          <div className="p-5">
            <LoadingBlock label="Loading payments…" />
          </div>
        ) : error ? (
          <div className="p-5">
            <Notice>Unable to load payments.</Notice>
          </div>
        ) : (
          <DataTable
            rows={payments}
            keyOf={(row) => row.id}
            empty={<div className="p-5"><EmptyState title="No payments yet" description="Pay a vendor invoice or record a customer receipt." /></div>}
            columns={[
              {
                header: "Payment",
                cell: (row) => (
                  <div>
                    <p className="font-medium text-slate-800">{row.number}</p>
                    <p className="text-[11px] text-slate-400">{date(row.paymentDate)}</p>
                  </div>
                ),
              },
              {
                header: "Invoice",
                cell: (row) => (
                  <div className="text-xs">
                    <p className="text-slate-700">
                      {row.vendorInvoice?.number ?? row.salesInvoice?.number ?? "—"}
                    </p>
                    <p className="text-slate-400">
                      {row.vendorInvoice?.vendor?.name ?? row.salesInvoice?.customerName ?? ""}
                    </p>
                  </div>
                ),
              },
              { header: "Direction", cell: (row) => <Badge value={row.direction === "OUTBOUND" ? "PAID" : "RECEIVED"} /> },
              { header: "Method", cell: (row) => <span className="text-xs text-slate-500">{titleCase(row.method)}</span> },
              { header: "Reference", cell: (row) => <span className="font-mono text-[11px] text-slate-500">{row.reference ?? "—"}</span> },
              { header: "Amount", cell: (row) => money(row.amount), className: "text-right" },
            ]}
          />
        )}
      </Card>
    </>
  );
}
