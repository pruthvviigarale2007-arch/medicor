# MEDICORE ERP — Architecture & Implementation Plan

## 1. System Overview
**MEDICORE ERP** is a full-stack, multi-branch Pharmacy Enterprise Resource Planning portal built with:
- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, React Router, Recharts, React Hook Form, Zod, Lucide Icons, jsPDF + jspdf-autotable, xlsx.
- **Backend**: Node.js, Express.js, TypeScript, Prisma ORM, Zod validation, JWT + HTTP-only cookie / Bearer sessions, bcryptjs, Helmet, express-rate-limit, Multer.
- **Database**: PostgreSQL 16 (with `Decimal(12,2)` precision for all financial columns, transactional ACID POS & Goods Receiving, FEFO batch selection, full audit trail).

## 2. User Roles & RBAC Matrix (9 Roles)
| Role | Scope | Core Capabilities |
|---|---|---|
| `SUPER_ADMIN` | All branches | Full system access: create/edit branches, manage users/roles/permissions, consolidated reports, system settings, audit logs, backups |
| `PHARMACY_ADMIN` | Assigned or all branches | Operational admin across medicines, inventory, POS, purchases, suppliers, customers, finance, HR, reports |
| `BRANCH_MANAGER` | Assigned branch | Manage branch staff, approve POs/transfers/returns, cash register closing, branch analytics, inventory oversight |
| `PHARMACIST` | Assigned branch | POS dispensing (including Schedule H/H1/X with prescription verification), FEFO batch verification, expiry management, customer prescriptions |
| `CASHIER` | Assigned branch | POS billing, OTC sales, customer lookup, cash/UPI/card/split payments, daily cash register open/close |
| `INVENTORY_MANAGER` | Assigned branch | Medicine catalogue, batch stock add/adjust/damage/transfer, physical verification, reorder levels, goods receiving (GRN) |
| `ACCOUNTANT` | Assigned/all branches | Accounts & finance, P&L, tax/GST reports, expenses, supplier & customer payments, cash flow, salary view |
| `SUPPLIER` | Own supplier profile | View assigned purchase orders, goods receipts, payment ledger, return notices |
| `CUSTOMER` | Own customer profile | View own purchase history, invoices, prescriptions, credit balance |

## 3. Module Dependencies
1. **Core Foundation**: Auth, Users, Roles, Permissions, Sessions, Branches, SystemSettings, AuditLogs, Notifications.
2. **Master Data**: Categories, Manufacturers, Medicines, Suppliers, Customers, Employees.
3. **Inventory Engine**: MedicineBatches, Inventory, StockMovements, StockTransfers, Expiry Alerts.
4. **Transactional Core**:
   - **Procurement**: PurchaseOrders → GoodsReceipts → Batch Creation + Inventory Increment + Supplier Ledger Update → Payments / PurchaseReturns.
   - **Sales/POS**: Prescriptions → FEFO Batch Allocation → Transactional Stock Deduction + Sale/SaleItems + GST Split (CGST/SGST/IGST) + Payments + CashRegister → SalesReturns.
5. **Finance & Analytics**: Expenses, Payments, CashRegisters, Gross/Net Profit Engine (Revenue - Discounts - COGS - Expenses - Expiry/Damage Write-offs), Multi-branch Reports, AI Demand Forecasting & Smart Reordering.

## 4. API Endpoint Map (`/api/v1`)
- `/auth`: `POST /login`, `POST /logout`, `POST /forgot-password`, `POST /reset-password`, `POST /change-password`, `GET /me`, `PUT /profile`, `GET /sessions`, `DELETE /sessions/:id`
- `/dashboard`: `GET /summary`, `GET /charts`, `GET /alerts`
- `/medicines`: `GET /`, `GET /:id`, `POST /`, `PUT /:id`, `PATCH /:id/status`, `POST /import`, `GET /export`, `GET /meta/categories`, `POST /meta/categories`, `GET /meta/manufacturers`, `POST /meta/manufacturers`
- `/inventory`: `GET /`, `GET /batches`, `POST /batches`, `PATCH /batches/:id`, `POST /adjust`, `POST /damage`, `POST /verify`, `GET /movements`, `GET /transfers`, `POST /transfers`, `PATCH /transfers/:id/receive`, `PATCH /transfers/:id/cancel`
- `/pos`: `GET /search`, `POST /sales`, `GET /sales`, `GET /sales/:id`, `POST /sales/:id/return`, `GET /returns`, `GET /register/current`, `POST /register/open`, `POST /register/close`
- `/purchases`: `GET /`, `GET /:id`, `POST /`, `PATCH /:id/status`, `POST /:id/receive`, `POST /:id/return`, `GET /returns`
- `/suppliers`: `GET /`, `GET /:id`, `POST /`, `PUT /:id`, `POST /:id/payments`
- `/customers`: `GET /`, `GET /:id`, `POST /`, `PUT /:id`, `POST /:id/prescriptions`, `POST /:id/payments`
- `/expiry`: `GET /summary`, `POST /:batchId/quarantine`, `POST /:batchId/return-supplier`
- `/finance`: `GET /overview`, `GET /pnl`, `GET /expenses`, `POST /expenses`, `GET /payments`, `POST /payments`, `GET /cash-registers`, `GET /tax-summary`
- `/hr`: `GET /employees`, `POST /employees`, `PUT /employees/:id`, `GET /attendance`, `POST /attendance`, `GET /leaves`, `POST /leaves`, `PATCH /leaves/:id`
- `/branches`: `GET /`, `POST /`, `PUT /:id`, `PATCH /:id/status`, `GET /comparison`
- `/reports`: `GET /:type`, `GET /:type/export`
- `/notifications`: `GET /`, `PATCH /:id/read`, `PATCH /read-all`
- `/ai`: `GET /forecast`, `GET /smart-reorder`, `GET /expiry-risk`, `POST /assistant`
- `/admin`: `GET /users`, `POST /users`, `PUT /users/:id`, `PATCH /users/:id/status`, `GET /roles`, `PUT /roles/:id/permissions`, `GET /settings`, `PUT /settings`, `GET /audit-logs`, `GET /backup`
