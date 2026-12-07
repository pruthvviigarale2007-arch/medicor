import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api";
import { formatDate, formatINR, formatNumber } from "../lib/format";
import { Badge, Button, Card, CardHeader, StatCard } from "../components/ui/Primitives";

interface DashboardSummary {
  kpis: {
    totalRevenue: number;
    todaySales: number;
    todayOrders: number;
    monthlySales: number;
    monthlyOrders: number;
    totalMedicines: number;
    totalStockValue: number;
    lowStockMedicines: number;
    nearExpiryMedicines: number;
    expiredStock: number;
    totalCustomers: number;
    totalSuppliers: number;
    pendingPurchases: number;
    outstandingPayments: number;
    grossProfit: number;
    netProfit: number;
  };
}

interface DashboardCharts {
  dailySales: Array<{ date: string; revenue: number }>;
  monthlyAnalytics: Array<{
    month: string;
    revenue: number;
    purchases: number;
    cogs: number;
    expenses: number;
    profit: number;
  }>;
  topMedicines: Array<{ name: string; qty: number; revenue: number }>;
  categorySales: Array<{ category: string; revenue: number }>;
  branchPerformance: Array<{ branch: string; code: string; revenue: number; orders: number }>;
  stockMovementAnalysis: Array<{ type: string; units: number }>;
}

interface DashboardAlerts {
  recentTransactions: Array<{
    id: string;
    invoiceNumber: string;
    saleDate: string;
    totalAmount: number;
    paymentMethod: string;
    customer?: { fullName: string } | null;
    branch: { code: string };
  }>;
  recentPurchases: Array<{
    id: string;
    poNumber: string;
    orderDate: string;
    totalAmount: number;
    status: string;
    supplier: { companyName: string };
  }>;
  lowStockNotifications: Array<{
    id: string;
    totalAvailableQty: number;
    reorderLevel: number;
    medicine: { name: string; medicineCode: string };
    branch: { code: string };
  }>;
  expiryAlerts: Array<{
    id: string;
    batchNumber: string;
    expiryDate: string;
    availableQty: number;
    medicine: { name: string };
    branch: { code: string };
  }>;
  pendingSupplierPayments: Array<{
    id: string;
    companyName: string;
    supplierCode: string;
    currentBalance: number;
    paymentTermsDays: number;
  }>;
  activityLogs: Array<{
    id: string;
    action: string;
    entityType: string;
    createdAt: string;
    user?: { fullName: string } | null;
  }>;
}

export const DashboardPage: React.FC = () => {
  const { activeBranchId, branches, can } = useAuth();
  const [summary, setSummary] = useState<DashboardSummary["kpis"] | null>(null);
  const [charts, setCharts] = useState<DashboardCharts | null>(null);
  const [alerts, setAlerts] = useState<DashboardAlerts | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const loadDashboard = () => {
      setLoading(true);
      Promise.all([
        apiRequest<DashboardSummary>("/dashboard/summary"),
        apiRequest<DashboardCharts>("/dashboard/charts"),
        apiRequest<DashboardAlerts>("/dashboard/alerts"),
      ])
        .then(([s, c, a]) => {
          if (!active) return;
          setSummary(s.kpis);
          setCharts(c);
          setAlerts(a);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    loadDashboard();
    window.addEventListener("medicore:synced", loadDashboard);
    return () => {
      active = false;
      window.removeEventListener("medicore:synced", loadDashboard);
    };
  }, [activeBranchId]);

  const activeBranchLabel = activeBranchId
    ? branches.find((b) => b.id === activeBranchId)?.name || "Selected branch"
    : "All branches consolidated";

  const currentPeriod = new Date().toLocaleDateString("en-IN", { month: "long", year: "numeric" });

  if (loading || !summary || !charts || !alerts) {
    return (
      <div className="py-12 text-xs text-slate-500">Loading pharmacy ledger and inventory metrics...</div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Context Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium tracking-tight text-navy-900">{currentPeriod}</h1>
          <p className="text-xs text-slate-500 mt-1">{activeBranchLabel}</p>
        </div>
        <div className="flex items-center gap-2">
          {can("reports:view") && (
            <Link to="/reports">
              <Button variant="outline" size="sm">Export reports</Button>
            </Link>
          )}
          {can("pos:sell") && (
            <Link to="/pos">
              <Button size="sm">Open POS terminal</Button>
            </Link>
          )}
        </div>
      </div>

      {/* Primary Financial Pulse (4 primary KPIs) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total revenue"
          value={formatINR(summary.totalRevenue)}
          meta={`Net profit ${formatINR(summary.netProfit)}`}
          tone="teal"
        />
        <StatCard
          label="Today's sales"
          value={formatINR(summary.todaySales)}
          meta={`${summary.todayOrders} invoices billed today`}
        />
        <StatCard
          label="Monthly sales"
          value={formatINR(summary.monthlySales)}
          meta={`${summary.monthlyOrders} orders this month`}
        />
        <StatCard
          label="Stock valuation"
          value={formatINR(summary.totalStockValue)}
          meta={`${formatNumber(summary.totalMedicines)} active SKUs`}
        />
      </div>

      {/* Operational Counters Ledger Bar (8 metrics in one structured hairline strip) */}
      <Card>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80">
          {[
            { label: "Low stock", val: formatNumber(summary.lowStockMedicines), warn: summary.lowStockMedicines > 0 },
            { label: "Near expiry (30d)", val: formatNumber(summary.nearExpiryMedicines), warn: summary.nearExpiryMedicines > 0 },
            { label: "Expired batches", val: formatNumber(summary.expiredStock), danger: summary.expiredStock > 0 },
            { label: "Pending POs", val: formatNumber(summary.pendingPurchases) },
            { label: "Payables", val: formatINR(summary.outstandingPayments), warn: summary.outstandingPayments > 0 },
            { label: "Catalogue SKUs", val: formatNumber(summary.totalMedicines) },
            { label: "Customers", val: formatNumber(summary.totalCustomers) },
            { label: "Suppliers", val: formatNumber(summary.totalSuppliers) },
          ].map((item) => (
            <div key={item.label} className="px-4 py-3">
              <div className="text-[11px] text-slate-500">{item.label}</div>
              <div
                className={`mt-1 text-sm font-semibold tabular-nums font-mono ${
                  item.danger
                    ? "text-rose-700"
                    : item.warn
                    ? "text-amber-700"
                    : "text-navy-900"
                }`}
              >
                {item.val}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Dominant 2/3 Chart + 1/3 Ranked Medicine List */}
      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Revenue, procurement & net profit"
            subtitle="6-month ledger calculated from taxable sales, batch COGS, and operating expenses"
          />
          <div className="p-5 h-80">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={charts.monthlyAnalytics}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(v: number) => formatINR(v)}
                  contentStyle={{ fontSize: "12px", borderRadius: "8px", borderColor: "#E2E8F0" }}
                />
                <Bar dataKey="revenue" name="Revenue" fill="#0F223D" radius={[3, 3, 0, 0]} barSize={20} />
                <Bar dataKey="purchases" name="Purchases" fill="#CBD5E1" radius={[3, 3, 0, 0]} barSize={20} />
                <Line
                  type="monotone"
                  dataKey="profit"
                  name="Net profit"
                  stroke="#0D9488"
                  strokeWidth={2}
                  dot={{ r: 3, fill: "#0D9488" }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title="Top-selling medicines" subtitle="By net billed revenue" />
          <div className="p-5 space-y-3.5">
            {charts.topMedicines.map((m) => {
              const maxRev = charts.topMedicines[0]?.revenue || 1;
              const pct = Math.max(6, Math.round((m.revenue / maxRev) * 100));
              return (
                <div key={m.name} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-navy-900 truncate pr-2">{m.name}</span>
                    <span className="font-mono text-slate-600 tabular-nums shrink-0">
                      {formatINR(m.revenue)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full bg-teal-600 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 w-10 text-right tabular-nums">
                      {m.qty}u
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Secondary Analytics Row */}
      <div className="grid lg:grid-cols-3 gap-6">
        <Card>
          <CardHeader title="Daily sales (14 days)" subtitle="Billed invoice totals" />
          <div className="p-5 h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={charts.dailySales}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: "#64748B" }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: "#64748B" }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v: number) => formatINR(v)} />
                <Line type="monotone" dataKey="revenue" stroke="#0D9488" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title="Sales by category" subtitle="Revenue across dosage forms" />
          <div className="p-5 h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.categorySales} layout="vertical" margin={{ left: 12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 10, fill: "#64748B" }} axisLine={false} tickLine={false} />
                <YAxis dataKey="category" type="category" width={92} tick={{ fontSize: 11, fill: "#334155" }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v: number) => formatINR(v)} />
                <Bar dataKey="revenue" fill="#0F223D" radius={[0, 3, 3, 0]} barSize={14} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title="Branch performance" subtitle="Revenue & movement activity" />
          <div className="p-5 space-y-3">
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
              {charts.branchPerformance.map((bp) => (
                <div key={bp.code} className="px-3 py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-medium text-navy-900">{bp.branch}</div>
                    <div className="text-[11px] text-slate-400 font-mono">{bp.code} • {bp.orders} orders</div>
                  </div>
                  <div className="font-mono font-semibold text-navy-900 tabular-nums">{formatINR(bp.revenue)}</div>
                </div>
              ))}
            </div>
            <div className="pt-1 flex flex-wrap gap-1.5">
              {charts.stockMovementAnalysis.map((sm) => (
                <span key={sm.type} className="text-[11px] font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                  {sm.type.replace(/_/g, " ").toLowerCase()}: {sm.units}
                </span>
              ))}
            </div>
          </div>
        </Card>
      </div>

      {/* Operational Ledgers */}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader title="Recent POS invoices" />
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Invoice</th>
                  <th className="px-4 py-2.5 font-medium">Customer</th>
                  <th className="px-4 py-2.5 font-medium">Method</th>
                  <th className="px-4 py-2.5 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {alerts.recentTransactions.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-2.5 font-mono text-navy-900">{t.invoiceNumber}</td>
                    <td className="px-4 py-2.5">{t.customer?.fullName || "Walk-in"}</td>
                    <td className="px-4 py-2.5"><Badge variant="neutral">{t.paymentMethod}</Badge></td>
                    <td className="px-4 py-2.5 text-right font-mono font-medium tabular-nums">
                      {formatINR(t.totalAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <CardHeader title="Expiry & reorder queue" />
          <div className="divide-y divide-slate-100 text-xs">
            {alerts.expiryAlerts.slice(0, 4).map((b) => {
              const expired = new Date(b.expiryDate) <= new Date();
              return (
                <div key={b.id} className="px-4 py-2.5 flex items-center justify-between">
                  <div>
                    <span className="font-medium text-navy-900">{b.medicine.name}</span>
                    <span className="text-slate-400 ml-2 font-mono">{b.batchNumber}</span>
                  </div>
                  <Badge variant={expired ? "danger" : "warning"}>
                    {expired ? "Expired" : formatDate(b.expiryDate)} ({b.availableQty})
                  </Badge>
                </div>
              );
            })}
            {alerts.lowStockNotifications.slice(0, 4).map((l) => (
              <div key={l.id} className="px-4 py-2.5 flex items-center justify-between">
                <div>
                  <span className="font-medium text-navy-900">{l.medicine.name}</span>
                  <span className="text-slate-400 ml-2 font-mono">{l.branch.code}</span>
                </div>
                <Badge variant="warning">
                  {l.totalAvailableQty} / {l.reorderLevel} min
                </Badge>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <Card>
          <CardHeader title="Recent purchase orders" />
          <div className="divide-y divide-slate-100 text-xs">
            {alerts.recentPurchases.map((p) => (
              <div key={p.id} className="px-4 py-2.5 flex items-center justify-between">
                <div>
                  <div className="font-mono font-medium text-navy-900">{p.poNumber}</div>
                  <div className="text-slate-500">{p.supplier.companyName}</div>
                </div>
                <div className="text-right">
                  <div className="font-mono tabular-nums">{formatINR(p.totalAmount)}</div>
                  <Badge variant={p.status === "RECEIVED" ? "success" : "warning"}>{p.status}</Badge>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardHeader title="Supplier payables" />
          <div className="divide-y divide-slate-100 text-xs">
            {alerts.pendingSupplierPayments.map((s) => (
              <div key={s.id} className="px-4 py-2.5 flex items-center justify-between">
                <div>
                  <div className="font-medium text-navy-900">{s.companyName}</div>
                  <div className="text-slate-400 font-mono">Net {s.paymentTermsDays}d</div>
                </div>
                <div className="font-mono font-semibold text-rose-700 tabular-nums">
                  {formatINR(s.currentBalance)}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardHeader title="Audit activity" />
          <div className="divide-y divide-slate-100 text-xs max-h-64 overflow-y-auto">
            {alerts.activityLogs.map((log) => (
              <div key={log.id} className="px-4 py-2.5">
                <div className="flex justify-between">
                  <span className="font-medium text-navy-900">{log.action.replace(/_/g, " ")}</span>
                  <span className="text-slate-400 font-mono">{formatDate(log.createdAt)}</span>
                </div>
                <div className="text-slate-500 mt-0.5">
                  {log.entityType} • {log.user?.fullName || "System"}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
};
