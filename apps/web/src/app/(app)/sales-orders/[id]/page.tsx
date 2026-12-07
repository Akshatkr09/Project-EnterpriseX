"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, DataTable, Field, Input, LoadingBlock, Notice, PageHeader } from "@/components/ui";
import { ApiError, apiRequest } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, isoDate, money, quantity } from "@/lib/format";
import type { SalesInvoice, SalesOrder } from "@/lib/types";

export default function SalesOrderDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { has } = useAuth();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [invoiceDate, setInvoiceDate] = useState(isoDate());
  const [dueDate, setDueDate] = useState(isoDate(30));

  const { data: so, isLoading, error } = useQuery({
    queryKey: ["sales-order", id],
    queryFn: () => apiRequest<SalesOrder>(`/sales-orders/${id}`),
    enabled: Boolean(id),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["sales-order", id] });
    queryClient.invalidateQueries({ queryKey: ["sales-orders"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    queryClient.invalidateQueries({ queryKey: ["inventory"] });
    queryClient.invalidateQueries({ queryKey: ["reports"] });
  };

  const action = useMutation({
    mutationFn: (path: string) => apiRequest(`/sales-orders/${id}/${path}`, { method: "POST", body: {} }),
    onSuccess: (_, path) => {
      setNotice({ tone: "success", text: path === "confirm" ? "Sales order confirmed and stock reserved." : "Sales order cancelled." });
      invalidate();
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Action failed" }),
  });

  const invoice = useMutation({
    mutationFn: () =>
      apiRequest<SalesInvoice>(`/sales-orders/${id}/invoice`, {
        method: "POST",
        body: { invoiceDate, dueDate },
      }),
    onSuccess: (created) => {
      setNotice({ tone: "success", text: `Sales invoice ${created.number} issued and posted.` });
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["sales-invoices"] });
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Invoice failed" }),
  });

  const pay = useMutation({
    mutationFn: (target: SalesInvoice) =>
      apiRequest("/payments", {
        method: "POST",
        body: {
          invoiceType: "SALES",
          invoiceId: target.id,
          amount: Number(target.total) - Number(target.paidAmount),
          method: "BANK_TRANSFER",
          reference: `RCPT-${target.number}`,
        },
      }),
    onSuccess: () => {
      setNotice({ tone: "success", text: "Customer payment recorded." });
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["payments"] });
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Payment failed" }),
  });

  if (isLoading) return <LoadingBlock label="Loading sales order…" />;
  if (error || !so) {
    return (
      <>
        <PageHeader title="Sales order" />
        <Notice>Sales order not found or you do not have access to its branch.</Notice>
        <div className="mt-4">
          <Link href="/sales-orders" className="text-sm text-brand-700 hover:underline">
            Back to sales orders
          </Link>
        </div>
      </>
    );
  }

  const canConfirm = so.status === "DRAFT" && has("so:write");
  const canInvoice = so.status === "CONFIRMED" && has("so:invoice");
  const canCancel = so.status === "DRAFT" && has("so:write");

  return (
    <>
      <div className="mb-4">
        <Link href="/sales-orders" className="text-xs font-medium text-slate-500 hover:text-brand-700">
          ← Sales orders
        </Link>
      </div>
      <PageHeader
        title={so.number}
        description={`${so.customerName} · ${so.warehouse?.name ?? "Warehouse"} · ordered ${date(so.orderDate)}`}
        actions={<Badge value={so.status} />}
      />

      {notice ? (
        <div className="mb-4">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Order lines" padded={false}>
            <DataTable
              rows={so.lines ?? []}
              keyOf={(row) => row.id}
              columns={[
                {
                  header: "Item",
                  cell: (row) => (
                    <div>
                      <p className="font-medium text-slate-800">{row.item?.name ?? row.itemId}</p>
                      <p className="font-mono text-[11px] text-slate-400">{row.item?.sku ?? ""}</p>
                    </div>
                  ),
                },
                { header: "Qty", cell: (row) => quantity(row.quantity), className: "text-right" },
                { header: "Unit price", cell: (row) => money(row.unitPrice), className: "text-right" },
                { header: "Tax", cell: (row) => `${Number(row.taxRate)}%`, className: "text-right" },
                { header: "Line total", cell: (row) => money(row.lineTotal), className: "text-right" },
              ]}
            />
            <div className="flex flex-col items-end gap-1 border-t border-slate-100 px-5 py-4 text-sm">
              <p className="text-slate-500">Net <span className="ml-2 font-medium text-slate-800">{money(so.subtotal)}</span></p>
              <p className="text-slate-500">Tax <span className="ml-2 font-medium text-slate-800">{money(so.taxTotal)}</span></p>
              <p className="text-base text-slate-600">Total <span className="ml-2 font-semibold text-slate-900">{money(so.total)}</span></p>
            </div>
          </Card>

          <Card title="Sales invoices" padded={false}>
            <DataTable
              rows={so.invoices ?? []}
              keyOf={(row) => row.id}
              empty={<div className="p-5 text-sm text-slate-500">No invoice issued yet.</div>}
              columns={[
                { header: "Invoice", cell: (row) => <span className="font-medium">{row.number}</span> },
                { header: "Issued", cell: (row) => date(row.invoiceDate) },
                { header: "Due", cell: (row) => date(row.dueDate) },
                { header: "Total", cell: (row) => money(row.total), className: "text-right" },
                { header: "Paid", cell: (row) => money(row.paidAmount), className: "text-right" },
                { header: "Status", cell: (row) => <Badge value={row.status} /> },
                {
                  header: "",
                  cell: (row) =>
                    has("payment:write") && ["ISSUED", "PARTIALLY_PAID"].includes(row.status) ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={pay.isPending && pay.variables?.id === row.id}
                        onClick={() => pay.mutate(row)}
                      >
                        Record payment
                      </Button>
                    ) : null,
                  className: "text-right",
                },
              ]}
            />
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Summary">
            <dl className="space-y-3 text-sm">
              {[
                ["Customer", so.customerName],
                ["Email", so.customerEmail ?? "—"],
                ["Warehouse", so.warehouse?.name],
                ["Status", so.status.replaceAll("_", " ")],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3">
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="text-right font-medium text-slate-800">{value}</dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card title="Actions">
            <div className="space-y-3">
              {canConfirm ? (
                <Button className="w-full" loading={action.isPending} onClick={() => action.mutate("confirm")}>
                  Confirm order
                </Button>
              ) : null}
              {canInvoice ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Invoice date">
                      <Input type="date" value={invoiceDate} onChange={(event) => setInvoiceDate(event.target.value)} />
                    </Field>
                    <Field label="Due date">
                      <Input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
                    </Field>
                  </div>
                  <Button className="w-full" loading={invoice.isPending} onClick={() => invoice.mutate()}>
                    Issue invoice
                  </Button>
                </>
              ) : null}
              {canCancel ? (
                <Button variant="ghost" className="w-full" loading={action.isPending} onClick={() => action.mutate("cancel")}>
                  Cancel order
                </Button>
              ) : null}
              {!canConfirm && !canInvoice && !canCancel ? (
                <p className="text-xs text-slate-500">No actions available for this status with your role.</p>
              ) : null}
            </div>
          </Card>

          <Card title="Inventory impact">
            <p className="text-xs leading-5 text-slate-500">
              Issuing an invoice relieves stock at the moving-average cost and posts revenue, tax payable,
              receivables and cost of goods sold to the general ledger.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
