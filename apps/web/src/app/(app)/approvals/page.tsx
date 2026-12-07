"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, DataTable, EmptyState, LoadingBlock, Notice, PageHeader, Select } from "@/components/ui";
import { ApiError, apiRequest } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, money, titleCase } from "@/lib/format";
import type { Approval, Paginated } from "@/lib/types";

export default function ApprovalsPage() {
  const { has } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("PENDING");
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["approvals", status],
    queryFn: () => apiRequest<Paginated<Approval>>(`/approvals?pageSize=100&status=${status}`),
  });

  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "approve" | "reject" }) =>
      apiRequest(`/approvals/${id}/${decision}`, { method: "POST", body: {} }),
    onSuccess: (_, variables) => {
      setNotice({ tone: "success", text: `Approval ${variables.decision === "approve" ? "approved" : "rejected"}.` });
      queryClient.invalidateQueries({ queryKey: ["approvals"] });
      queryClient.invalidateQueries({ queryKey: ["purchase-orders"] });
      queryClient.invalidateQueries({ queryKey: ["purchase-order"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Decision failed" }),
  });

  return (
    <>
      <PageHeader
        title="Approvals"
        description="Purchase orders above the requester's authority are routed here for a second pair of eyes."
        actions={
          <Select className="w-40" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="ALL">All</option>
          </Select>
        }
      />

      {notice ? (
        <div className="mb-4">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}

      <Card title="Approval queue" description={data ? `${data.meta.total} records` : undefined} padded={false}>
        {isLoading ? (
          <div className="p-5">
            <LoadingBlock label="Loading approvals…" />
          </div>
        ) : error ? (
          <div className="p-5">
            <Notice>Unable to load approvals.</Notice>
          </div>
        ) : (
          <DataTable
            rows={data?.data ?? []}
            keyOf={(row) => row.id}
            empty={<div className="p-5"><EmptyState title="Queue is clear" description="No approvals match this filter." /></div>}
            columns={[
              {
                header: "Request",
                cell: (row) => (
                  <div>
                    <p className="font-medium text-slate-800">
                      {row.entity?.number ?? titleCase(row.entityType)}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {row.entity?.vendor?.name ?? row.entityType}
                    </p>
                  </div>
                ),
              },
              { header: "Amount", cell: (row) => money(row.amount), className: "text-right" },
              {
                header: "Requested by",
                cell: (row) => (
                  <div className="text-xs">
                    <p className="text-slate-700">{row.requestedBy?.name ?? "—"}</p>
                    <p className="text-slate-400">{titleCase(row.requestedBy?.role ?? "")}</p>
                  </div>
                ),
              },
              { header: "Raised", cell: (row) => <span className="text-xs text-slate-500">{date(row.createdAt)}</span> },
              { header: "Status", cell: (row) => <Badge value={row.status} /> },
              {
                header: "",
                cell: (row) => (
                  <div className="flex justify-end gap-2">
                    {row.entity ? (
                      <Link href={`/purchase-orders/${row.entity.id}`} className="self-center text-xs text-brand-700 hover:underline">
                        View
                      </Link>
                    ) : null}
                    {row.status === "PENDING" && has("po:approve") ? (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={decide.isPending && decide.variables?.id === row.id}
                          onClick={() => decide.mutate({ id: row.id, decision: "reject" })}
                        >
                          Reject
                        </Button>
                        <Button
                          size="sm"
                          loading={decide.isPending && decide.variables?.id === row.id}
                          onClick={() => decide.mutate({ id: row.id, decision: "approve" })}
                        >
                          Approve
                        </Button>
                      </>
                    ) : null}
                  </div>
                ),
                className: "text-right",
              },
            ]}
          />
        )}
      </Card>

      <p className="mt-3 text-xs text-slate-400">
        Approving here applies the same controls as approving from the purchase order: approval limit, branch scope and
        segregation of duties.
      </p>
    </>
  );
}
