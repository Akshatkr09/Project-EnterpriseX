"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Badge, Button, Card, DataTable, EmptyState, Field, Input, LoadingBlock, Notice, PageHeader, TextArea } from "@/components/ui";
import { ApiError, apiRequest } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Paginated, Vendor } from "@/lib/types";

const schema = z.object({
  code: z.string().min(2, "Use at least two characters").regex(/^[A-Za-z0-9-]+$/, "Letters, numbers and hyphens only"),
  name: z.string().min(2, "Vendor name is required"),
  email: z.string().email("Enter a valid email").optional().or(z.literal("")),
  phone: z.string().optional(),
  taxId: z.string().optional(),
  address: z.string().optional(),
});

type FormValues = z.infer<typeof schema>;

export default function VendorsPage() {
  const { has } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["vendors", search],
    queryFn: () =>
      apiRequest<Paginated<Vendor>>(`/vendors?pageSize=100${search ? `&q=${encodeURIComponent(search)}` : ""}`),
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { code: "", name: "", email: "", phone: "", taxId: "", address: "" },
  });

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      apiRequest<Vendor>("/vendors", {
        method: "POST",
        body: {
          ...values,
          email: values.email || "",
          phone: values.phone || "",
          taxId: values.taxId || "",
          address: values.address || "",
        },
      }),
    onSuccess: (vendor) => {
      setMessage(`${vendor.name} created.`);
      setShowForm(false);
      reset();
      queryClient.invalidateQueries({ queryKey: ["vendors"] });
      queryClient.invalidateQueries({ queryKey: ["meta"] });
    },
  });

  return (
    <>
      <PageHeader
        title="Vendors"
        description="Supplier master data used by purchase orders and invoices."
        actions={
          has("vendors:write") ? (
            <Button onClick={() => setShowForm((value) => !value)} variant={showForm ? "secondary" : "primary"}>
              {showForm ? "Close form" : "New vendor"}
            </Button>
          ) : null
        }
      />

      {message ? (
        <div className="mb-4">
          <Notice tone="success">{message}</Notice>
        </div>
      ) : null}

      {showForm ? (
        <Card title="Create vendor" description="Codes are stored in upper case." className="mb-6">
          <form
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={handleSubmit((values) => {
              setMessage(null);
              mutation.mutate(values);
            })}
          >
            <Field label="Vendor code" error={errors.code?.message}>
              <Input placeholder="ACME" {...register("code")} />
            </Field>
            <Field label="Legal name" error={errors.name?.message}>
              <Input placeholder="Acme Supplies" {...register("name")} />
            </Field>
            <Field label="Email" error={errors.email?.message}>
              <Input type="email" placeholder="sales@acme.example" {...register("email")} />
            </Field>
            <Field label="Phone">
              <Input placeholder="+1 555 0100" {...register("phone")} />
            </Field>
            <Field label="Tax ID">
              <Input placeholder="TX-ACME-001" {...register("taxId")} />
            </Field>
            <Field label="Address" className="sm:col-span-2">
              <TextArea rows={2} placeholder="Street, city, country" {...register("address")} />
            </Field>
            {mutation.error ? (
              <div className="sm:col-span-2">
                <Notice>{mutation.error instanceof ApiError ? mutation.error.message : "Unable to create vendor"}</Notice>
              </div>
            ) : null}
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" loading={mutation.isPending}>
                Create vendor
              </Button>
              <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card
        title="Vendor directory"
        description={data ? `${data.meta.total} vendors` : undefined}
        actions={
          <Input
            className="w-56"
            placeholder="Search code or name"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        }
        padded={false}
      >
        {isLoading ? (
          <div className="p-5">
            <LoadingBlock label="Loading vendors…" />
          </div>
        ) : error ? (
          <div className="p-5">
            <Notice>Unable to load vendors.</Notice>
          </div>
        ) : (
          <DataTable
            rows={data?.data ?? []}
            keyOf={(row) => row.id}
            empty={<div className="p-5"><EmptyState title="No vendors found" description="Create a vendor to begin." /></div>}
            columns={[
              {
                header: "Vendor",
                cell: (row) => (
                  <div>
                    <p className="font-medium text-slate-800">{row.name}</p>
                    <p className="font-mono text-[11px] text-slate-400">{row.code}</p>
                  </div>
                ),
              },
              {
                header: "Contact",
                cell: (row) => (
                  <div className="text-xs text-slate-500">
                    <p>{row.email ?? "No email"}</p>
                    <p>{row.phone ?? "No phone"}</p>
                  </div>
                ),
              },
              { header: "Tax ID", cell: (row) => row.taxId ?? "—" },
              {
                header: "Documents",
                cell: (row) => (
                  <span className="text-xs text-slate-500">
                    {row._count?.purchaseOrders ?? 0} POs · {row._count?.invoices ?? 0} invoices
                  </span>
                ),
              },
              { header: "Status", cell: (row) => <Badge value={row.isActive ? "APPROVED" : "CANCELLED"} /> },
            ]}
          />
        )}
      </Card>
    </>
  );
}
