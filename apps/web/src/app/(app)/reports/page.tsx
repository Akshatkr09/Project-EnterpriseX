"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Badge, Button, Card, DataTable, EmptyState, Field, Input, LoadingBlock, Notice, PageHeader, StatCard } from "@/components/ui";
import { apiDownload, apiRequest } from "@/lib/api";
import { isoDate, money, quantity } from "@/lib/format";
import type { AgingReport, FinancialReport, InventoryReport, ReportSummary } from "@/lib/types";

export default function ReportsPage() {
  const [from, setFrom] = useState(isoDate(-90));
  const [to, setTo] = useState(isoDate());
  const range = `from=${from}&to=${to}`;

  const summary = useQuery({
    queryKey: ["reports", "summary", from, to],
    queryFn: () => apiRequest<ReportSummary>(`/reports/summary?${range}`),
  });
  const financials = useQuery({
    queryKey: ["reports", "financials", from, to],
    queryFn: () => apiRequest<FinancialReport>(`/reports/financials?${range}`),
  });
  const inventory = useQuery({
    queryKey: ["reports", "inventory"],
    queryFn: () => apiRequest<InventoryReport>("/reports/inventory"),
  });
  const aging = useQuery({
    queryKey: ["reports", "aging"],
    queryFn: () => apiRequest<AgingReport>("/reports/aging"),
  });

  const metrics = summary.data?.metrics;

  return (
    <>
      <PageHeader
        title="Reports"
        description="Deterministic reporting served by the FastAPI service from the operational database."
        actions={
          <Button variant="secondary" onClick={() => apiDownload(`/reports/export/journal.csv?${range}`, "enterprisex-journal.csv")}>
            Export journal CSV
          </Button>
        }
      />

      <Card className="mb-6">
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label="From">
            <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </Field>
          <Field label="To">
            <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </Field>
          <p className="pb-2 text-xs text-slate-400">Ranges up to 366 days. Revenue and expenses come from posted journals.</p>
        </div>
      </Card>

      {summary.isLoading ? (
        <LoadingBlock label="Generating reports…" />
      ) : summary.error ? (
        <Notice>
          Reporting service unavailable. Confirm the FastAPI finance service is running and reachable from the API.
        </Notice>
      ) : metrics ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Revenue" value={money(metrics.revenue)} hint="Posted revenue accounts" tone="positive" />
            <StatCard label="Expenses" value={money(metrics.expenses)} hint="Posted expense accounts" />
            <StatCard
              label="Net profit"
              value={money(metrics.netProfit)}
              tone={metrics.netProfit >= 0 ? "positive" : "danger"}
            />
            <StatCard
              label="Ledger imbalance"
              value={money(metrics.ledgerImbalance)}
              hint={metrics.ledgerImbalance === 0 ? "Books are balanced" : "Investigate immediately"}
              tone={metrics.ledgerImbalance === 0 ? "positive" : "danger"}
            />
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Purchase orders" value={money(metrics.purchases)} hint="Raised in range" />
            <StatCard label="Sales orders" value={money(metrics.sales)} hint="Raised in range" />
            <StatCard label="Inventory value" value={money(metrics.inventoryValue)} hint={`${quantity(metrics.inventoryQuantity)} units`} />
            <StatCard label="Journal entries" value={metrics.journalEntries} hint="Posted in range" />
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <Card
              className="xl:col-span-2"
              title="Trial balance"
              description={financials.data ? `Debits ${money(financials.data.totals.debit)} · Credits ${money(financials.data.totals.credit)}` : undefined}
              actions={financials.data ? <Badge value={financials.data.totals.balanced ? "POSTED" : "FAILED"} /> : null}
              padded={false}
            >
              {financials.isLoading ? (
                <div className="p-5">
                  <LoadingBlock label="Loading trial balance…" />
                </div>
              ) : financials.error ? (
                <div className="p-5">
                  <Notice>Financial report unavailable.</Notice>
                </div>
              ) : (
                <DataTable
                  rows={financials.data?.trialBalance ?? []}
                  keyOf={(row) => row.code}
                  empty={<div className="p-5"><EmptyState title="No posted activity in range" /></div>}
                  columns={[
                    { header: "Code", cell: (row) => <span className="font-mono text-xs text-slate-500">{row.code}</span> },
                    { header: "Account", cell: (row) => row.name },
                    { header: "Type", cell: (row) => <span className="text-[10px] uppercase text-slate-400">{row.type}</span> },
                    { header: "Debit", cell: (row) => money(row.debit), className: "text-right" },
                    { header: "Credit", cell: (row) => money(row.credit), className: "text-right" },
                    { header: "Balance", cell: (row) => <span className="font-medium">{money(row.balance)}</span>, className: "text-right" },
                  ]}
                />
              )}
            </Card>

            <div className="space-y-6">
              <Card title="Profit & loss">
                <dl className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Revenue</dt>
                    <dd className="font-medium text-emerald-600">{money(financials.data?.profitAndLoss.revenue ?? 0)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500">Expenses</dt>
                    <dd className="font-medium text-slate-800">{money(financials.data?.profitAndLoss.expenses ?? 0)}</dd>
                  </div>
                  <div className="flex justify-between border-t border-slate-100 pt-3">
                    <dt className="font-medium text-slate-700">Net profit</dt>
                    <dd className="text-base font-semibold text-slate-900">
                      {money(financials.data?.profitAndLoss.netProfit ?? 0)}
                    </dd>
                  </div>
                </dl>
              </Card>

              <Card title="Receivables & payables ageing">
                <div className="space-y-4 text-sm">
                  <div>
                    <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">Receivables</p>
                    <ul className="space-y-1.5">
                      {Object.entries(aging.data?.receivable ?? {}).map(([bucket, amount]) => (
                        <li key={bucket} className="flex justify-between">
                          <span className="text-slate-500">{bucket === "current" ? "Current" : `${bucket} days`}</span>
                          <span className="tabular-nums text-slate-700">{money(amount)}</span>
                        </li>
                      ))}
                      <li className="flex justify-between border-t border-slate-100 pt-1.5 font-medium">
                        <span>Total</span>
                        <span>{money(aging.data?.receivableTotal ?? 0)}</span>
                      </li>
                    </ul>
                  </div>
                  <div>
                    <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">Payables</p>
                    <ul className="space-y-1.5">
                      {Object.entries(aging.data?.payable ?? {}).map(([bucket, amount]) => (
                        <li key={bucket} className="flex justify-between">
                          <span className="text-slate-500">{bucket === "current" ? "Current" : `${bucket} days`}</span>
                          <span className="tabular-nums text-slate-700">{money(amount)}</span>
                        </li>
                      ))}
                      <li className="flex justify-between border-t border-slate-100 pt-1.5 font-medium">
                        <span>Total</span>
                        <span>{money(aging.data?.payableTotal ?? 0)}</span>
                      </li>
                    </ul>
                  </div>
                </div>
              </Card>
            </div>
          </div>
        </>
      ) : null}

      <div className="mt-6">
        <Card
          title="Inventory valuation"
          description={inventory.data ? `Total ${money(inventory.data.totalValue)}` : undefined}
          padded={false}
        >
          {inventory.isLoading ? (
            <div className="p-5">
              <LoadingBlock label="Loading inventory report…" />
            </div>
          ) : inventory.error ? (
            <div className="p-5">
              <Notice>Inventory report unavailable.</Notice>
            </div>
          ) : (
            <DataTable
              rows={inventory.data?.items ?? []}
              keyOf={(row) => `${row.sku}-${row.warehouse}`}
              empty={<div className="p-5"><EmptyState title="No stock on hand" /></div>}
              columns={[
                {
                  header: "Item",
                  cell: (row) => (
                    <div>
                      <p className="font-medium">{row.name}</p>
                      <p className="font-mono text-[11px] text-slate-400">{row.sku}</p>
                    </div>
                  ),
                },
                { header: "Warehouse", cell: (row) => <span className="text-xs text-slate-500">{row.warehouse}</span> },
                { header: "Quantity", cell: (row) => quantity(row.quantity), className: "text-right" },
                { header: "Avg cost", cell: (row) => money(row.averageCost), className: "text-right" },
                { header: "Value", cell: (row) => money(row.value), className: "text-right" },
                { header: "Low stock", cell: (row) => <Badge value={row.lowStock ? "PENDING" : "APPROVED"} /> },
              ]}
            />
          )}
        </Card>
      </div>
    </>
  );
}
