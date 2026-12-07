"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Card, DataTable, EmptyState, Input, LoadingBlock, Notice, PageHeader, Select } from "@/components/ui";
import { apiRequest } from "@/lib/api";
import { dateTime, titleCase } from "@/lib/format";
import type { AuditLog, Paginated } from "@/lib/types";

const ENTITY_TYPES = [
  "",
  "PurchaseOrder",
  "GoodsReceipt",
  "VendorInvoice",
  "SalesOrder",
  "SalesInvoice",
  "Payment",
  "JournalEntry",
  "Vendor",
  "Item",
  "Account",
  "StockMovement",
  "Job",
  "User",
];

export default function AuditPage() {
  const [entityType, setEntityType] = useState("");
  const [action, setAction] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["audit", entityType, action],
    queryFn: () =>
      apiRequest<Paginated<AuditLog>>(
        `/audit?pageSize=100${entityType ? `&entityType=${entityType}` : ""}${action ? `&action=${encodeURIComponent(action)}` : ""}`,
      ),
  });

  return (
    <>
      <PageHeader
        title="Audit trail"
        description="Append-only record of security and business events. Entries are written in the same transaction as the change."
      />

      <Card
        title="Event log"
        description={data ? `${data.meta.total} events` : undefined}
        actions={
          <div className="flex gap-2">
            <Select className="w-44" value={entityType} onChange={(event) => setEntityType(event.target.value)}>
              {ENTITY_TYPES.map((value) => (
                <option key={value} value={value}>
                  {value || "All entities"}
                </option>
              ))}
            </Select>
            <Input className="w-44" placeholder="Filter action" value={action} onChange={(event) => setAction(event.target.value)} />
          </div>
        }
        padded={false}
      >
        {isLoading ? (
          <div className="p-5">
            <LoadingBlock label="Loading audit trail…" />
          </div>
        ) : error ? (
          <div className="p-5">
            <Notice>Unable to load the audit trail.</Notice>
          </div>
        ) : (
          <DataTable
            rows={data?.data ?? []}
            keyOf={(row) => row.id}
            empty={<div className="p-5"><EmptyState title="No audit events" description="Activity will appear as users work." /></div>}
            columns={[
              {
                header: "When",
                cell: (row) => <span className="whitespace-nowrap text-xs text-slate-500">{dateTime(row.createdAt)}</span>,
              },
              {
                header: "Action",
                cell: (row) => <span className="font-medium text-slate-800">{titleCase(row.action)}</span>,
              },
              { header: "Entity", cell: (row) => <span className="text-xs text-slate-500">{row.entityType}</span> },
              {
                header: "Actor",
                cell: (row) => (
                  <div className="text-xs">
                    <p className="text-slate-700">{row.actor?.name ?? "System"}</p>
                    <p className="text-slate-400">{row.actor?.role ?? ""}</p>
                  </div>
                ),
              },
              {
                header: "Entity ID",
                cell: (row) => <span className="font-mono text-[10px] text-slate-400">{row.entityId.slice(0, 12)}</span>,
              },
            ]}
          />
        )}
      </Card>
    </>
  );
}
