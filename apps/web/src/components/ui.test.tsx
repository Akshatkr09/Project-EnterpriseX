import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Badge, DataTable, EmptyState } from "@/components/ui";

type Row = { id: string; name: string; total: number };

describe("shared UI", () => {
  it("renders readable status labels", () => {
    render(<Badge value="PARTIALLY_PAID" />);
    expect(screen.getByText("Partially paid")).toBeInTheDocument();
  });

  it("renders table rows from column definitions", () => {
    const rows: Row[] = [
      { id: "1", name: "Acme Supplies", total: 1200 },
      { id: "2", name: "Globex Office", total: 300 },
    ];
    render(
      <DataTable
        rows={rows}
        keyOf={(row) => row.id}
        columns={[
          { header: "Vendor", cell: (row) => row.name },
          { header: "Total", cell: (row) => row.total },
        ]}
      />,
    );
    expect(screen.getByText("Acme Supplies")).toBeInTheDocument();
    expect(screen.getByText("Globex Office")).toBeInTheDocument();
    expect(screen.getByText("Vendor")).toBeInTheDocument();
  });

  it("falls back to an empty state when there are no rows", () => {
    render(<DataTable rows={[]} columns={[]} empty={<EmptyState title="Nothing here" />} />);
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
  });
});
