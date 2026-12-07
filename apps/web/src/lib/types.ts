export type Role = "ADMIN" | "MANAGER" | "PROCUREMENT" | "WAREHOUSE" | "SALES" | "FINANCE";

export type SessionUser = {
  id: string;
  organizationId: string;
  branchId: string | null;
  warehouseId: string | null;
  departmentId: string | null;
  email: string;
  name: string;
  role: Role;
  approvalLimit: string | null;
  permissions: string[];
};

export type Paginated<T> = {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
};

export type Vendor = {
  id: string;
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  taxId: string | null;
  isActive: boolean;
  _count?: { purchaseOrders: number; invoices: number };
};

export type Item = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  standardCost: string;
  salePrice: string;
  reorderLevel: number;
  isActive: boolean;
};

export type Warehouse = { id: string; code: string; name: string; branchId: string };
export type Meta = {
  organization: { id: string; name: string } | null;
  branches: Array<{ id: string; code: string; name: string }>;
  warehouses: Warehouse[];
  departments: Array<{ id: string; name: string }>;
  vendors: Vendor[];
  items: Item[];
  accounts: Array<{ id: string; code: string; name: string; type: string }>;
  currentUser: SessionUser;
};

export type PurchaseOrderLine = {
  id: string;
  itemId: string;
  quantity: string;
  unitPrice: string;
  taxRate: string;
  lineTotal: string;
  receivedQuantity: string;
  item?: Item;
};

export type PurchaseOrder = {
  id: string;
  number: string;
  status: string;
  orderDate: string;
  expectedDate: string | null;
  notes: string | null;
  subtotal: string;
  taxTotal: string;
  total: string;
  vendor?: Vendor;
  warehouse?: Warehouse;
  createdBy?: { name: string };
  approvedBy?: { name: string } | null;
  lines?: PurchaseOrderLine[];
  goodsReceipts?: GoodsReceipt[];
  invoices?: VendorInvoice[];
  _count?: { lines: number; goodsReceipts: number; invoices: number };
};

export type GoodsReceipt = {
  id: string;
  number: string;
  status: string;
  receivedAt: string;
  notes: string | null;
  lines?: Array<{ id: string; poLineId: string; quantity: string; item?: Item }>;
  po?: { number: string; vendor?: { name: string } };
  _count?: { lines: number };
};

export type VendorInvoice = {
  id: string;
  number: string;
  status: string;
  vendorRef: string;
  invoiceDate: string;
  dueDate: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  paidAmount: string;
  vendor?: Vendor;
  po?: { id: string; number: string };
  lines?: Array<{ id: string; quantity: string; unitPrice: string; lineTotal: string }>;
  _count?: { lines: number; payments: number };
};

export type SalesOrder = {
  id: string;
  number: string;
  status: string;
  orderDate: string;
  customerName: string;
  customerEmail: string | null;
  subtotal: string;
  taxTotal: string;
  total: string;
  warehouse?: Warehouse;
  lines?: PurchaseOrderLine[];
  invoices?: SalesInvoice[];
  _count?: { lines: number; invoices: number };
};

export type SalesInvoice = {
  id: string;
  number: string;
  status: string;
  invoiceDate: string;
  dueDate: string;
  customerName: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  paidAmount: string;
  so?: { id: string; number: string };
  _count?: { payments: number };
};

export type Payment = {
  id: string;
  number: string;
  direction: "INBOUND" | "OUTBOUND";
  amount: string;
  method: string;
  reference: string | null;
  paymentDate: string;
  vendorInvoice?: { id: string; number: string; vendor?: { name: string } } | null;
  salesInvoice?: { id: string; number: string; customerName: string } | null;
};

export type Approval = {
  id: string;
  entityType: string;
  entityId: string;
  status: string;
  amount: string;
  note: string | null;
  createdAt: string;
  requestedBy?: { name: string; role: string };
  entity?: { id: string; number: string; status: string; vendor?: { name: string } } | null;
};

export type AuditLog = {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  createdAt: string;
  actor?: { name: string; email: string; role: string } | null;
};

export type Dashboard = {
  kpis: {
    pendingApprovals: number;
    pendingPurchaseOrders: number;
    inventoryValue: number;
    inventoryQuantity: number;
    receivableOutstanding: number;
    payableOutstanding: number;
  };
  lowStock: Array<{ sku: string; name: string; quantity: number; reorderLevel: number }>;
  recentActivity: AuditLog[];
  series: Array<{ month: string; revenue: number; expense: number }>;
};

export type Job = {
  id: string;
  type: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
};

export type ReportSummary = {
  from: string;
  to: string;
  generatedAt: string;
  metrics: {
    revenue: number;
    expenses: number;
    netProfit: number;
    purchases: number;
    sales: number;
    inventoryValue: number;
    inventoryQuantity: number;
    receivablesOutstanding: number;
    payablesOutstanding: number;
    journalEntries: number;
    ledgerImbalance: number;
  };
};

export type FinancialReport = {
  from: string;
  to: string;
  trialBalance: Array<{
    code: string;
    name: string;
    type: string;
    debit: number;
    credit: number;
    balance: number;
  }>;
  totals: { debit: number; credit: number; difference: number; balanced: boolean };
  profitAndLoss: { revenue: number; expenses: number; netProfit: number };
};

export type AgingReport = {
  receivable: Record<string, number>;
  payable: Record<string, number>;
  receivableTotal: number;
  payableTotal: number;
};

export type InventoryReport = {
  totalValue: number;
  items: Array<{
    sku: string;
    name: string;
    warehouse: string;
    quantity: number;
    value: number;
    averageCost: number;
    lowStock: boolean;
  }>;
};
