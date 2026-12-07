"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge, Button, Card, DataTable, EmptyState, Field, Input, LoadingBlock, Notice, PageHeader, Select, TextArea } from "@/components/ui";
import { ApiError, apiRequest } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { money, quantity } from "@/lib/format";
import type { Meta, Paginated } from "@/lib/types";

type Balance = {
  itemId: string;
  sku: string;
  itemName: string;
  unit: string;
  reorderLevel: number;
  warehouseId: string;
  warehouseName: string;
  quantity: number;
  value: number;
  averageCost: number;
  lowStock: boolean;
};

type Movement = {
  id: string;
  type: string;
  quantity: string;
  unitCost: string;
  value: string;
  createdAt: string;
  item: { sku: string; name: string };
  warehouse: { name: string };
};

export default function InventoryPage() {
  const { has } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [showAdjust, setShowAdjust] = useState(false);
  const [form, setForm] = useState({ itemId: "", warehouseId: "", quantity: "", unitCost: "", reason: "" });
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const metaQuery = useQuery({ queryKey: ["meta"], queryFn: () => apiRequest<Meta>("/meta") });
  const balances = useQuery({
    queryKey: ["inventory", "balances", search],
    queryFn: () => apiRequest<Paginated<Balance>>(`/inventory/balances?pageSize=100${search ? `&q=${encodeURIComponent(search)}` : ""}`),
  });
  const movements = useQuery({
    queryKey: ["inventory", "movements"],
    queryFn: () => apiRequest<Paginated<Movement>>("/inventory/movements?pageSize=40"),
  });

  const adjust = useMutation({
    mutationFn: () =>
      apiRequest("/inventory/adjustments", {
        method: "POST",
        body: {
          itemId: form.itemId,
          warehouseId: form.warehouseId || metaQuery.data?.warehouses[0]?.id,
          quantity: Number(form.quantity),
          unitCost: form.unitCost ? Number(form.unitCost) : undefined,
          reason: form.reason,
        },
      }),
    onSuccess: () => {
      setNotice({ tone: "success", text: "Stock adjustment posted." });
      setShowAdjust(false);
      setForm({ itemId: "", warehouseId: "", quantity: "", unitCost: "", reason: "" });
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Adjustment failed" }),
  });

  const meta = metaQuery.data;
  const totalValue = (balances.data?.data ?? []).reduce((sum, row) => sum + row.value, 0);

  return (
    <>
      <PageHeader
        title="Stock & items"
        description="Warehouse balances derived from the signed stock ledger."
        actions={
          has("inventory:write") ? (
            <Button variant={showAdjust ? "secondary" : "primary"} onClick={() => setShowAdjust((value) => !value)}>
              {showAdjust ? "Close adjustment" : "Adjust stock"}
            </Button>
          ) : null
        }
      />

      {notice ? (
        <div className="mb-4">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}

      {showAdjust ? (
        <Card title="Post stock adjustment" description="Positive increases stock, negative writes it down." className="mb-6">
          <form
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5"
            onSubmit={(event) => {
              event.preventDefault();
              adjust.mutate();
            }}
          >
            <Field label="Item">
              <Select value={form.itemId} onChange={(event) => setForm({ ...form, itemId: event.target.value })} required>
                <option value="">Select item…</option>
                {meta?.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.sku} · {item.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Warehouse">
              <Select value={form.warehouseId} onChange={(event) => setForm({ ...form, warehouseId: event.target.value })}>
                <option value="">Default warehouse</option>
                {meta?.warehouses.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>
                    {warehouse.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Quantity" hint="Negative to write down">
              <Input type="number" step="0.001" value={form.quantity} onChange={(event) => setForm({ ...form, quantity: event.target.value })} required />
            </Field>
            <Field label="Unit cost" hint="Defaults to average cost">
              <Input type="number" step="0.01" min="0" value={form.unitCost} onChange={(event) => setForm({ ...form, unitCost: event.target.value })} />
            </Field>
            <Field label="Reason">
              <TextArea rows={1} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} required />
            </Field>
            {adjust.error ? (
              <div className="sm:col-span-2 lg:col-span-5">
                <Notice>{adjust.error instanceof ApiError ? adjust.error.message : "Adjustment failed"}</Notice>
              </div>
            ) : null}
            <div className="sm:col-span-2 lg:col-span-5">
              <Button type="submit" loading={adjust.isPending}>
                Post adjustment
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Balances</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900">{balances.data?.meta.total ?? 0}</p>
          <p className="mt-1 text-xs text-slate-500">Item and warehouse combinations</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Inventory value</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900">{money(totalValue)}</p>
          <p className="mt-1 text-xs text-slate-500">Signed movement value</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Low stock</p>
          <p className="mt-2 text-2xl font-semibold text-amber-600">
            {(balances.data?.data ?? []).filter((row) => row.lowStock).length}
          </p>
          <p className="mt-1 text-xs text-slate-500">At or below reorder level</p>
        </div>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title="Warehouse balances"
          actions={
            <Input className="w-56" placeholder="Search SKU or name" value={search} onChange={(event) => setSearch(event.target.value)} />
          }
          padded={false}
        >
          {balances.isLoading ? (
            <div className="p-5">
              <LoadingBlock label="Loading balances…" />
            </div>
          ) : balances.error ? (
            <div className="p-5">
              <Notice>Unable to load stock balances.</Notice>
            </div>
          ) : (
            <DataTable
              rows={balances.data?.data ?? []}
              keyOf={(row) => `${row.itemId}-${row.warehouseId}`}
              empty={<div className="p-5"><EmptyState title="No stock on hand" description="Receive a purchase order to add stock." /></div>}
              columns={[
                {
                  header: "Item",
                  cell: (row) => (
                    <div>
                      <p className="font-medium text-slate-800">{row.itemName}</p>
                      <p className="font-mono text-[11px] text-slate-400">{row.sku}</p>
                    </div>
                  ),
                },
                { header: "Warehouse", cell: (row) => <span className="text-xs text-slate-500">{row.warehouseName}</span> },
                {
                  header: "On hand",
                  cell: (row) => (
                    <span className="tabular-nums">
                      {quantity(row.quantity)} {row.unit}
                    </span>
                  ),
                  className: "text-right",
                },
                { header: "Avg cost", cell: (row) => money(row.averageCost), className: "text-right" },
                { header: "Value", cell: (row) => money(row.value), className: "text-right" },
                { header: "Status", cell: (row) => <Badge value={row.lowStock ? "PENDING" : "APPROVED"} /> },
              ]}
            />
          )}
        </Card>

        <Card title="Recent movements" description="Latest signed stock entries" padded={false}>
          {movements.isLoading ? (
            <div className="p-5">
              <LoadingBlock label="Loading movements…" />
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {(movements.data?.data ?? []).map((movement) => (
                <li key={movement.id} className="px-5 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-slate-800">{movement.item.name}</p>
                      <p className="text-[11px] text-slate-400">
                        {movement.type} · {movement.warehouse.name}
                      </p>
                    </div>
                    <span
                      className={
                        Number(movement.quantity) >= 0
                          ? "text-xs font-semibold tabular-nums text-emerald-600"
                          : "text-xs font-semibold tabular-nums text-rose-600"
                      }
                    >
                      {Number(movement.quantity) >= 0 ? "+" : ""}
                      {quantity(movement.quantity)}
                    </span>
                  </div>
                </li>
              ))}
              {!movements.data?.data.length ? <li className="p-5 text-sm text-slate-500">No movements yet.</li> : null}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
