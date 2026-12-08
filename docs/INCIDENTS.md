# Incident simulation and recovery runbook

The diagnostics endpoint performs a read-only sweep and returns actionable findings:

```bash
TOKEN=$(curl -s -H 'Content-Type: application/json' \
  -d '{"email":"manager@enterprisex.dev","password":"Password123!"}' \
  http://localhost:4000/api/v1/auth/login | jq -r .accessToken)

curl -s -H "Authorization: Bearer $TOKEN" \
  http://localhost:4000/api/v1/incidents/diagnostics | jq
```

Response shape:

```json
{
  "generatedAt": "2026-12-08T04:00:00.000Z",
  "organizationId": "org_...",
  "status": "ATTENTION_REQUIRED",
  "summary": { "checks": 10, "warnings": 1, "incidents": 1 },
  "checks": [
    {
      "key": "received_not_invoiced",
      "label": "Received orders without an invoice",
      "status": "WARN",
      "count": 1,
      "description": "Fully received purchase orders should be matched to a vendor invoice so GRNI clears.",
      "samples": [{ "id": "po_...", "number": "PO-2026-00007", "total": "1000.00" }]
    }
  ]
}
```

Access requires `audit:read` (ADMIN, MANAGER, FINANCE). The endpoint never writes, so it is safe to
poll from monitoring.

## Checks and first response

| Check | Meaning | Safe response |
| --- | --- | --- |
| `unbalanced_journals` | Debits ≠ credits on a posted entry | Stop posting, identify the entry, reverse it with a new balanced entry; never edit a posted entry. |
| `duplicate_invoices` | Same vendor + vendor reference posted twice | The unique key blocks new duplicates; for legacy rows, reverse the later invoice and its payment, then re-run diagnostics. |
| `invoice_totals` | Invoice header ≠ subtotal + tax or lines ≠ subtotal | Quarantine the invoice, recompute from the PO/receipt, reverse and repost through the normal service. |
| `negative_stock` | More issued than received for an item/warehouse | Freeze the warehouse, count physical stock, post a documented adjustment; investigate the issuing order. |
| `stock_valuation` | Inventory account 1200 ≠ signed stock ledger value | Usually a receipt/issue posted outside the transaction. Reconcile per movement, post one correcting journal, and add the missing transaction path. |
| `over_receipts` | Received quantity > ordered quantity | API prevents this; imported data needs a credit/reversal through receiving, not a SQL edit. |
| `received_not_invoiced` | Fully received PO with no vendor invoice | Normal while awaiting the bill; chase procurement. If permanent, reverse the receipt or raise the invoice. |
| `confirmed_not_invoiced` | Confirmed SO with no invoice | COGS is already posted. Issue the invoice or cancel/credit the order; do not delete rows. |
| `failed_jobs` | Integration job exhausted retries | Inspect the job payload, fix the downstream issue, then `POST /integrations/jobs/:id/retry`. |
| `stale_approvals` | Pending approval older than 3 days | Escalate to a manager within the limit; reject with a note if no longer needed. |

## Drill 1 — duplicate posting is rejected

```bash
# Post the same payment twice with different Idempotency-Key values.
curl -i -H "$AUTH" -H 'Content-Type: application/json' -H "Idempotency-Key: drill-a" \
  -d '{"invoiceType":"PURCHASE","invoiceId":"'$INVOICE'","amount":100}' \
  $API/payments
# second call returns 409 CONFLICT / OVERPAYMENT
```

Repeating the **same** `Idempotency-Key` returns `200`/`201` with the original body and
`Idempotent-Replay: true`; it does not create a second payment.

## Drill 2 — over-receipt and partial receipt

1. Approve a PO with quantity 10.
2. Receive 7 → PO becomes `PARTIALLY_RECEIVED`, stock +7.
3. Receive 4 → `409 CONFLICT`; no stock movement, no journal, PO unchanged.
4. Receive the remaining 3 → `RECEIVED`.

Verify atomicity:

```sql
SELECT COUNT(*) FROM "StockMovement" WHERE "refId" = '<receipt-id>';
SELECT status FROM "PurchaseOrder" WHERE id = '<po-id>';
```

## Drill 3 — unbalanced journal is refused

```bash
curl -i -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"date":"2026-12-08","memo":"drill","lines":[
        {"accountCode":"1000","debit":100},
        {"accountCode":"3000","credit":90}]}' \
  $API/finance/journal-entries
```

Expected `400 UNBALANCED_JOURNAL`; no `JournalEntry` row is created. The FastAPI
`POST /api/v1/finance/validate-journal` endpoint performs the same validation independently.

## Drill 4 — partial workflow is visible and recoverable

1. Receive a PO but do not create the vendor invoice.
2. `GET /incidents/diagnostics` reports `received_not_invoiced` with the PO number.
3. Create the matching invoice (`POST /vendor-invoices`); diagnostics returns to `OK` for that
   check, and GRNI is cleared to Accounts Payable.

## Drill 5 — failure mid-transaction leaves no partial state

Create a receipt with two lines where the second exceeds the remaining quantity. The service runs
inside one Prisma transaction: the first line's stock movement and the journal are rolled back when
the second line fails.

```bash
before=$(psql "$DATABASE_URL" -tAc 'SELECT COUNT(*) FROM "StockMovement"')
curl -i -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"poId":"<po>","lines":[{"poLineId":"<line1>","quantity":1},{"poLineId":"<line2>","quantity":999999}]}' \
  $API/goods-receipts      # 409
after=$(psql "$DATABASE_URL" -tAc 'SELECT COUNT(*) FROM "StockMovement"')
test "$before" = "$after" && echo "atomic: no partial movements"
```

## Drill 6 — corrupted legacy data (demonstration only)

On a disposable database, inject an imbalance and confirm detection:

```sql
UPDATE "JournalLine" SET debit = debit + 5
WHERE id = (SELECT id FROM "JournalLine" ORDER BY id LIMIT 1);
```

`GET /incidents/diagnostics` now reports `unbalanced_journals`. Repair by deleting the test entry
and reposting it through the API; never leave manual SQL changes in a real ledger.

## Failed job recovery

```bash
curl -s -H "$AUTH" "$API/integrations/jobs?status=FAILED" | jq '.data[].id'
curl -i -H "$AUTH" -X POST "$API/integrations/jobs/<job-id>/retry"
```

Retries increment `attempts`; the job returns to `QUEUED` and the worker processes it again.
