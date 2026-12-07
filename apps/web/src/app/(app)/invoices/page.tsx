"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, DataTable, EmptyState, LoadingBlock, Notice, PageHeader } from "@/components/ui";
import { ApiError, apiRequest, getBaseUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, money } from "@/lib/format";
import type { Paginated, SalesInvoice, VendorInvoice } from "@/lib/types";

type Tab = "payable" | "receivable";

export default function InvoicesPage() {
  const { has } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("payable");
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const vendorInvoices = useQuery({
    queryKey: ["vendor-invoices"],
    queryFn: () => apiRequest<Paginated<VendorInvoice>>("/vendor-invoices?pageSize=100"),
  });
  const salesInvoices = useQuery({
    queryKey: ["sales-invoices"],
    queryFn: () => apiRequest<Paginated<SalesInvoice>>("/sales-invoices?pageSize=100"),
  });

  const pay = useMutation({
    mutationFn: (input: { invoiceType: "PURCHASE" | "SALES"; invoiceId: string; amount: number; reference: string }) =>
      apiRequest("/payments", {
        method: "POST",
        body: { ...input, method: "BANK_TRANSFER" },
      }),
    onSuccess: () => {
      setNotice({ tone: "success", text: "Payment posted and invoice balance updated." });
      queryClient.invalidateQueries({ queryKey: ["vendor-invoices"] });
      queryClient.invalidateQueries({ queryKey: ["sales-invoices"] });
      queryClient.invalidateQueries({ queryKey: ["payments"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Payment failed" }),
  });

  return (
    <>
      <PageHeader
        title="Invoices"
        description="Matched vendor invoices and issued sales invoices with their payment status."
        actions={
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5">
            {(["payable", "receivable"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setTab(value)}
                className={
                  tab === value
                    ? "rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white"
                    : "rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                }
              >
                {value === "payable" ? "Vendor invoices" : "Sales invoices"}
              </button>
            ))}
          </div>
        }
      />

      {notice ? (
        <div className="mb-4">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}

      {tab === "payable" ? (
        <Card
          title="Vendor invoices"
          description={vendorInvoices.data ? `${vendorInvoices.data.meta.total} invoices` : undefined}
          padded={false}
        >
          {vendorInvoices.isLoading ? (
            <div className="p-5">
              <LoadingBlock label="Loading vendor invoices…" />
            </div>
          ) : vendorInvoices.error ? (
            <div className="p-5">
              <Notice>Unable to load vendor invoices.</Notice>
            </div>
          ) : (
            <DataTable
              rows={vendorInvoices.data?.data ?? []}
              keyOf={(row) => row.id}
              empty={<div className="p-5"><EmptyState title="No vendor invoices" description="Match an invoice from a fully received purchase order." /></div>}
              columns={[
                {
                  header: "Invoice",
                  cell: (row) => (
                    <div>
                      <p className="font-medium text-slate-800">{row.number}</p>
                      <p className="text-[11px] text-slate-400">Ref {row.vendorRef}</p>
                    </div>
                  ),
                },
                { header: "Vendor", cell: (row) => row.vendor?.name ?? "—" },
                {
                  header: "PO",
                  cell: (row) =>
                    row.po ? (
                      <Link href={`/purchase-orders/${row.po.id}`} className="text-xs text-brand-700 hover:underline">
                        {row.po.number}
                      </Link>
                    ) : (
                      "—"
                    ),
                },
                { header: "Due", cell: (row) => <span className="text-xs text-slate-500">{date(row.dueDate)}</span> },
                { header: "Total", cell: (row) => money(row.total), className: "text-right" },
                { header: "Balance", cell: (row) => money(Number(row.total) - Number(row.paidAmount)), className: "text-right" },
                { header: "Status", cell: (row) => <Badge value={row.status} /> },
                {
                  header: "",
                  cell: (row) => {
                    const balance = Number(row.total) - Number(row.paidAmount);
                    return has("payment:write") && balance > 0 ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={pay.isPending && pay.variables?.invoiceId === row.id}
                        onClick={() =>
                          pay.mutate({
                            invoiceType: "PURCHASE",
                            invoiceId: row.id,
                            amount: balance,
                            reference: `PAY-${row.number}`,
                          })
                        }
                      >
                        Pay {money(balance)}
                      </Button>
                    ) : null;
                  },
                  className: "text-right",
                },
              ]}
            />
          )}
        </Card>
      ) : (
        <Card
          title="Sales invoices"
          description={salesInvoices.data ? `${salesInvoices.data.meta.total} invoices` : undefined}
          padded={false}
        >
          {salesInvoices.isLoading ? (
            <div className="p-5">
              <LoadingBlock label="Loading sales invoices…" />
            </div>
          ) : salesInvoices.error ? (
            <div className="p-5">
              <Notice>Unable to load sales invoices.</Notice>
            </div>
          ) : (
            <DataTable
              rows={salesInvoices.data?.data ?? []}
              keyOf={(row) => row.id}
              empty={<div className="p-5"><EmptyState title="No sales invoices" description="Issue an invoice from a confirmed sales order." /></div>}
              columns={[
                {
                  header: "Invoice",
                  cell: (row) => (
                    <div>
                      <p className="font-medium text-slate-800">{row.number}</p>
                      <p className="text-[11px] text-slate-400">{row.customerName}</p>
                    </div>
                  ),
                },
                {
                  header: "Sales order",
                  cell: (row) =>
                    row.so ? (
                      <Link href={`/sales-orders/${row.so.id}`} className="text-xs text-brand-700 hover:underline">
                        {row.so.number}
                      </Link>
                    ) : (
                      "—"
                    ),
                },
                { header: "Issued", cell: (row) => <span className="text-xs text-slate-500">{date(row.invoiceDate)}</span> },
                { header: "Due", cell: (row) => <span className="text-xs text-slate-500">{date(row.dueDate)}</span> },
                { header: "Total", cell: (row) => money(row.total), className: "text-right" },
                { header: "Balance", cell: (row) => money(Number(row.total) - Number(row.paidAmount)), className: "text-right" },
                { header: "Status", cell: (row) => <Badge value={row.status} /> },
                {
                  header: "",
                  cell: (row) => {
                    const balance = Number(row.total) - Number(row.paidAmount);
                    return has("payment:write") && balance > 0 ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={pay.isPending && pay.variables?.invoiceId === row.id}
                        onClick={() =>
                          pay.mutate({
                            invoiceType: "SALES",
                            invoiceId: row.id,
                            amount: balance,
                            reference: `RCPT-${row.number}`,
                          })
                        }
                      >
                        Record {money(balance)}
                      </Button>
                    ) : null;
                  },
                  className: "text-right",
                },
              ]}
            />
          )}
        </Card>
      )}

      <p className="mt-3 text-xs text-slate-400">
        API base: <span className="font-mono">{getBaseUrl()}</span>
      </p>
    </>
  );
}
