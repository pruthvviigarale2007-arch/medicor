import { RoleCode } from "@prisma/client";

export const PERMISSIONS = [
  { code: "dashboard:view", module: "dashboard", description: "View analytics dashboard" },
  { code: "medicines:view", module: "medicines", description: "View medicine catalogue" },
  { code: "medicines:manage", module: "medicines", description: "Create, edit, import/export medicines" },
  { code: "inventory:view", module: "inventory", description: "View batch-wise inventory and stock movements" },
  { code: "inventory:manage", module: "inventory", description: "Add, adjust, write off damaged stock" },
  { code: "inventory:transfer", module: "inventory", description: "Create and receive inter-branch stock transfers" },
  { code: "inventory:verify", module: "inventory", description: "Perform physical stock verification" },
  { code: "pos:sell", module: "pos", description: "Operate POS billing terminal" },
  { code: "pos:discount", module: "pos", description: "Apply authorized bill discounts" },
  { code: "pos:dispense_rx", module: "pos", description: "Dispense prescription-restricted medicines (H/H1/X)" },
  { code: "pos:return", module: "pos", description: "Process sales returns and refunds" },
  { code: "pos:register", module: "pos", description: "Open and close daily cash registers" },
  { code: "purchases:view", module: "purchases", description: "View purchase orders and receipts" },
  { code: "purchases:create", module: "purchases", description: "Create purchase requests and orders" },
  { code: "purchases:approve", module: "purchases", description: "Approve purchase orders" },
  { code: "purchases:receive", module: "purchases", description: "Verify and receive goods (GRN)" },
  { code: "purchases:return", module: "purchases", description: "Process purchase returns to suppliers" },
  { code: "suppliers:view", module: "suppliers", description: "View suppliers and ledgers" },
  { code: "suppliers:manage", module: "suppliers", description: "Add and edit suppliers" },
  { code: "suppliers:pay", module: "suppliers", description: "Record supplier payments" },
  { code: "customers:view", module: "customers", description: "View customer directory" },
  { code: "customers:manage", module: "customers", description: "Register and edit customers" },
  { code: "customers:medical_view", module: "customers", description: "View prescriptions and medical notes" },
  { code: "expiry:view", module: "expiry", description: "View expiring and expired batches" },
  { code: "expiry:manage", module: "expiry", description: "Quarantine expired stock and initiate supplier returns" },
  { code: "finance:view", module: "finance", description: "View income, expenses, and payment records" },
  { code: "finance:manage", module: "finance", description: "Record expenses, payments, and cash closing" },
  { code: "finance:reports", module: "finance", description: "View P&L, tax, cash flow, and gross margin reports" },
  { code: "hr:view", module: "hr", description: "View employees, attendance, and shifts" },
  { code: "hr:manage", module: "hr", description: "Manage employees, attendance, and leave approvals" },
  { code: "hr:salary_view", module: "hr", description: "View restricted employee salary records" },
  { code: "branches:view", module: "branches", description: "View branch information and performance" },
  { code: "branches:manage", module: "branches", description: "Create, edit, and deactivate branches" },
  { code: "reports:view", module: "reports", description: "Generate operational and financial reports" },
  { code: "reports:export", module: "reports", description: "Export reports to PDF and Excel" },
  { code: "notifications:view", module: "notifications", description: "View notification center" },
  { code: "notifications:manage", module: "notifications", description: "Mark notifications read" },
  { code: "ai:view", module: "ai", description: "View demand forecasting and expiry risk analysis" },
  { code: "ai:assistant", module: "ai", description: "Query operations assistant" },
  { code: "admin:users", module: "admin", description: "Create, edit, and deactivate admin users" },
  { code: "admin:roles", module: "admin", description: "View admin role permissions" },
  { code: "admin:settings", module: "admin", description: "Configure system settings" },
  { code: "admin:audit", module: "admin", description: "View security audit logs" },
  { code: "admin:backup", module: "admin", description: "Export database backup snapshots" },
] as const;

export type PermissionCode = (typeof PERMISSIONS)[number]["code"];

const ALL_CODES = PERMISSIONS.map((p) => p.code);

// Single unified Admin role only
export const ROLE_PERMISSION_MAP: Partial<Record<RoleCode, PermissionCode[]>> = {
  PHARMACY_ADMIN: [...ALL_CODES],
};

export const ROLE_META: Partial<Record<RoleCode, { name: string; description: string }>> = {
  PHARMACY_ADMIN: {
    name: "Admin",
    description: "Full access across all pharmacy branches, operations, finance, and system administration",
  },
};
