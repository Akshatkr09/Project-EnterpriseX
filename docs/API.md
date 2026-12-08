# EnterpriseX API

Base URL (local): `http://localhost:4000/api/v1`
Interactive docs: `http://localhost:4000/docs`
Machine-readable spec: `http://localhost:4000/api/v1/openapi.json` (also `apps/api/openapi.json`)

All endpoints are JSON unless noted. Money values are decimal strings; quantities are decimal
strings with up to three fractional digits. Lists return
`{ data: [...], meta: { page, pageSize, total, totalPages } }`.

## Authentication

```bash
# 1. Sign in. The response contains an access token and sets Set-Cookie: ex_refresh=...
curl -c cookies.txt -H 'Content-Type: application/json' \
  -d '{"email":"admin@enterprisex.dev","password":"Password123!"}' \
  http://localhost:4000/api/v1/auth/login

# 2. Call an endpoint
curl -H "Authorization: Bearer $TOKEN" http://localhost:4000/api/v1/dashboard

# 3. Rotate the refresh cookie and get a new access token
curl -b cookies.txt -c cookies.txt -X POST http://localhost:4000/api/v1/auth/refresh

# 4. Revoke the current refresh token
curl -b cookies.txt -X POST http://localhost:4000/api/v1/auth/logout
```

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| POST | `/auth/login` | public | Rate limited; returns access token + refresh cookie |
| POST | `/auth/refresh` | public (cookie) | Rotates and revokes the old token |
| POST | `/auth/logout` | public (cookie) | Revokes the presented token |
| GET | `/auth/me` | authenticated | User, role, permissions, organization |
| POST | `/auth/change-password` | authenticated | Revokes other sessions |

## Error format

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "Receipt would exceed ordered quantity",
    "details": [{ "poLineId": "...", "remaining": "6.000" }]
  },
  "requestId": "b6c0e7d4-..."
}
```

| Status | Code examples |
| --- | --- |
| 400 | `VALIDATION_ERROR` |
| 401 | `UNAUTHORIZED` |
| 403 | `FORBIDDEN`, `APPROVAL_LIMIT_EXCEEDED`, `SEGREGATION_OF_DUTIES` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT`, `UNBALANCED_JOURNAL`, `PERIOD_CLOSED`, `OVERPAYMENT` |
| 429 | `RATE_LIMITED` |
| 503 | `DEPENDENCY_UNAVAILABLE` (finance service or database down) |

Send `x-request-id` to correlate logs; the API echoes it on every response.

## Endpoints

### System and reference data

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health/live`, `/health/ready` | Probes (outside `/api/v1`) |
| GET | `/metrics` | Prometheus text (outside `/api/v1`) |
| GET | `/meta` | Organization, branches, warehouses, departments, vendors, items, accounts |
| GET | `/dashboard` | KPIs, six-month series, low stock, recent activity |

### Purchasing

| Method | Path | Purpose |
| --- | --- | --- |
| GET/POST | `/vendors` | List / create vendors |
| GET/PATCH | `/vendors/{id}` | Read / update a vendor |
| POST | `/purchase-orders` | Create a draft (optional `Idempotency-Key`) |
| GET | `/purchase-orders` | Filter by `status`, `vendorId`, `q` |
| GET/PATCH | `/purchase-orders/{id}` | Detail / edit a draft |
| POST | `/purchase-orders/{id}/submit` | Move to `PENDING_APPROVAL` |
| POST | `/purchase-orders/{id}/approve` | Approve within limit and scope |
| POST | `/purchase-orders/{id}/reject` | Return to draft with a note |
| POST | `/purchase-orders/{id}/cancel` | Cancel a draft |
| GET/POST | `/goods-receipts` | List / post a receipt |
| GET | `/goods-receipts/{id}` | Receipt detail |
| GET/POST | `/vendor-invoices` | List / three-way match and post |
| GET | `/vendor-invoices/{id}` | Invoice with payments and match result |

### Sales and inventory

| Method | Path | Purpose |
| --- | --- | --- |
| GET/POST | `/sales-orders` | List / create a draft |
| GET | `/sales-orders/{id}` | Detail with lines and invoice |
| POST | `/sales-orders/{id}/confirm` | Reserve stock, post COGS |
| POST | `/sales-orders/{id}/invoice` | Issue the sales invoice |
| POST | `/sales-orders/{id}/cancel` | Cancel a draft |
| GET | `/sales-invoices`, `/sales-invoices/{id}` | AR documents |
| GET | `/inventory/balances` | Derived on-hand by item/warehouse |
| GET | `/inventory/movements` | Signed stock ledger |
| POST | `/inventory/adjustments` | Adjust stock + balancing journal |
| GET/POST | `/items`; PATCH `/items/{id}` | Item master |

### Payments and finance

| Method | Path | Purpose |
| --- | --- | --- |
| GET/POST | `/payments` | List / apply a payment |
| GET | `/payments/{id}` | Payment detail |
| GET/POST | `/finance/accounts` | Chart of accounts |
| GET/POST | `/finance/journal-entries` | List / post a balanced entry |
| GET | `/finance/journal-entries/{id}` | Entry with lines |
| GET/PATCH | `/finance/fiscal-periods` | List / open or close periods |

### Approvals, reports, audit

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/approvals?status=PENDING` | Approval queue |
| POST | `/approvals/{id}/approve` or `/reject` | Decide the underlying document |
| GET | `/reports/summary`, `/financials`, `/inventory`, `/aging` | FastAPI-backed reports |
| GET | `/reports/export/journal.csv` | Streamed CSV |
| GET | `/audit` | Append-only audit trail |
| GET | `/incidents/diagnostics` | Consistency sweep for ledger, invoices, stock and workflows |

### Integrations

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/integrations/jobs` | Job queue |
| POST | `/integrations/jobs/{id}/retry` | Retry a failed job |
| POST | `/integrations/notifications` | Queue an email |
| POST | `/integrations/vendors/{id}/verify` | Queue vendor verification |
| GET | `/integrations/accounting/export` | Accounting CSV |
| POST | `/integrations/accounting/import-accounts` | Import accounts CSV |
| GET/POST | `/documents`; GET `/documents/{id}/download` | Attachments |
| POST | `/webhooks/payment-events` | HMAC-signed provider event |

Webhook signature:

```text
signature = "sha256=" + hex(HMAC_SHA256(WEBHOOK_SECRET, raw_request_body))
header    = x-webhook-signature
```

Duplicate `eventId` values return `200 { "received": true, "duplicate": true }`. Unknown events
and bad signatures return `400`/`401` without touching the ledger.

## Worked example: procure to pay

```bash
API=http://localhost:4000/api/v1
TOKEN=$(curl -s -H 'Content-Type: application/json' \
  -d '{"email":"procurement@enterprisex.dev","password":"Password123!"}' \
  "$API/auth/login" | jq -r .accessToken)
AUTH="Authorization: Bearer $TOKEN"
META=$(curl -s -H "$AUTH" "$API/meta")
VENDOR=$(echo "$META" | jq -r '.vendors[0].id')
WAREHOUSE=$(echo "$META" | jq -r '.warehouses[0].id')
ITEM=$(echo "$META" | jq -r '.items[0].id')

PO=$(curl -s -H "$AUTH" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: demo-po-1" \
  -d "{\"vendorId\":\"$VENDOR\",\"warehouseId\":\"$WAREHOUSE\",\"lines\":[{\"itemId\":\"$ITEM\",\"quantity\":10,\"unitPrice\":250,\"taxRate\":18}]}" \
  "$API/purchase-orders")
PO_ID=$(echo "$PO" | jq -r .id)

curl -s -H "$AUTH" -X POST "$API/purchase-orders/$PO_ID/submit"

# Approve as manager@enterprisex.dev (limit 500,000). Requesters cannot approve
# their own documents, so use a different account for submit and approve.
```

The Postman collection wires these ids and the role-specific tokens for you; run
**Auth → Login**, **System → Reference data**, then any folder in order.
