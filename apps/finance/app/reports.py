from __future__ import annotations

import csv
import io
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException

from .db import get_pool


def parse_range(
    from_value: str | None,
    to_value: str | None,
    default_days: int = 90,
) -> tuple[datetime, datetime]:
    def parse(value: str, name: str) -> datetime:
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError as error:
            raise HTTPException(status_code=400, detail=f"{name} must be an ISO date") from error
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        # Prisma stores DateTime as timestamp without time zone (UTC).
        return parsed.astimezone(timezone.utc).replace(tzinfo=None)

    now = datetime.now(timezone.utc)
    to_date = parse(to_value, "to") if to_value else now
    from_date = parse(from_value, "from") if from_value else to_date - timedelta(days=default_days)
    if from_date > to_date:
        raise HTTPException(status_code=400, detail="from must be before to")
    if to_date - from_date > timedelta(days=366):
        raise HTTPException(status_code=400, detail="Date range cannot exceed 366 days")
    return from_date, to_date


def _number(value: Any) -> float:
    return round(float(value or 0), 2)


async def summary(organization_id: str, from_date: datetime, to_date: datetime) -> dict[str, Any]:
    pool = get_pool()
    async with pool.acquire() as connection:
        revenue = await connection.fetchval(
            """
            SELECT COALESCE(SUM(l."credit" - l."debit"), 0)
            FROM "JournalLine" l
            JOIN "JournalEntry" j ON j."id" = l."entryId"
            JOIN "Account" a ON a."id" = l."accountId"
            WHERE j."organizationId" = $1 AND j."status" = 'POSTED'
              AND a."type" = 'REVENUE' AND j."date" >= $2 AND j."date" <= $3
            """,
            organization_id,
            from_date,
            to_date,
        )
        expenses = await connection.fetchval(
            """
            SELECT COALESCE(SUM(l."debit" - l."credit"), 0)
            FROM "JournalLine" l
            JOIN "JournalEntry" j ON j."id" = l."entryId"
            JOIN "Account" a ON a."id" = l."accountId"
            WHERE j."organizationId" = $1 AND j."status" = 'POSTED'
              AND a."type" = 'EXPENSE' AND j."date" >= $2 AND j."date" <= $3
            """,
            organization_id,
            from_date,
            to_date,
        )
        purchases = await connection.fetchval(
            """
            SELECT COALESCE(SUM("total"), 0) FROM "PurchaseOrder"
            WHERE "organizationId" = $1 AND "status" <> 'CANCELLED'
              AND "orderDate" >= $2 AND "orderDate" <= $3
            """,
            organization_id,
            from_date,
            to_date,
        )
        sales = await connection.fetchval(
            """
            SELECT COALESCE(SUM("total"), 0) FROM "SalesOrder"
            WHERE "organizationId" = $1 AND "status" <> 'CANCELLED'
              AND "orderDate" >= $2 AND "orderDate" <= $3
            """,
            organization_id,
            from_date,
            to_date,
        )
        inventory_value = await connection.fetchval(
            'SELECT COALESCE(SUM("value"), 0) FROM "StockMovement" WHERE "organizationId" = $1',
            organization_id,
        )
        inventory_quantity = await connection.fetchval(
            'SELECT COALESCE(SUM("quantity"), 0) FROM "StockMovement" WHERE "organizationId" = $1',
            organization_id,
        )
        receivables = await connection.fetchval(
            """
            SELECT COALESCE(SUM("total" - "paidAmount"), 0) FROM "SalesInvoice"
            WHERE "organizationId" = $1 AND "status" IN ('ISSUED', 'PARTIALLY_PAID')
            """,
            organization_id,
        )
        payables = await connection.fetchval(
            """
            SELECT COALESCE(SUM("total" - "paidAmount"), 0) FROM "VendorInvoice"
            WHERE "organizationId" = $1 AND "status" IN ('MATCHED', 'PARTIALLY_PAID')
            """,
            organization_id,
        )
        journal_entries = await connection.fetchval(
            """
            SELECT COUNT(*) FROM "JournalEntry"
            WHERE "organizationId" = $1 AND "status" = 'POSTED' AND "date" >= $2 AND "date" <= $3
            """,
            organization_id,
            from_date,
            to_date,
        )
        imbalance = await connection.fetchval(
            """
            SELECT COALESCE(ABS(SUM(l."debit" - l."credit")), 0)
            FROM "JournalLine" l
            JOIN "JournalEntry" j ON j."id" = l."entryId"
            WHERE j."organizationId" = $1 AND j."status" = 'POSTED'
            """,
            organization_id,
        )

    revenue_value = _number(revenue)
    expense_value = _number(expenses)
    return {
        "organizationId": organization_id,
        "from": from_date.isoformat(),
        "to": to_date.isoformat(),
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "metrics": {
            "revenue": revenue_value,
            "expenses": expense_value,
            "netProfit": round(revenue_value - expense_value, 2),
            "purchases": _number(purchases),
            "sales": _number(sales),
            "inventoryValue": _number(inventory_value),
            "inventoryQuantity": round(float(inventory_quantity or 0), 3),
            "receivablesOutstanding": _number(receivables),
            "payablesOutstanding": _number(payables),
            "journalEntries": int(journal_entries or 0),
            "ledgerImbalance": _number(imbalance),
        },
        "definitions": {
            "revenue": "Posted journal movement on REVENUE accounts in range",
            "expenses": "Posted journal movement on EXPENSE accounts in range",
            "purchases": "Non-cancelled purchase orders dated in range",
            "sales": "Non-cancelled sales orders dated in range",
            "inventoryValue": "Signed stock movement value, all time",
            "receivablesOutstanding": "Issued or partially paid sales invoices",
            "payablesOutstanding": "Matched or partially paid vendor invoices",
        },
    }


async def financials(organization_id: str, from_date: datetime, to_date: datetime) -> dict[str, Any]:
    pool = get_pool()
    async with pool.acquire() as connection:
        rows = await connection.fetch(
            """
            WITH movement AS (
                SELECT l."accountId", l."debit", l."credit"
                FROM "JournalLine" l
                JOIN "JournalEntry" j ON j."id" = l."entryId"
                WHERE j."organizationId" = $1 AND j."status" = 'POSTED'
                  AND j."date" >= $2 AND j."date" <= $3
            )
            SELECT a."code", a."name", a."type",
                   COALESCE(SUM(m."debit"), 0) AS debit,
                   COALESCE(SUM(m."credit"), 0) AS credit
            FROM "Account" a
            LEFT JOIN movement m ON m."accountId" = a."id"
            WHERE a."organizationId" = $1
            GROUP BY a."code", a."name", a."type", a."id"
            ORDER BY a."code"
            """,
            organization_id,
            from_date,
            to_date,
        )

    trial_balance: list[dict[str, Any]] = []
    total_debit = 0.0
    total_credit = 0.0
    revenue = 0.0
    expenses = 0.0
    for row in rows:
        debit = _number(row["debit"])
        credit = _number(row["credit"])
        if debit == 0 and credit == 0:
            continue
        account_type = row["type"]
        balance = debit - credit if account_type in ("ASSET", "EXPENSE") else credit - debit
        if account_type == "REVENUE":
            revenue += credit - debit
        if account_type == "EXPENSE":
            expenses += debit - credit
        total_debit += debit
        total_credit += credit
        trial_balance.append(
            {
                "code": row["code"],
                "name": row["name"],
                "type": account_type,
                "debit": round(debit, 2),
                "credit": round(credit, 2),
                "balance": round(balance, 2),
            }
        )

    return {
        "organizationId": organization_id,
        "from": from_date.isoformat(),
        "to": to_date.isoformat(),
        "trialBalance": trial_balance,
        "totals": {
            "debit": round(total_debit, 2),
            "credit": round(total_credit, 2),
            "difference": round(total_debit - total_credit, 2),
            "balanced": abs(total_debit - total_credit) < 0.005,
        },
        "profitAndLoss": {
            "revenue": round(revenue, 2),
            "expenses": round(expenses, 2),
            "netProfit": round(revenue - expenses, 2),
        },
        "generatedAt": datetime.now(timezone.utc).isoformat(),
    }


async def inventory(organization_id: str) -> dict[str, Any]:
    pool = get_pool()
    async with pool.acquire() as connection:
        rows = await connection.fetch(
            """
            SELECT i."sku", i."name", i."unit", i."reorderLevel",
                   w."code" AS warehouse_code, w."name" AS warehouse_name,
                   SUM(m."quantity") AS quantity, SUM(m."value") AS value
            FROM "StockMovement" m
            JOIN "Item" i ON i."id" = m."itemId"
            JOIN "Warehouse" w ON w."id" = m."warehouseId"
            WHERE m."organizationId" = $1
            GROUP BY i."sku", i."name", i."unit", i."reorderLevel", w."code", w."name", i."id", w."id"
            ORDER BY i."name", w."name"
            """,
            organization_id,
        )
    items = []
    total_value = 0.0
    for row in rows:
        quantity = float(row["quantity"] or 0)
        value = _number(row["value"])
        average_cost = value / quantity if quantity > 0 else 0
        total_value += value
        items.append(
            {
                "sku": row["sku"],
                "name": row["name"],
                "unit": row["unit"],
                "warehouse": row["warehouse_name"],
                "warehouseCode": row["warehouse_code"],
                "quantity": round(quantity, 3),
                "value": value,
                "averageCost": round(average_cost, 2),
                "reorderLevel": row["reorderLevel"],
                "lowStock": quantity <= row["reorderLevel"],
            }
        )
    return {
        "organizationId": organization_id,
        "totalValue": round(total_value, 2),
        "items": items,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
    }


async def aging(organization_id: str) -> dict[str, Any]:
    buckets = ["current", "1-30", "31-60", "60+"]
    pool = get_pool()
    async with pool.acquire() as connection:
        receivable_rows = await connection.fetch(
            """
            SELECT CASE
                     WHEN "dueDate"::date >= CURRENT_DATE THEN 'current'
                     WHEN CURRENT_DATE - "dueDate"::date <= 30 THEN '1-30'
                     WHEN CURRENT_DATE - "dueDate"::date <= 60 THEN '31-60'
                     ELSE '60+'
                   END AS bucket,
                   SUM("total" - "paidAmount") AS amount
            FROM "SalesInvoice"
            WHERE "organizationId" = $1 AND "status" IN ('ISSUED', 'PARTIALLY_PAID')
            GROUP BY 1
            """,
            organization_id,
        )
        payable_rows = await connection.fetch(
            """
            SELECT CASE
                     WHEN "dueDate"::date >= CURRENT_DATE THEN 'current'
                     WHEN CURRENT_DATE - "dueDate"::date <= 30 THEN '1-30'
                     WHEN CURRENT_DATE - "dueDate"::date <= 60 THEN '31-60'
                     ELSE '60+'
                   END AS bucket,
                   SUM("total" - "paidAmount") AS amount
            FROM "VendorInvoice"
            WHERE "organizationId" = $1 AND "status" IN ('MATCHED', 'PARTIALLY_PAID')
            GROUP BY 1
            """,
            organization_id,
        )

    def as_buckets(rows: Any) -> dict[str, float]:
        result = {bucket: 0.0 for bucket in buckets}
        for row in rows:
            result[row["bucket"]] = _number(row["amount"])
        return result

    receivable = as_buckets(receivable_rows)
    payable = as_buckets(payable_rows)
    return {
        "organizationId": organization_id,
        "asOf": datetime.now(timezone.utc).date().isoformat(),
        "receivable": receivable,
        "payable": payable,
        "receivableTotal": round(sum(receivable.values()), 2),
        "payableTotal": round(sum(payable.values()), 2),
    }


async def journal_csv(organization_id: str, from_date: datetime, to_date: datetime) -> str:
    pool = get_pool()
    async with pool.acquire() as connection:
        rows = await connection.fetch(
            """
            SELECT j."number", j."date", j."memo", COALESCE(j."sourceType", '') AS source_type,
                   a."code", a."name", l."debit", l."credit"
            FROM "JournalLine" l
            JOIN "JournalEntry" j ON j."id" = l."entryId"
            JOIN "Account" a ON a."id" = l."accountId"
            WHERE j."organizationId" = $1 AND j."status" = 'POSTED'
              AND j."date" >= $2 AND j."date" <= $3
            ORDER BY j."date", j."number", a."code"
            """,
            organization_id,
            from_date,
            to_date,
        )
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(
        ["entryNumber", "date", "memo", "sourceType", "accountCode", "accountName", "debit", "credit", "currency"]
    )
    for row in rows:
        writer.writerow(
            [
                row["number"],
                row["date"].date().isoformat(),
                row["memo"],
                row["source_type"],
                row["code"],
                row["name"],
                f"{_number(row['debit']):.2f}",
                f"{_number(row['credit']):.2f}",
                "USD",
            ]
        )
    return output.getvalue()
