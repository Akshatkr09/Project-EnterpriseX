"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge, Button, Card, DataTable, EmptyState, Field, Input, LoadingBlock, Notice, PageHeader, Select, TextArea } from "@/components/ui";
import { ApiError, apiDownload, apiRequest } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dateTime, titleCase } from "@/lib/format";
import type { Job, Meta, Paginated } from "@/lib/types";

export default function IntegrationsPage() {
  const { has } = useAuth();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [email, setEmail] = useState({ to: "finance@contoso.example", subject: "Payment advice", message: "Your payment has been processed." });
  const [vendorId, setVendorId] = useState("");

  const jobs = useQuery({
    queryKey: ["jobs"],
    queryFn: () => apiRequest<Paginated<Job>>("/integrations/jobs?pageSize=100"),
  });
  const meta = useQuery({ queryKey: ["meta"], queryFn: () => apiRequest<Meta>("/meta") });

  const retry = useMutation({
    mutationFn: (id: string) => apiRequest(`/integrations/jobs/${id}/retry`, { method: "POST", body: {} }),
    onSuccess: () => {
      setNotice({ tone: "success", text: "Job retried." });
      queryClient.invalidateQueries({ queryKey: ["jobs"] });
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Retry failed" }),
  });

  const queueEmail = useMutation({
    mutationFn: () =>
      apiRequest<Job>("/integrations/notifications", {
        method: "POST",
        body: email,
      }),
    onSuccess: (job) => {
      setNotice({ tone: "success", text: `Email queued as job ${job.id.slice(0, 8)}. The worker will process it.` });
      queryClient.invalidateQueries({ queryKey: ["jobs"] });
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Unable to queue email" }),
  });

  const verify = useMutation({
    mutationFn: () => apiRequest(`/integrations/vendors/${vendorId}/verify`, { method: "POST", body: {} }),
    onSuccess: () => {
      setNotice({ tone: "success", text: "Vendor verified through the external vendor API." });
      queryClient.invalidateQueries({ queryKey: ["jobs"] });
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Verification failed" }),
  });

  return (
    <>
      <PageHeader
        title="Integrations"
        description="Durable background jobs, outbound notifications and accounting exports."
        actions={
          <Button
            variant="secondary"
            onClick={() => apiDownload("/integrations/accounting/export", "enterprisex-accounting-export.csv")}
          >
            Accounting export
          </Button>
        }
      />

      {notice ? (
        <div className="mb-4">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title="Job queue"
          description={jobs.data ? `${jobs.data.meta.total} jobs` : undefined}
          padded={false}
        >
          {jobs.isLoading ? (
            <div className="p-5">
              <LoadingBlock label="Loading jobs…" />
            </div>
          ) : jobs.error ? (
            <div className="p-5">
              <Notice>Unable to load jobs.</Notice>
            </div>
          ) : (
            <DataTable
              rows={jobs.data?.data ?? []}
              keyOf={(row) => row.id}
              empty={<div className="p-5"><EmptyState title="No background jobs" /></div>}
              columns={[
                {
                  header: "Job",
                  cell: (row) => (
                    <div>
                      <p className="font-medium text-slate-800">{titleCase(row.type)}</p>
                      <p className="font-mono text-[11px] text-slate-400">{row.id.slice(0, 10)}</p>
                    </div>
                  ),
                },
                { header: "Attempts", cell: (row) => `${row.attempts}/${row.maxAttempts}` },
                { header: "Created", cell: (row) => <span className="text-xs text-slate-500">{dateTime(row.createdAt)}</span> },
                { header: "Status", cell: (row) => <Badge value={row.status} /> },
                {
                  header: "Error",
                  cell: (row) => <span className="text-xs text-rose-600">{row.lastError ?? ""}</span>,
                },
                {
                  header: "",
                  cell: (row) =>
                    row.status === "FAILED" && has("integrations:write") ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={retry.isPending && retry.variables === row.id}
                        onClick={() => retry.mutate(row.id)}
                      >
                        Retry
                      </Button>
                    ) : null,
                  className: "text-right",
                },
              ]}
            />
          )}
        </Card>

        <div className="space-y-6">
          {has("integrations:write") ? (
            <>
              <Card title="Queue email notification" description="Stored durably, delivered by the worker.">
                <form
                  className="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    queueEmail.mutate();
                  }}
                >
                  <Field label="To">
                    <Input type="email" value={email.to} onChange={(event) => setEmail({ ...email, to: event.target.value })} required />
                  </Field>
                  <Field label="Subject">
                    <Input value={email.subject} onChange={(event) => setEmail({ ...email, subject: event.target.value })} required />
                  </Field>
                  <Field label="Message">
                    <TextArea rows={3} value={email.message} onChange={(event) => setEmail({ ...email, message: event.target.value })} required />
                  </Field>
                  <Button type="submit" className="w-full" loading={queueEmail.isPending}>
                    Queue email
                  </Button>
                </form>
              </Card>

              <Card title="Verify vendor" description="Calls the mock external vendor API through the job worker.">
                <div className="space-y-3">
                  <Field label="Vendor">
                    <Select value={vendorId} onChange={(event) => setVendorId(event.target.value)}>
                      <option value="">Select vendor…</option>
                      {meta.data?.vendors.map((vendor) => (
                        <option key={vendor.id} value={vendor.id}>
                          {vendor.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Button
                    className="w-full"
                    variant="secondary"
                    disabled={!vendorId}
                    loading={verify.isPending}
                    onClick={() => verify.mutate()}
                  >
                    Verify vendor
                  </Button>
                </div>
              </Card>
            </>
          ) : null}

          <Card title="Endpoints used">
            <ul className="space-y-2 text-xs text-slate-500">
              <li><span className="font-mono text-slate-700">POST /integrations/notifications</span> · queue outbound email</li>
              <li><span className="font-mono text-slate-700">POST /integrations/vendors/:id/verify</span> · external check</li>
              <li><span className="font-mono text-slate-700">GET /integrations/accounting/export</span> · CSV export</li>
              <li><span className="font-mono text-slate-700">POST /webhooks/payments</span> · HMAC-signed provider callback</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
