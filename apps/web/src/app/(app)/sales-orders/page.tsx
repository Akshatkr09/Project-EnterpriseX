"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { z } from "zod";
import { Badge, Button, Card, DataTable, EmptyState, Field, Input, LoadingBlock, Notice, PageHeader, Select } from "@/components/ui";
import { ApiError, apiRequest } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, money } from "@/lib/format";
import type { Meta, Paginated, SalesOrder } from "@/lib/types";

const lineSchema = z.object({
  itemId: z.string().min(1, "Select an item"),
  quantity: z.coerce.number().positive("Quantity must be positive"),
  unitPrice: z.coerce.number().min(0),
  taxRate: z.coerce.number().min(0).max(100),
});

const schema = z.object({
  warehouseId: z.string().min(1, "Select a warehouse"),
  customerName: z.string().min(2, "Customer name is required"),
  customerEmail: z.string().email("Enter a valid email").optional().or(z.literal("")),
  lines: z.array(lineSchema).min(1, "Add at least one line"),
});

type FormValues = z.infer<typeof schema>;

export default function SalesOrdersPage() {
  const { has } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [status, setStatus] = useState("");

  const metaQuery = useQuery({ queryKey: ["meta"], queryFn: () => apiRequest<Meta>("/meta") });
  const listQuery = useQuery({
    queryKey: ["sales-orders", status],
    queryFn: () => apiRequest<Paginated<SalesOrder>>(`/sales-orders?pageSize=100${status ? `&status=${status}` : ""}`),
  });

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      warehouseId: "",
      customerName: "",
      customerEmail: "",
      lines: [{ itemId: "", quantity: 1, unitPrice: 0, taxRate: 0 }],
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: "lines" });
  const lines = watch("lines");
  const totals = useMemo(
    () =>
      (lines ?? []).reduce(
        (acc, line) => {
          const net = Number(line.quantity || 0) * Number(line.unitPrice || 0);
          return { net: acc.net + net, tax: acc.tax + net * (Number(line.taxRate || 0) / 100) };
        },
        { net: 0, tax: 0 },
      ),
    [lines],
  );

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      apiRequest<SalesOrder>("/sales-orders", {
        method: "POST",
        body: {
          warehouseId: values.warehouseId,
          customerName: values.customerName,
          customerEmail: values.customerEmail || null,
          lines: values.lines.map((line) => ({
            itemId: line.itemId,
            quantity: Number(line.quantity),
            unitPrice: Number(line.unitPrice),
            taxRate: Number(line.taxRate),
          })),
        },
      }),
    onSuccess: (so) => {
      queryClient.invalidateQueries({ queryKey: ["sales-orders"] });
      router.push(`/sales-orders/${so.id}`);
    },
  });

  const meta = metaQuery.data;

  return (
    <>
      <PageHeader
        title="Sales orders"
        description="Confirm customer orders, issue invoices and relieve inventory."
        actions={
          has("so:write") ? (
            <Button
              variant={showForm ? "secondary" : "primary"}
              onClick={() => {
                setShowForm((value) => !value);
                if (!showForm && meta?.warehouses[0]) setValue("warehouseId", meta.warehouses[0].id);
              }}
            >
              {showForm ? "Close form" : "New sales order"}
            </Button>
          ) : null
        }
      />

      {showForm ? (
        <Card title="Create sales order" className="mb-6">
          <form
            className="space-y-5"
            onSubmit={handleSubmit((values) => mutation.mutate(values))}
          >
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Customer" error={errors.customerName?.message}>
                <Input placeholder="Contoso Retail" {...register("customerName")} />
              </Field>
              <Field label="Customer email" error={errors.customerEmail?.message}>
                <Input type="email" placeholder="ap@contoso.example" {...register("customerEmail")} />
              </Field>
              <Field label="Fulfil from" error={errors.warehouseId?.message}>
                <Select {...register("warehouseId")}>
                  <option value="">Select warehouse…</option>
                  {meta?.warehouses.map((warehouse) => (
                    <option key={warehouse.id} value={warehouse.id}>
                      {warehouse.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Lines</p>
                <Button type="button" variant="secondary" size="sm" onClick={() => append({ itemId: "", quantity: 1, unitPrice: 0, taxRate: 0 })}>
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
                          if (item) setValue(`lines.${index}.unitPrice`, Number(item.salePrice));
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
              <p className="text-sm text-slate-600">
                Net <span className="font-medium text-slate-900">{money(totals.net)}</span> · Tax{" "}
                <span className="font-medium text-slate-900">{money(totals.tax)}</span> · Total{" "}
                <span className="font-semibold text-slate-900">{money(totals.net + totals.tax)}</span>
              </p>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={mutation.isPending}>
                  Create draft
                </Button>
              </div>
            </div>
            {mutation.error ? (
              <Notice>{mutation.error instanceof ApiError ? mutation.error.message : "Unable to create sales order"}</Notice>
            ) : null}
          </form>
        </Card>
      ) : null}

      <Card
        title="Sales order book"
        description={listQuery.data ? `${listQuery.data.meta.total} orders` : undefined}
        actions={
          <Select className="w-44" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option>
            {["DRAFT", "CONFIRMED", "INVOICED", "CANCELLED"].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>
        }
        padded={false}
      >
        {listQuery.isLoading ? (
          <div className="p-5">
            <LoadingBlock label="Loading sales orders…" />
          </div>
        ) : listQuery.error ? (
          <div className="p-5">
            <Notice>Unable to load sales orders.</Notice>
          </div>
        ) : (
          <DataTable
            rows={listQuery.data?.data ?? []}
            keyOf={(row) => row.id}
            empty={<div className="p-5"><EmptyState title="No sales orders" description="Create one to start the order-to-cash flow." /></div>}
            columns={[
              {
                header: "Order",
                cell: (row) => (
                  <Link href={`/sales-orders/${row.id}`} className="group block">
                    <p className="font-medium text-slate-800 group-hover:text-brand-700">{row.number}</p>
                    <p className="text-[11px] text-slate-400">{date(row.orderDate)}</p>
                  </Link>
                ),
              },
              {
                header: "Customer",
                cell: (row) => (
                  <div className="text-xs">
                    <p className="text-sm text-slate-700">{row.customerName}</p>
                    <p className="text-slate-400">{row.customerEmail ?? ""}</p>
                  </div>
                ),
              },
              { header: "Warehouse", cell: (row) => row.warehouse?.name ?? "—" },
              { header: "Lines", cell: (row) => row._count?.lines ?? 0 },
              { header: "Total", cell: (row) => money(row.total), className: "text-right" },
              { header: "Status", cell: (row) => <Badge value={row.status} /> },
            ]}
          />
        )}
      </Card>
    </>
  );
}
