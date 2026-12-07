"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Badge, Card, DataTable, EmptyState, LoadingBlock, Notice, PageHeader, ProgressBar, StatCard } from "@/components/ui";
import { apiRequest } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dateTime, money, quantity, titleCase } from "@/lib/format";
import type { Dashboard } from "@/lib/types";

export default function DashboardPage() {
  const { user, has } = useAuth();
  const { data, isLoading, error } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiRequest<Dashboard>("/dashboard"),
  });

  if (isLoading) return <LoadingBlock label="Loading operations dashboard…" />;
  if (error || !data) {
    return (
      <>
        <PageHeader title="Dashboard" description="Operational snapshot for your organization." />
        <Notice>Unable to load the dashboard. Confirm the API and database are running.</Notice>
      </>
    );
  }

  const maxSeries = Math.max(1, ...data.series.map((point) => Math.max(point.revenue, point.expense)));
  const firstName = user?.name.split(" ")[0] ?? "there";

  return (
    <>
      <PageHeader
        title={`Welcome back, ${firstName}`}
        description={`${titleCase(user?.role ?? "")} view · ${user?.email ?? ""}`}
        actions={
          has("po:write") ? (
            <Link
              href="/purchase-orders"
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
            >
              New purchase order
            </Link>
          ) : null
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Inventory value"
          value={money(data.kpis.inventoryValue)}
          hint={`${quantity(data.kpis.inventoryQuantity)} units on hand`}
        />
        <StatCard
          label="Payables outstanding"
          value={money(data.kpis.payableOutstanding)}
          hint="Matched vendor invoices"
          tone={data.kpis.payableOutstanding > 0 ? "warning" : "default"}
        />
        <StatCard
          label="Receivables outstanding"
          value={money(data.kpis.receivableOutstanding)}
          hint="Issued sales invoices"
          tone={data.kpis.receivableOutstanding > 0 ? "warning" : "default"}
        />
        <StatCard
          label="Pending approvals"
          value={data.kpis.pendingApprovals}
          hint={`${data.kpis.pendingPurchaseOrders} open purchase orders`}
          tone={data.kpis.pendingApprovals > 0 ? "danger" : "positive"}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card
          className="lg:col-span-2"
          title="Revenue vs expenses"
          description="Posted journal movement over the last six months"
        >
          {data.series.length === 0 ? (
            <EmptyState title="No posted activity yet" />
          ) : (
            <>
              <div className="flex h-52 items-end gap-6 border-b border-slate-100 pb-3">
                {data.series.map((point) => (
                  <div key={point.month} className="flex flex-1 flex-col items-center gap-1">
                    <div className="flex h-40 w-full items-end justify-center gap-1.5">
                      <div
                        className="w-1/2 max-w-10 rounded-t bg-brand-500"
                        style={{ height: `${Math.max(2, (point.revenue / maxSeries) * 100)}%` }}
                        title={`Revenue ${money(point.revenue)}`}
                      />
                      <div
                        className="w-1/2 max-w-10 rounded-t bg-amber-400"
                        style={{ height: `${Math.max(2, (point.expense / maxSeries) * 100)}%` }}
                        title={`Expense ${money(point.expense)}`}
                      />
                    </div>
                    <span className="text-[11px] text-slate-500">{point.month}</span>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex gap-4 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-brand-500" /> Revenue
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" /> Expenses
                </span>
              </div>
            </>
          )}
        </Card>

        <Card title="Low stock" description="At or below reorder level">
          {data.lowStock.length === 0 ? (
            <EmptyState title="Stock levels healthy" description="No item is below its reorder level." />
          ) : (
            <ul className="space-y-4">
              {data.lowStock.map((item) => (
                <li key={item.sku}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium text-slate-800">{item.name}</span>
                    <span className="tabular-nums text-slate-500">
                      {quantity(item.quantity)} / {item.reorderLevel}
                    </span>
                  </div>
                  <p className="mb-1.5 text-[11px] text-slate-400">{item.sku}</p>
                  <ProgressBar value={item.quantity} max={Math.max(1, item.reorderLevel)} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-6">
        <Card title="Recent activity" description="Latest audited events" padded={false}>
          <DataTable
            rows={data.recentActivity}
            keyOf={(row) => row.id}
            empty={<div className="p-5"><EmptyState title="No activity yet" /></div>}
            columns={[
              {
                header: "Event",
                cell: (row) => (
                  <div>
                    <p className="font-medium text-slate-800">{titleCase(row.action)}</p>
                    <p className="text-xs text-slate-400">{row.entityType}</p>
                  </div>
                ),
              },
              { header: "Actor", cell: (row) => row.actor?.name ?? "System" },
              {
                header: "When",
                cell: (row) => <span className="whitespace-nowrap text-slate-500">{dateTime(row.createdAt)}</span>,
              },
              {
                header: "Status",
                cell: (row) => <Badge value={row.action.includes("APPROVED") ? "POSTED" : "COMPLETED"} />,
              },
            ]}
          />
        </Card>
      </div>
    </>
  );
}
