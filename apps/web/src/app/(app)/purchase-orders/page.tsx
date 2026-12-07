"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { z } from "zod";
import { Badge, Button, Card, DataTable, EmptyState, Field, Input, LoadingBlock, Notice, PageHeader, Select, TextArea } from "@/components/ui";
import { ApiError, apiRequest } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, money, quantity } from "@/lib/format";
import type { Meta, Paginated, PurchaseOrder } from "@/lib/types";

const lineSchema = z.object({
  itemId: z.string().min(1, "Select an item"),
  quantity: z.coerce.number().positive("Quantity must be positive"),
  unitPrice: z.coerce.number().min(0, "Price cannot be negative"),
  taxRate: z.coerce.number().min(0).max(100),
});

const schema = z.object({
  vendorId: z.string().min(1, "Select a vendor"),
  warehouseId: z.string().min(1, "Select a warehouse"),
  expectedDate: z.string().optional(),
  notes: z.string().max(1000).optional(),
  lines: z.array(lineSchema).min(1, "Add at least one line"),
});

type FormValues = z.infer<typeof schema>;

export default function PurchaseOrdersPage() {
  const { has } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  const metaQuery = useQuery({ queryKey: ["meta"], queryFn: () => apiRequest<Meta>("/meta") });
  const listQuery = useQuery({
    queryKey: ["purchase-orders", status],
    queryFn: () =>
      apiRequest<Paginated<PurchaseOrder>>(`/purchase-orders?pageSize=100${status ? `&status=${status}` : ""}`),
  });

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      vendorId: "",
      warehouseId: "",
      expectedDate: "",
      notes: "",
      lines: [{ itemId: "", quantity: 1, unitPrice: 0, taxRate: 0 }],
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: "lines" });

  const lines = watch("lines");
  const totals = useMemo(() => {
    return (lines ?? []).reduce(
      (acc, line) => {
        const net = Number(line.quantity || 0) * Number(line.unitPrice || 0);
        const tax = net * (Number(line.taxRate || 0) / 100);
        return { net: acc.net + net, tax: acc.tax + tax };
      },
      { net: 0, tax: 0 },
    );
  }, [lines]);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      apiRequest<PurchaseOrder>("/purchase-orders", {
        method: "POST",
        body: {
          ...values,
          expectedDate: values.expectedDate || null,
          notes: values.notes || null,
          lines: values.lines.map((line) => ({
            itemId: line.itemId,
            quantity: Number(line.quantity),
            unitPrice: Number(line.unitPrice),
            taxRate: Number(line.taxRate),
          })),
        },
      }),
    onSuccess: (po) => {
      queryClient.invalidateQueries({ queryKey: ["purchase-orders"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      router.push(`/purchase-orders/${po.id}`);
    },
  });

  const meta = metaQuery.data;

  return (
    <>
      <PageHeader
        title="Purchase orders"
        description="Raise orders, route them for approval, then receive and invoice."
        actions={
          has("po:write") ? (
            <Button
              onClick={() => {
                setShowForm((value) => !value);
                setError(null);
                if (!showForm && meta?.warehouses[0]) {
                  setValue("warehouseId", meta.warehouses[0].id);
                }
              }}
              variant={showForm ? "secondary" : "primary"}
            >
              {showForm ? "Close form" : "New purchase order"}
            </Button>
          ) : null
        }
      />

      {showForm ? (
        <Card title="Create purchase order" description="Prices are entered exclusive of tax." className="mb-6">
          <form
            onSubmit={handleSubmit((values) => {
              setError(null);
              mutation.mutate(values);
            })}
            className="space-y-5"
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Vendor" error={errors.vendorId?.message}>
                <Select {...register("vendorId")}>
                  <option value="">Select vendor…</option>
                  {meta?.vendors.map((vendor) => (
                    <option key={vendor.id} value={vendor.id}>
                      {vendor.name} ({vendor.code})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Deliver to warehouse" error={errors.warehouseId?.message}>
                <Select {...register("warehouseId")}>
                  <option value="">Select warehouse…</option>
                  {meta?.warehouses.map((warehouse) => (
                    <option key={warehouse.id} value={warehouse.id}>
                      {warehouse.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Expected date" hint="Optional">
                <Input type="date" {...register("expectedDate")} />
              </Field>
              <Field label="Notes" className="sm:col-span-2 lg:col-span-1">
                <Input placeholder="Internal reference" {...register("notes")} />
              </Field>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Lines</p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => append({ itemId: "", quantity: 1, unitPrice: 0, taxRate: 0 })}
                >
                  Add line
                </Button>
              </div>
              <div className="space-y-2">
                {fields.map((field, index) => (
                  <div key={field.id} className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1.6fr_repeat(3,0.6fr)_auto]">
                    <Field label={`Item ${index + 1}`} error={errors.lines?.[index]?.itemId?.message}>
                      <Select
                        value={lines?.[index]?.itemId ?? ""}
                        onChange={(event) => {
                          const item = meta?.items.find((row) => row.id === event.target.value);
                          setValue(`lines.${index}.itemId`, event.target.value, { shouldValidate: true });
                          if (item) setValue(`lines.${index}.unitPrice`, Number(item.standardCost));
                        }}
                      >
                        <option value="">Select item…</option>
                        {meta?.items.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.sku} · {item.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Qty" error={errors.lines?.[index]?.quantity?.message}>
                      <Input type="number" step="0.001" min="0.001" {...register(`lines.${index}.quantity`)} />
                    </Field>
                    <Field label="Unit price" error={errors.lines?.[index]?.unitPrice?.message}>
                      <Input type="number" step="0.01" min="0" {...register(`lines.${index}.unitPrice`)} />
                    </Field>
                    <Field label="Tax %">
                      <Input type="number" step="0.01" min="0" max="100" {...register(`lines.${index}.taxRate`)} />
                    </Field>
                    <div className="flex items-end">
                      <Button type="button" variant="ghost" size="sm" onClick={() => remove(index)} disabled={fields.length === 1}>
                        Remove
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <div className="text-sm text-slate-600">
                Net <span className="font-medium text-slate-900">{money(totals.net)}</span> · Tax{" "}
                <span className="font-medium text-slate-900">{money(totals.tax)}</span> · Total{" "}
                <span className="font-semibold text-slate-900">{money(totals.net + totals.tax)}</span>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={mutation.isPending}>
                  Create draft
                </Button>
              </div>
            </div>

            {error || mutation.error ? (
              <Notice>{error ?? (mutation.error instanceof ApiError ? mutation.error.message : "Unable to create purchase order")}</Notice>
            ) : null}
          </form>
        </Card>
      ) : null}

      <Card
        title="Order book"
        description={listQuery.data ? `${listQuery.data.meta.total} purchase orders` : undefined}
        actions={
          <Select className="w-44" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option>
            {["DRAFT", "PENDING_APPROVAL", "APPROVED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"].map((value) => (
              <option key={value} value={value}>
                {value.replaceAll("_", " ")}
              </option>
            ))}
          </Select>
        }
        padded={false}
      >
        {listQuery.isLoading ? (
          <div className="p-5">
            <LoadingBlock label="Loading purchase orders…" />
          </div>
        ) : listQuery.error ? (
          <div className="p-5">
            <Notice>Unable to load purchase orders.</Notice>
          </div>
        ) : (
          <DataTable
            rows={listQuery.data?.data ?? []}
            keyOf={(row) => row.id}
            empty={<div className="p-5"><EmptyState title="No purchase orders" description="Create one to start the procure-to-pay flow." /></div>}
            columns={[
              {
                header: "Order",
                cell: (row) => (
                  <Link href={`/purchase-orders/${row.id}`} className="group block">
                    <p className="font-medium text-slate-800 group-hover:text-brand-700">{row.number}</p>
                    <p className="text-[11px] text-slate-400">{date(row.orderDate)}</p>
                  </Link>
                ),
              },
              {
                header: "Vendor",
                cell: (row) => (
                  <div className="text-xs">
                    <p className="text-sm text-slate-700">{row.vendor?.name ?? "—"}</p>
                    <p className="text-slate-400">{row.warehouse?.name ?? ""}</p>
                  </div>
                ),
              },
              {
                header: "Lines",
                cell: (row) => (
                  <span className="text-xs text-slate-500">
                    {row._count?.lines ?? 0} lines · {row._count?.goodsReceipts ?? 0} receipts
                  </span>
                ),
              },
              {
                header: "Total",
                cell: (row) => <span className="font-medium tabular-nums text-slate-800">{money(row.total)}</span>,
                className: "text-right",
              },
              { header: "Status", cell: (row) => <Badge value={row.status} /> },
              {
                header: "Expected",
                cell: (row) => <span className="text-xs text-slate-500">{date(row.expectedDate)}</span>,
              },
            ]}
          />
        )}
      </Card>

      <p className="mt-3 text-xs text-slate-400">
        Seed data: one approved and fully received order, plus one order waiting for approval (quantity{" "}
        {quantity(6)}).
      </p>
    </>
  );
}
