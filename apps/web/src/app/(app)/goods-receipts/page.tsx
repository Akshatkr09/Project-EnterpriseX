"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Badge, Card, DataTable, EmptyState, LoadingBlock, Notice, PageHeader } from "@/components/ui";
import { apiRequest } from "@/lib/api";
import { dateTime, titleCase } from "@/lib/format";
import type { GoodsReceipt, Paginated } from "@/lib/types";

export default function GoodsReceiptsPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["goods-receipts"],
    queryFn: () => apiRequest<Paginated<GoodsReceipt>>("/goods-receipts?pageSize=100"),
  });

  return (
    <>
      <PageHeader
        title="Goods receipts"
        description="Receipts posted against approved purchase orders. Each receipt updates stock and the ledger atomically."
      />

      <Card title="Receipt register" description={data ? `${data.meta.total} receipts` : undefined} padded={false}>
        {isLoading ? (
          <div className="p-5">
            <LoadingBlock label="Loading goods receipts…" />
          </div>
        ) : error ? (
          <div className="p-5">
            <Notice>Unable to load goods receipts.</Notice>
          </div>
        ) : (
          <DataTable
            rows={data?.data ?? []}
            keyOf={(row) => row.id}
            empty={
              <div className="p-5">
                <EmptyState title="No goods receipts" description="Receive an approved purchase order to create one." />
              </div>
            }
            columns={[
              {
                header: "Receipt",
                cell: (row) => (
                  <div>
                    <p className="font-medium text-slate-800">{row.number}</p>
                    <p className="text-[11px] text-slate-400">{dateTime(row.receivedAt)}</p>
                  </div>
                ),
              },
              {
                header: "Purchase order",
                cell: (row) =>
                  row.po ? (
                    <Link href={`/purchase-orders`} className="text-sm text-brand-700 hover:underline">
                      {row.po.number}
                    </Link>
                  ) : (
                    "—"
                  ),
              },
              { header: "Vendor", cell: (row) => row.po?.vendor?.name ?? "—" },
              { header: "Lines", cell: (row) => row._count?.lines ?? row.lines?.length ?? 0 },
              { header: "Status", cell: (row) => <Badge value={row.status} /> },
              {
                header: "Notes",
                cell: (row) => <span className="text-xs text-slate-500">{titleCase(row.notes ?? "—")}</span>,
              },
            ]}
          />
        )}
      </Card>
    </>
  );
}
