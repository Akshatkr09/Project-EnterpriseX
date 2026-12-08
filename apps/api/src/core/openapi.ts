/**
 * Hand-maintained OpenAPI 3.0 document. It is the contract published at
 * /api/v1/openapi.json and rendered by Swagger UI at /docs. Run
 * `npm run openapi` after changing routes so openapi.json stays in sync.
 */

const errorResponse = {
  description: "Error response",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/Error" },
    },
  },
};

const pageParams = [
  { name: "page", in: "query", schema: { type: "integer", minimum: 1, default: 1 } },
  { name: "pageSize", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
];

const idParam = {
  name: "id",
  in: "path",
  required: true,
  schema: { type: "string" },
};

function list(description: string, schemaRef: string) {
  return {
    description,
    content: {
      "application/json": {
        schema: {
          type: "object",
          properties: {
            data: { type: "array", items: { $ref: schemaRef } },
            meta: { $ref: "#/components/schemas/PaginationMeta" },
          },
        },
      },
    },
  };
}

function ok(description: string, schemaRef?: string) {
  return {
    description,
    ...(schemaRef
      ? { content: { "application/json": { schema: { $ref: schemaRef } } } }
      : {}),
  };
}

const secured = [{ bearerAuth: [] }];

function operation(
  tag: string,
  summary: string,
  options: {
    security?: boolean;
    parameters?: unknown[];
    body?: unknown;
    responses?: Record<string, unknown>;
  } = {},
) {
  return {
    tags: [tag],
    summary,
    ...(options.security === false ? { security: [] } : { security: secured }),
    ...(options.parameters ? { parameters: options.parameters } : {}),
    ...(options.body
      ? {
          requestBody: {
            required: true,
            content: { "application/json": { schema: options.body } },
          },
        }
      : {}),
    responses: options.responses ?? {
      200: { description: "Success" },
      400: errorResponse,
      401: errorResponse,
      403: errorResponse,
    },
  };
}

export const openApiDocument = {
  openapi: "3.0.3",
  info: {
    title: "EnterpriseX ERP API",
    version: "1.0.0",
    description:
      "Enterprise resource planning API covering authentication, procurement, sales, inventory, " +
      "double-entry finance, approvals, reporting, audit and integrations. All money amounts are " +
      "decimal strings, all quantities are decimal strings with three fractional digits.",
  },
  servers: [
    { url: "http://localhost:4000/api/v1", description: "Local development" },
    { url: "https://api.example.com/api/v1", description: "Production (replace host)" },
  ],
  tags: [
    { name: "Auth" },
    { name: "Purchasing" },
    { name: "Sales" },
    { name: "Inventory" },
    { name: "Invoices" },
    { name: "Payments" },
    { name: "Finance" },
    { name: "Approvals" },
    { name: "Reports" },
    { name: "Integrations" },
    { name: "System" },
  ],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      refreshCookie: { type: "apiKey", in: "cookie", name: "ex_refresh" },
    },
    schemas: {
      Error: {
        type: "object",
        required: ["error"],
        properties: {
          error: {
            type: "object",
            required: ["code", "message"],
            properties: {
              code: { type: "string", example: "VALIDATION_ERROR" },
              message: { type: "string" },
              details: {},
            },
          },
          requestId: { type: "string" },
        },
      },
      PaginationMeta: {
        type: "object",
        properties: {
          page: { type: "integer" },
          pageSize: { type: "integer" },
          total: { type: "integer" },
          totalPages: { type: "integer" },
        },
      },
      LoginRequest: {
        type: "object",
        required: ["email", "password"],
        properties: {
          email: { type: "string", format: "email" },
          password: { type: "string", minLength: 8 },
        },
      },
      LoginResponse: {
        type: "object",
        properties: {
          accessToken: { type: "string" },
          user: { $ref: "#/components/schemas/User" },
        },
      },
      User: {
        type: "object",
        properties: {
          id: { type: "string" },
          email: { type: "string" },
          name: { type: "string" },
          role: { type: "string", enum: ["ADMIN", "MANAGER", "PROCUREMENT", "WAREHOUSE", "SALES", "FINANCE"] },
          permissions: { type: "array", items: { type: "string" } },
        },
      },
      Vendor: {
        type: "object",
        properties: {
          id: { type: "string" },
          code: { type: "string" },
          name: { type: "string" },
          email: { type: "string", nullable: true },
          phone: { type: "string", nullable: true },
          taxId: { type: "string", nullable: true },
          address: { type: "string", nullable: true },
          isActive: { type: "boolean" },
        },
      },
      VendorInput: {
        type: "object",
        required: ["code", "name"],
        properties: {
          code: { type: "string", pattern: "^[A-Za-z0-9-]+$" },
          name: { type: "string", minLength: 2 },
          email: { type: "string", format: "email" },
          phone: { type: "string" },
          taxId: { type: "string" },
          address: { type: "string" },
        },
      },
      Item: {
        type: "object",
        properties: {
          id: { type: "string" },
          sku: { type: "string" },
          name: { type: "string" },
          unit: { type: "string" },
          standardCost: { type: "string" },
          salePrice: { type: "string" },
          reorderLevel: { type: "integer" },
          isActive: { type: "boolean" },
        },
      },
      DocumentLineInput: {
        type: "object",
        required: ["itemId", "quantity", "unitPrice"],
        properties: {
          itemId: { type: "string" },
          quantity: { type: "number", exclusiveMinimum: 0, example: 10 },
          unitPrice: { type: "number", minimum: 0, example: 100 },
          taxRate: { type: "number", minimum: 0, maximum: 100, default: 0 },
        },
      },
      PurchaseOrderInput: {
        type: "object",
        required: ["vendorId", "warehouseId", "lines"],
        properties: {
          vendorId: { type: "string" },
          warehouseId: { type: "string" },
          expectedDate: { type: "string", format: "date", nullable: true },
          notes: { type: "string", maxLength: 1000, nullable: true },
          lines: { type: "array", minItems: 1, maxItems: 100, items: { $ref: "#/components/schemas/DocumentLineInput" } },
        },
      },
      PurchaseOrder: {
        type: "object",
        properties: {
          id: { type: "string" },
          number: { type: "string", example: "PO-2026-00001" },
          status: {
            type: "string",
            enum: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"],
          },
          subtotal: { type: "string" },
          taxTotal: { type: "string" },
          total: { type: "string" },
          vendor: { $ref: "#/components/schemas/Vendor" },
          lines: { type: "array", items: { type: "object" } },
        },
      },
      GoodsReceiptInput: {
        type: "object",
        required: ["poId", "lines"],
        properties: {
          poId: { type: "string" },
          warehouseId: { type: "string" },
          notes: { type: "string", maxLength: 1000 },
          lines: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              required: ["poLineId", "quantity"],
              properties: {
                poLineId: { type: "string" },
                quantity: { type: "number", exclusiveMinimum: 0 },
              },
            },
          },
        },
      },
      VendorInvoiceInput: {
        type: "object",
        required: ["poId", "vendorRef", "invoiceDate", "dueDate"],
        properties: {
          poId: { type: "string" },
          vendorRef: { type: "string", minLength: 2, maxLength: 100 },
          invoiceDate: { type: "string", format: "date" },
          dueDate: { type: "string", format: "date" },
          notes: { type: "string", maxLength: 1000 },
          lines: {
            type: "array",
            items: {
              type: "object",
              properties: {
                poLineId: { type: "string" },
                quantity: { type: "number" },
                unitPrice: { type: "number" },
              },
            },
          },
        },
      },
      SalesOrderInput: {
        type: "object",
        required: ["warehouseId", "customerName", "lines"],
        properties: {
          warehouseId: { type: "string" },
          customerName: { type: "string", minLength: 2, maxLength: 200 },
          customerEmail: { type: "string", format: "email", nullable: true },
          lines: { type: "array", minItems: 1, maxItems: 100, items: { $ref: "#/components/schemas/DocumentLineInput" } },
        },
      },
      SalesOrder: {
        type: "object",
        properties: {
          id: { type: "string" },
          number: { type: "string", example: "SO-2026-00001" },
          status: { type: "string", enum: ["DRAFT", "CONFIRMED", "INVOICED", "CANCELLED"] },
          customerName: { type: "string" },
          subtotal: { type: "string" },
          taxTotal: { type: "string" },
          total: { type: "string" },
        },
      },
      PaymentInput: {
        type: "object",
        required: ["invoiceType", "invoiceId", "amount"],
        properties: {
          invoiceType: { type: "string", enum: ["PURCHASE", "SALES"] },
          invoiceId: { type: "string" },
          amount: { type: "number", exclusiveMinimum: 0 },
          method: { type: "string", enum: ["BANK_TRANSFER", "CARD", "CASH", "OTHER"], default: "BANK_TRANSFER" },
          reference: { type: "string", maxLength: 100 },
          notes: { type: "string", maxLength: 500 },
          paymentDate: { type: "string", format: "date" },
        },
      },
      JournalInput: {
        type: "object",
        required: ["date", "memo", "lines"],
        properties: {
          date: { type: "string", format: "date" },
          memo: { type: "string", minLength: 3, maxLength: 300 },
          lines: {
            type: "array",
            minItems: 2,
            items: {
              type: "object",
              required: ["accountCode"],
              properties: {
                accountCode: { type: "string", example: "1000" },
                debit: { type: "number", minimum: 0 },
                credit: { type: "number", minimum: 0 },
                description: { type: "string" },
              },
            },
          },
        },
      },
      WebhookEvent: {
        type: "object",
        required: ["eventId", "type", "invoiceId", "amount"],
        properties: {
          eventId: { type: "string" },
          type: { type: "string", enum: ["payment.succeeded"] },
          invoiceId: { type: "string" },
          amount: { type: "number", exclusiveMinimum: 0 },
          reference: { type: "string" },
        },
      },
    },
  },
  paths: {
    "/health/live": {
      get: operation("System", "Liveness probe", { security: false, responses: { 200: { description: "Alive" } } }),
    },
    "/health/ready": {
      get: operation("System", "Readiness probe including database", {
        security: false,
        responses: { 200: { description: "Ready" }, 503: errorResponse },
      }),
    },
    "/auth/login": {
      post: operation("Auth", "Sign in and receive an access token; refresh token is set as an httpOnly cookie", {
        security: false,
        body: { $ref: "#/components/schemas/LoginRequest" },
        responses: {
          200: ok("Signed in", "#/components/schemas/LoginResponse"),
          401: errorResponse,
          429: errorResponse,
        },
      }),
    },
    "/auth/refresh": {
      post: operation("Auth", "Rotate the refresh cookie and issue a new access token", {
        security: false,
        responses: { 200: ok("Refreshed", "#/components/schemas/LoginResponse"), 401: errorResponse },
      }),
    },
    "/auth/logout": {
      post: operation("Auth", "Revoke the current refresh token", {
        security: false,
        responses: { 200: ok("Signed out") },
      }),
    },
    "/auth/me": {
      get: operation("Auth", "Current user, permissions and organization", {
        responses: { 200: ok("Current user"), 401: errorResponse },
      }),
    },
    "/auth/change-password": {
      post: operation("Auth", "Change password and revoke other sessions", {
        body: {
          type: "object",
          required: ["currentPassword", "newPassword"],
          properties: {
            currentPassword: { type: "string" },
            newPassword: { type: "string", minLength: 10 },
          },
        },
        responses: { 200: ok("Password changed"), 400: errorResponse, 401: errorResponse },
      }),
    },
    "/meta": {
      get: operation("System", "Reference data for forms: branches, warehouses, vendors, items, users", {
        responses: { 200: ok("Reference data") },
      }),
    },
    "/dashboard": {
      get: operation("System", "Dashboard KPIs, six-month series, low-stock items and recent activity", {
        responses: { 200: ok("Dashboard") },
      }),
    },
    "/vendors": {
      get: operation("Purchasing", "List vendors", { parameters: [...pageParams, { name: "q", in: "query", schema: { type: "string" } }], responses: { 200: list("Vendor page", "#/components/schemas/Vendor") } }),
      post: operation("Purchasing", "Create a vendor", { body: { $ref: "#/components/schemas/VendorInput" }, responses: { 201: ok("Created", "#/components/schemas/Vendor"), 400: errorResponse, 403: errorResponse, 409: errorResponse } }),
    },
    "/vendors/{id}": {
      get: operation("Purchasing", "Get a vendor", { parameters: [idParam], responses: { 200: ok("Vendor", "#/components/schemas/Vendor"), 404: errorResponse } }),
      patch: operation("Purchasing", "Update a vendor", { parameters: [idParam], body: { $ref: "#/components/schemas/VendorInput" }, responses: { 200: ok("Updated", "#/components/schemas/Vendor"), 404: errorResponse } }),
    },
    "/items": {
      get: operation("Inventory", "List items", { parameters: pageParams, responses: { 200: list("Item page", "#/components/schemas/Item") } }),
      post: operation("Inventory", "Create an item", {
        body: {
          type: "object",
          required: ["sku", "name", "standardCost", "salePrice"],
          properties: {
            sku: { type: "string" },
            name: { type: "string" },
            unit: { type: "string", default: "unit" },
            standardCost: { type: "number", minimum: 0 },
            salePrice: { type: "number", minimum: 0 },
            reorderLevel: { type: "integer", minimum: 0 },
          },
        },
        responses: { 201: ok("Created", "#/components/schemas/Item"), 409: errorResponse },
      }),
    },
    "/items/{id}": {
      patch: operation("Inventory", "Update an item", { parameters: [idParam], body: { type: "object" }, responses: { 200: ok("Updated", "#/components/schemas/Item"), 404: errorResponse } }),
    },
    "/purchase-orders": {
      get: operation("Purchasing", "List purchase orders", {
        parameters: [...pageParams, { name: "status", in: "query", schema: { type: "string" } }, { name: "vendorId", in: "query", schema: { type: "string" } }, { name: "q", in: "query", schema: { type: "string" } }],
        responses: { 200: list("Purchase order page", "#/components/schemas/PurchaseOrder") },
      }),
      post: operation("Purchasing", "Create a draft purchase order (supports Idempotency-Key)", {
        body: { $ref: "#/components/schemas/PurchaseOrderInput" },
        responses: { 201: ok("Created", "#/components/schemas/PurchaseOrder"), 400: errorResponse, 403: errorResponse, 404: errorResponse },
      }),
    },
    "/purchase-orders/{id}": {
      get: operation("Purchasing", "Get a purchase order with lines, receipts and invoices", { parameters: [idParam], responses: { 200: ok("Purchase order", "#/components/schemas/PurchaseOrder"), 404: errorResponse } }),
      patch: operation("Purchasing", "Update a draft purchase order", { parameters: [idParam], body: { $ref: "#/components/schemas/PurchaseOrderInput" }, responses: { 200: ok("Updated", "#/components/schemas/PurchaseOrder"), 409: errorResponse } }),
    },
    "/purchase-orders/{id}/submit": {
      post: operation("Purchasing", "Submit a draft for approval", { parameters: [idParam], responses: { 200: ok("Pending approval", "#/components/schemas/PurchaseOrder"), 409: errorResponse } }),
    },
    "/purchase-orders/{id}/approve": {
      post: operation("Purchasing", "Approve a pending purchase order (limit, scope and segregation of duties enforced)", { parameters: [idParam], responses: { 200: ok("Approved", "#/components/schemas/PurchaseOrder"), 403: errorResponse, 409: errorResponse } }),
    },
    "/purchase-orders/{id}/reject": {
      post: operation("Purchasing", "Reject a pending purchase order and return it to draft", { parameters: [idParam], responses: { 200: ok("Rejected", "#/components/schemas/PurchaseOrder"), 403: errorResponse } }),
    },
    "/purchase-orders/{id}/cancel": {
      post: operation("Purchasing", "Cancel a draft purchase order", { parameters: [idParam], responses: { 200: ok("Cancelled", "#/components/schemas/PurchaseOrder"), 409: errorResponse } }),
    },
    "/goods-receipts": {
      get: operation("Purchasing", "List goods receipts", { parameters: [...pageParams, { name: "poId", in: "query", schema: { type: "string" } }], responses: { 200: ok("Receipt page") } }),
      post: operation("Purchasing", "Post a goods receipt; updates stock and GRNI in one transaction", {
        body: { $ref: "#/components/schemas/GoodsReceiptInput" },
        responses: { 201: ok("Posted"), 400: errorResponse, 409: errorResponse },
      }),
    },
    "/goods-receipts/{id}": {
      get: operation("Purchasing", "Get a goods receipt", { parameters: [idParam], responses: { 200: ok("Receipt"), 404: errorResponse } }),
    },
    "/vendor-invoices": {
      get: operation("Invoices", "List vendor invoices", { parameters: pageParams, responses: { 200: ok("Vendor invoice page") } }),
      post: operation("Invoices", "Three-way match a vendor invoice against ordered and received quantities, then post it", {
        body: { $ref: "#/components/schemas/VendorInvoiceInput" },
        responses: { 201: ok("Matched and posted"), 400: errorResponse, 409: errorResponse },
      }),
    },
    "/vendor-invoices/{id}": {
      get: operation("Invoices", "Get a vendor invoice with payments", { parameters: [idParam], responses: { 200: ok("Vendor invoice"), 404: errorResponse } }),
    },
    "/sales-invoices": {
      get: operation("Invoices", "List sales invoices", { parameters: pageParams, responses: { 200: ok("Sales invoice page") } }),
    },
    "/sales-invoices/{id}": {
      get: operation("Invoices", "Get a sales invoice with payments", { parameters: [idParam], responses: { 200: ok("Sales invoice"), 404: errorResponse } }),
    },
    "/sales-orders": {
      get: operation("Sales", "List sales orders", {
        parameters: [...pageParams, { name: "status", in: "query", schema: { type: "string" } }, { name: "q", in: "query", schema: { type: "string" } }],
        responses: { 200: list("Sales order page", "#/components/schemas/SalesOrder") },
      }),
      post: operation("Sales", "Create a draft sales order (supports Idempotency-Key)", {
        body: { $ref: "#/components/schemas/SalesOrderInput" },
        responses: { 201: ok("Created", "#/components/schemas/SalesOrder"), 400: errorResponse },
      }),
    },
    "/sales-orders/{id}": {
      get: operation("Sales", "Get a sales order", { parameters: [idParam], responses: { 200: ok("Sales order", "#/components/schemas/SalesOrder"), 404: errorResponse } }),
    },
    "/sales-orders/{id}/confirm": {
      post: operation("Sales", "Confirm a draft order, reserve stock and post COGS", { parameters: [idParam], responses: { 200: ok("Confirmed", "#/components/schemas/SalesOrder"), 409: errorResponse } }),
    },
    "/sales-orders/{id}/invoice": {
      post: operation("Sales", "Issue a sales invoice for a confirmed order", {
        parameters: [idParam],
        body: {
          type: "object",
          properties: { invoiceDate: { type: "string", format: "date" }, dueDate: { type: "string", format: "date" } },
        },
        responses: { 201: ok("Invoice issued"), 409: errorResponse },
      }),
    },
    "/sales-orders/{id}/cancel": {
      post: operation("Sales", "Cancel a draft sales order", { parameters: [idParam], responses: { 200: ok("Cancelled", "#/components/schemas/SalesOrder"), 409: errorResponse } }),
    },
    "/payments": {
      get: operation("Payments", "List payments", {
        parameters: [...pageParams, { name: "direction", in: "query", schema: { type: "string", enum: ["INBOUND", "OUTBOUND"] } }],
        responses: { 200: ok("Payment page") },
      }),
      post: operation("Payments", "Apply a payment to a vendor or sales invoice (supports Idempotency-Key)", {
        body: { $ref: "#/components/schemas/PaymentInput" },
        responses: { 201: ok("Payment posted"), 409: errorResponse },
      }),
    },
    "/payments/{id}": {
      get: operation("Payments", "Get a payment", { parameters: [idParam], responses: { 200: ok("Payment"), 404: errorResponse } }),
    },
    "/inventory/balances": {
      get: operation("Inventory", "Derived stock balances by item and warehouse", {
        parameters: [...pageParams, { name: "q", in: "query", schema: { type: "string" } }, { name: "warehouseId", in: "query", schema: { type: "string" } }],
        responses: { 200: ok("Balances") },
      }),
    },
    "/inventory/movements": {
      get: operation("Inventory", "Signed stock ledger", { parameters: pageParams, responses: { 200: ok("Movements") } }),
    },
    "/inventory/adjustments": {
      post: operation("Inventory", "Post a stock adjustment and balancing journal", {
        body: {
          type: "object",
          required: ["itemId", "warehouseId", "quantity", "reason"],
          properties: {
            itemId: { type: "string" },
            warehouseId: { type: "string" },
            quantity: { type: "number", description: "Positive increases stock, negative writes it down" },
            unitCost: { type: "number", minimum: 0 },
            reason: { type: "string", minLength: 3, maxLength: 300 },
          },
        },
        responses: { 201: ok("Adjustment posted"), 400: errorResponse },
      }),
    },
    "/finance/accounts": {
      get: operation("Finance", "Chart of accounts", { responses: { 200: ok("Accounts") } }),
      post: operation("Finance", "Create an account", { body: { type: "object" }, responses: { 201: ok("Created") } }),
    },
    "/finance/journal-entries": {
      get: operation("Finance", "List journal entries", { parameters: pageParams, responses: { 200: ok("Journal page") } }),
      post: operation("Finance", "Post a balanced journal entry", { body: { $ref: "#/components/schemas/JournalInput" }, responses: { 201: ok("Posted"), 400: errorResponse } }),
    },
    "/finance/journal-entries/{id}": {
      get: operation("Finance", "Get a journal entry", { parameters: [idParam], responses: { 200: ok("Journal entry"), 404: errorResponse } }),
    },
    "/finance/fiscal-periods": {
      get: operation("Finance", "List fiscal periods", { responses: { 200: ok("Fiscal periods") } }),
    },
    "/finance/fiscal-periods/{id}": {
      patch: operation("Finance", "Open or close a fiscal period", { parameters: [idParam], body: { type: "object" }, responses: { 200: ok("Updated") } }),
    },
    "/approvals": {
      get: operation("Approvals", "List approval requests", {
        parameters: [...pageParams, { name: "status", in: "query", schema: { type: "string", enum: ["PENDING", "APPROVED", "REJECTED", "ALL"] } }],
        responses: { 200: ok("Approval page") },
      }),
    },
    "/approvals/{id}/approve": {
      post: operation("Approvals", "Approve the underlying document", { parameters: [idParam], responses: { 200: ok("Approved"), 403: errorResponse } }),
    },
    "/approvals/{id}/reject": {
      post: operation("Approvals", "Reject the underlying document", { parameters: [idParam], responses: { 200: ok("Rejected"), 403: errorResponse } }),
    },
    "/reports/summary": {
      get: operation("Reports", "Financial and operational summary served by the FastAPI reporting service", {
        parameters: [
          { name: "from", in: "query", schema: { type: "string", format: "date" } },
          { name: "to", in: "query", schema: { type: "string", format: "date" } },
        ],
        responses: { 200: ok("Summary"), 503: errorResponse },
      }),
    },
    "/reports/financials": {
      get: operation("Reports", "Trial balance and profit and loss", { responses: { 200: ok("Financials"), 503: errorResponse } }),
    },
    "/reports/inventory": {
      get: operation("Reports", "Inventory valuation", { responses: { 200: ok("Inventory report"), 503: errorResponse } }),
    },
    "/reports/aging": {
      get: operation("Reports", "Receivable and payable ageing buckets", { responses: { 200: ok("Aging report"), 503: errorResponse } }),
    },
    "/reports/export/journal.csv": {
      get: operation("Reports", "Download the journal as CSV", {
        parameters: [
          { name: "from", in: "query", schema: { type: "string", format: "date" } },
          { name: "to", in: "query", schema: { type: "string", format: "date" } },
        ],
        responses: {
          200: { description: "CSV file", content: { "text/csv": { schema: { type: "string" } } } },
          503: errorResponse,
        },
      }),
    },
    "/audit": {
      get: operation("System", "Append-only audit trail", {
        parameters: [...pageParams, { name: "entityType", in: "query", schema: { type: "string" } }, { name: "action", in: "query", schema: { type: "string" } }],
        responses: { 200: ok("Audit page") },
      }),
    },
    "/incidents/diagnostics": {
      get: operation("System", "Consistency sweep for ledger, invoices, stock, workflow and jobs", {
        responses: { 200: ok("Diagnostics"), 403: errorResponse },
      }),
    },
    "/integrations/jobs": {
      get: operation("Integrations", "Background job queue", { parameters: pageParams, responses: { 200: ok("Job page") } }),
    },
    "/integrations/jobs/{id}/retry": {
      post: operation("Integrations", "Retry a failed background job", { parameters: [idParam], responses: { 200: ok("Retried"), 409: errorResponse } }),
    },
    "/integrations/notifications": {
      post: operation("Integrations", "Queue an outbound email notification", {
        body: {
          type: "object",
          required: ["to", "subject", "message"],
          properties: { to: { type: "string", format: "email" }, subject: { type: "string" }, message: { type: "string" } },
        },
        responses: { 201: ok("Queued") },
      }),
    },
    "/integrations/vendors/{id}/verify": {
      post: operation("Integrations", "Queue an external vendor verification call", { parameters: [idParam], responses: { 201: ok("Queued") } }),
    },
    "/integrations/accounting/export": {
      get: operation("Integrations", "Export journal data for an accounting package", {
        responses: { 200: { description: "CSV file", content: { "text/csv": { schema: { type: "string" } } } } },
      }),
    },
    "/integrations/accounting/import-accounts": {
      post: operation("Integrations", "Import a CSV chart of accounts", { responses: { 200: ok("Imported") } }),
    },
    "/documents": {
      get: operation("Integrations", "List attached documents", { responses: { 200: ok("Documents") } }),
      post: operation("Integrations", "Attach a document", { body: { type: "object" }, responses: { 201: ok("Stored") } }),
    },
    "/documents/{id}/download": {
      get: operation("Integrations", "Download an attached document", {
        parameters: [idParam],
        responses: { 200: { description: "File" }, 404: errorResponse },
      }),
    },
    "/webhooks/payment-events": {
      post: {
        tags: ["Integrations"],
        summary: "HMAC-SHA256 signed provider payment event, deduplicated by eventId",
        security: [],
        parameters: [
          { name: "x-webhook-signature", in: "header", required: true, schema: { type: "string", example: "sha256=..." } },
        ],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/WebhookEvent" } } },
        },
        responses: { 200: { description: "Processed or duplicate" }, 400: errorResponse, 401: errorResponse },
      },
    },
  },
} as const;
