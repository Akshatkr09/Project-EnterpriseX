"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { Badge, Button, Card, DataTable, Field, Input, LoadingBlock, Notice, PageHeader, TextArea } from "@/components/ui";
import { ApiError, apiRequest } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, isoDate, money, quantity } from "@/lib/format";
import type { PurchaseOrder, VendorInvoice } from "@/lib/types";

export default function PurchaseOrderDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { has } = useAuth();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [receiveQuantities, setReceiveQuantities] = useState<Record<string, string>>({});
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [vendorRef, setVendorRef] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(isoDate());
  const [dueDate, setDueDate] = useState(isoDate(30));
  const [note, setNote] = useState("");

  const { data: po, isLoading, error } = useQuery({
    queryKey: ["purchase-order", id],
    queryFn: () => apiRequest<PurchaseOrder>(`/purchase-orders/${id}`),
    enabled: Boolean(id),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["purchase-order", id] });
    queryClient.invalidateQueries({ queryKey: ["purchase-orders"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    queryClient.invalidateQueries({ queryKey: ["approvals"] });
    queryClient.invalidateQueries({ queryKey: ["inventory"] });
    queryClient.invalidateQueries({ queryKey: ["reports"] });
  };

  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      apiRequest(`/purchase-orders/${id}/${path}`, { method: "POST", body: body ?? {} }),
    onSuccess: (_, variables) => {
      setNotice({ tone: "success", text: `Purchase order ${variables.path} completed.` });
      invalidate();
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Action failed" }),
  });

  const receive = useMutation({
    mutationFn: (lines: Array<{ poLineId: string; quantity: number }>) =>
      apiRequest("/goods-receipts", { method: "POST", body: { poId: id, lines } }),
    onSuccess: () => {
      setNotice({ tone: "success", text: "Goods receipt posted and inventory updated." });
      setReceiveOpen(false);
      setReceiveQuantities({});
      invalidate();
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Unable to post receipt" }),
  });

  const createInvoice = useMutation({
    mutationFn: () =>
      apiRequest<VendorInvoice>("/vendor-invoices", {
        method: "POST",
        body: {
          poId: id,
          vendorRef: vendorRef || `INV-${po?.number ?? "PO"}`,
          invoiceDate,
          dueDate,
        },
      }),
    onSuccess: (invoice) => {
      setNotice({ tone: "success", text: `Vendor invoice ${invoice.number} matched and posted.` });
      setInvoiceOpen(false);
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["vendor-invoices"] });
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Unable to create invoice" }),
  });

  const pay = useMutation({
    mutationFn: (invoice: VendorInvoice) =>
      apiRequest("/payments", {
        method: "POST",
        body: {
          invoiceType: "PURCHASE",
          invoiceId: invoice.id,
          amount: Number(invoice.total) - Number(invoice.paidAmount),
          method: "BANK_TRANSFER",
          reference: `PAY-${invoice.number}`,
        },
      }),
    onSuccess: () => {
      setNotice({ tone: "success", text: "Payment posted to the ledger." });
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["payments"] });
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Payment failed" }),
  });

  const receivedMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const receipt of po?.goodsReceipts ?? []) {
      if (receipt.status !== "POSTED") continue;
      for (const line of receipt.lines ?? []) {
        map.set(line.poLineId, (map.get(line.poLineId) ?? 0) + Number(line.quantity));
      }
    }
    return map;
  }, [po]);

  if (isLoading) return <LoadingBlock label="Loading purchase order…" />;
  if (error || !po) {
    return (
      <>
        <PageHeader title="Purchase order" />
        <Notice>Purchase order not found or you do not have access to its branch.</Notice>
        <div className="mt-4">
          <Link href="/purchase-orders" className="text-sm text-brand-700 hover:underline">
            Back to purchase orders
          </Link>
        </div>
      </>
    );
  }

  const canSubmit = po.status === "DRAFT" && has("po:submit");
  const canDecide = po.status === "PENDING_APPROVAL" && has("po:approve");
  const canReceive = ["APPROVED", "PARTIALLY_RECEIVED"].includes(po.status) && has("gr:write");
  const canInvoice = ["RECEIVED", "PARTIALLY_RECEIVED"].includes(po.status) && has("invoice:write") && (po.invoices?.length ?? 0) === 0;
  const canCancel = po.status === "DRAFT" && has("po:write");
  const hasReceivable = (po.lines ?? []).some(
    (line) => Number(line.quantity) - (receivedMap.get(line.id) ?? 0) > 0.0005,
  );

  return (
    <>
      <div className="mb-4">
        <Link href="/purchase-orders" className="text-xs font-medium text-slate-500 hover:text-brand-700">
          ← Purchase orders
        </Link>
      </div>
      <PageHeader
        title={po.number}
        description={`${po.vendor?.name ?? "Vendor"} · ${po.warehouse?.name ?? "Warehouse"} · ordered ${date(po.orderDate)}`}
        actions={<Badge value={po.status} />}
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
              rows={po.lines ?? []}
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
                {
                  header: "Ordered",
                  cell: (row) => <span className="tabular-nums">{quantity(row.quantity)}</span>,
                  className: "text-right",
                },
                {
                  header: "Received",
                  cell: (row) => {
                    const received = receivedMap.get(row.id) ?? 0;
                    return (
                      <span className="tabular-nums text-slate-600">
                        {quantity(received)} / {quantity(row.quantity)}
                      </span>
                    );
                  },
                  className: "text-right",
                },
                {
                  header: "Unit price",
                  cell: (row) => <span className="tabular-nums">{money(row.unitPrice)}</span>,
                  className: "text-right",
                },
                { header: "Tax", cell: (row) => `${Number(row.taxRate)}%`, className: "text-right" },
                {
                  header: "Line total",
                  cell: (row) => <span className="font-medium tabular-nums">{money(row.lineTotal)}</span>,
                  className: "text-right",
                },
              ]}
            />
            <div className="flex flex-col items-end gap-1 border-t border-slate-100 px-5 py-4 text-sm">
              <p className="text-slate-500">
                Net <span className="ml-2 font-medium text-slate-800">{money(po.subtotal)}</span>
              </p>
              <p className="text-slate-500">
                Tax <span className="ml-2 font-medium text-slate-800">{money(po.taxTotal)}</span>
              </p>
              <p className="text-base text-slate-600">
                Total <span className="ml-2 font-semibold text-slate-900">{money(po.total)}</span>
              </p>
            </div>
          </Card>

          <Card title="Goods receipts" padded={false}>
            <DataTable
              rows={po.goodsReceipts ?? []}
              keyOf={(row) => row.id}
              empty={<div className="p-5 text-sm text-slate-500">No goods received yet.</div>}
              columns={[
                { header: "Receipt", cell: (row) => <span className="font-medium">{row.number}</span> },
                { header: "Received", cell: (row) => date(row.receivedAt) },
                { header: "Status", cell: (row) => <Badge value={row.status} /> },
                { header: "Notes", cell: (row) => <span className="text-xs text-slate-500">{row.notes ?? "—"}</span> },
              ]}
            />
          </Card>

          <Card title="Vendor invoices" padded={false}>
            <DataTable
              rows={po.invoices ?? []}
              keyOf={(row) => row.id}
              empty={<div className="p-5 text-sm text-slate-500">No vendor invoice recorded.</div>}
              columns={[
                {
                  header: "Invoice",
                  cell: (row) => (
                    <div>
                      <p className="font-medium">{row.number}</p>
                      <p className="text-[11px] text-slate-400">Vendor ref {row.vendorRef}</p>
                    </div>
                  ),
                },
                { header: "Due", cell: (row) => date(row.dueDate) },
                { header: "Total", cell: (row) => money(row.total), className: "text-right" },
                { header: "Paid", cell: (row) => money(row.paidAmount), className: "text-right" },
                { header: "Status", cell: (row) => <Badge value={row.status} /> },
                {
                  header: "",
                  cell: (row) =>
                    has("payment:write") && ["MATCHED", "PARTIALLY_PAID"].includes(row.status) ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={pay.isPending && pay.variables?.id === row.id}
                        onClick={() => pay.mutate(row)}
                      >
                        Pay balance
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
                ["Vendor", po.vendor?.name],
                ["Warehouse", po.warehouse?.name],
                ["Created by", po.createdBy?.name],
                ["Approved by", po.approvedBy?.name ?? "—"],
                ["Expected", date(po.expectedDate)],
                ["Receipts", String(po.goodsReceipts?.length ?? 0)],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3">
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="text-right font-medium text-slate-800">{value ?? "—"}</dd>
                </div>
              ))}
            </dl>
            {po.notes ? (
              <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">{po.notes}</div>
            ) : null}
          </Card>

          <Card title="Actions">
            <div className="space-y-3">
              {canSubmit ? (
                <Button className="w-full" loading={action.isPending} onClick={() => action.mutate({ path: "submit" })}>
                  Submit for approval
                </Button>
              ) : null}
              {canDecide ? (
                <>
                  <Field label="Decision note">
                    <Input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Optional note" />
                  </Field>
                  <Button
                    className="w-full"
                    loading={action.isPending}
                    onClick={() => action.mutate({ path: "approve", body: { note: note || undefined } })}
                  >
                    Approve order
                  </Button>
                  <Button
                    variant="danger"
                    className="w-full"
                    loading={action.isPending}
                    onClick={() => action.mutate({ path: "reject", body: { note: note || undefined } })}
                  >
                    Reject order
                  </Button>
                </>
              ) : null}
              {canReceive && hasReceivable ? (
                <Button
                  variant="secondary"
                  className="w-full"
                  onClick={() => {
                    setReceiveOpen((value) => !value);
                    setReceiveQuantities(
                      Object.fromEntries(
                        (po.lines ?? []).map((line) => [
                          line.id,
                          String(Math.max(0, Number(line.quantity) - (receivedMap.get(line.id) ?? 0))),
                        ]),
                      ),
                    );
                  }}
                >
                  {receiveOpen ? "Close receiving" : "Receive goods"}
                </Button>
              ) : null}
              {canInvoice ? (
                <Button
                  variant="secondary"
                  className="w-full"
                  onClick={() => {
                    setInvoiceOpen((value) => !value);
                    setVendorRef(`INV-${po.number}`);
                  }}
                >
                  {invoiceOpen ? "Close invoice form" : "Match vendor invoice"}
                </Button>
              ) : null}
              {canCancel ? (
                <Button
                  variant="ghost"
                  className="w-full"
                  loading={action.isPending}
                  onClick={() => action.mutate({ path: "cancel" })}
                >
                  Cancel order
                </Button>
              ) : null}
              {!canSubmit && !canDecide && !canReceive && !canInvoice && !canCancel ? (
                <p className="text-xs text-slate-500">
                  No actions are available for this status with your role.
                </p>
              ) : null}
            </div>
          </Card>

          {receiveOpen ? (
            <Card title="Post goods receipt" description="Quantities default to the open balance.">
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const lines = (po.lines ?? [])
                    .map((line) => ({
                      poLineId: line.id,
                      quantity: Number(receiveQuantities[line.id] ?? 0),
                    }))
                    .filter((line) => line.quantity > 0);
                  if (!lines.length) {
                    setNotice({ tone: "error", text: "Enter at least one quantity to receive." });
                    return;
                  }
                  receive.mutate(lines);
                }}
              >
                {(po.lines ?? []).map((line) => {
                  const remaining = Number(line.quantity) - (receivedMap.get(line.id) ?? 0);
                  return (
                    <div key={line.id} className="grid grid-cols-[1fr_6rem] items-end gap-3">
                      <div>
                        <p className="text-xs font-medium text-slate-700">{line.item?.name ?? line.itemId}</p>
                        <p className="text-[11px] text-slate-400">Open balance {quantity(remaining)}</p>
                      </div>
                      <Field label="Receive">
                        <Input
                          type="number"
                          min="0"
                          max={remaining}
                          step="0.001"
                          value={receiveQuantities[line.id] ?? ""}
                          onChange={(event) =>
                            setReceiveQuantities((current) => ({ ...current, [line.id]: event.target.value }))
                          }
                        />
                      </Field>
                    </div>
                  );
                })}
                {receive.error ? (
                  <Notice>{receive.error instanceof ApiError ? receive.error.message : "Receipt failed"}</Notice>
                ) : null}
                <Button type="submit" className="w-full" loading={receive.isPending}>
                  Post receipt
                </Button>
              </form>
            </Card>
          ) : null}

          {invoiceOpen ? (
            <Card title="Match vendor invoice" description="Three-way match against ordered and received quantities.">
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  createInvoice.mutate();
                }}
              >
                <Field label="Vendor reference">
                  <Input value={vendorRef} onChange={(event) => setVendorRef(event.target.value)} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Invoice date">
                    <Input type="date" value={invoiceDate} onChange={(event) => setInvoiceDate(event.target.value)} />
                  </Field>
                  <Field label="Due date">
                    <Input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
                  </Field>
                </div>
                <Field label="Notes">
                  <TextArea rows={2} placeholder="Optional" />
                </Field>
                {createInvoice.error ? (
                  <Notice>
                    {createInvoice.error instanceof ApiError ? createInvoice.error.message : "Invoice failed"}
                  </Notice>
                ) : null}
                <Button type="submit" className="w-full" loading={createInvoice.isPending}>
                  Post matched invoice
                </Button>
              </form>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
