import React, { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api";
import { formatDate, formatDateTime, formatINR } from "../lib/format";
import { Badge, Button, Card, CardHeader, Input, Modal, Select, StatCard } from "../components/ui/Primitives";

interface FinanceOverview {
  pnl: {
    grossSalesRevenue: number;
    netTaxableRevenue: number;
    totalDiscounts: number;
    outputGst: number;
    cogs: number;
    grossProfit: number;
    grossMarginPercent: number;
    operatingExpenses: number;
    writeOffLoss: number;
    netProfit: number;
    netMarginPercent: number;
  };
  purchases: { totalPurchaseExpenditure: number; inputGstCredit: number; netGstPayable: number };
  balances: { supplierOutstanding: number; customerOutstanding: number };
  cashFlow: { inflow: number; outflow: number; netCashFlow: number };
}

export const FinancePage: React.FC = () => {
  const { can, branches, activeBranchId } = useAuth();
  const [tab, setTab] = useState<"pnl" | "expenses" | "payments" | "registers">("pnl");
  const [overview, setOverview] = useState<FinanceOverview | null>(null);
  const [expenses, setExpenses] = useState<Array<{ id: string; expenseNumber: string; category: string; description: string; amount: number; paymentMethod: string; expenseDate: string; branch: { code: string } }>>([]);
  const [payments, setPayments] = useState<Array<{ id: string; paymentNumber: string; direction: string; referenceType: string; method: string; amount: number; paymentDate: string }>>([]);
  const [registers, setRegisters] = useState<Array<{ id: string; openedAt: string; openingCash: number; cashSales: number; expectedClosing: number; actualClosing: number | null; variance: number | null; status: string; branch: { code: string } }>>([]);

  const [expOpen, setExpOpen] = useState(false);
  const [expForm, setExpForm] = useState({
    branchId: activeBranchId || branches[0]?.id || "",
    category: "Utilities",
    description: "",
    amount: "",
    paymentMethod: "BANK_TRANSFER",
    vendorName: "",
  });

  const load = useCallback(async () => {
    const [ov, ex, pay, reg] = await Promise.all([
      apiRequest<FinanceOverview>("/finance/overview"),
      apiRequest<{ expenses: typeof expenses }>("/finance/expenses"),
      apiRequest<{ payments: typeof payments }>("/finance/payments"),
      apiRequest<{ registers: typeof registers }>("/finance/cash-registers"),
    ]);
    setOverview(ov);
    setExpenses(ex.expenses);
    setPayments(pay.payments);
    setRegisters(reg.registers);
  }, []);

  useEffect(() => {
    load();
  }, [load, activeBranchId]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest("/finance/expenses", {
      method: "POST",
      body: JSON.stringify({
        ...expForm,
        branchId: expForm.branchId || activeBranchId || branches[0]?.id,
      }),
    });
    setExpOpen(false);
    setExpForm({ branchId: activeBranchId || branches[0]?.id || "", category: "Utilities", description: "", amount: "", paymentMethod: "BANK_TRANSFER", vendorName: "" });
    load();
  };

  if (!overview) return <div className="text-xs text-slate-500">Loading financial ledger...</div>;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Gross Sales Revenue" value={formatINR(overview.pnl.grossSalesRevenue)} meta={`Taxable: ${formatINR(overview.pnl.netTaxableRevenue)}`} />
        <StatCard label="Gross Profit" value={formatINR(overview.pnl.grossProfit)} meta={`COGS: ${formatINR(overview.pnl.cogs)} (${overview.pnl.grossMarginPercent}% margin)`} tone="teal" />
        <StatCard label="Net Profit" value={formatINR(overview.pnl.netProfit)} meta={`Expenses: ${formatINR(overview.pnl.operatingExpenses)} (${overview.pnl.netMarginPercent}% net)`} tone={overview.pnl.netProfit >= 0 ? "teal" : "danger"} />
        <StatCard label="Net GST Liability" value={formatINR(overview.purchases.netGstPayable)} meta={`Out: ${formatINR(overview.pnl.outputGst)} | In Credit: ${formatINR(overview.purchases.inputGstCredit)}`} />
      </div>

      <div className="flex flex-wrap justify-between items-center gap-3">
        <div className="flex bg-white border border-slate-200 rounded-lg p-1 text-xs">
          {(["pnl", "expenses", "payments", "registers"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3.5 py-1.5 rounded-md font-medium transition-colors ${
                tab === t ? "bg-navy-900 text-white" : "text-slate-600 hover:text-navy-900"
              }`}
            >
              {t === "pnl" ? "P&L & Cash Flow" : t === "expenses" ? "Expenses" : t === "payments" ? "Payment Ledger" : "Cash Registers"}
            </button>
          ))}
        </div>

        {can("finance:manage") && (
          <Button size="sm" onClick={() => setExpOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            Record Expense
          </Button>
        )}
      </div>

      {tab === "pnl" && (
        <div className="grid lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader title="Profit & Loss Statement (Month-to-Date)" subtitle="Accurate COGS deduction — revenue is never treated as profit" />
            <div className="p-5 space-y-2.5 text-xs">
              <div className="flex justify-between py-1"><span>Gross Billed Sales</span><span className="font-mono">{formatINR(overview.pnl.grossSalesRevenue)}</span></div>
              <div className="flex justify-between py-1 text-slate-500"><span>Less: Discounts</span><span className="font-mono">-{formatINR(overview.pnl.totalDiscounts)}</span></div>
              <div className="flex justify-between py-1 text-slate-500"><span>Less: Output GST Collected</span><span className="font-mono">-{formatINR(overview.pnl.outputGst)}</span></div>
              <div className="flex justify-between py-1.5 font-medium border-t border-slate-100"><span>Net Taxable Revenue</span><span className="font-mono">{formatINR(overview.pnl.netTaxableRevenue)}</span></div>
              <div className="flex justify-between py-1 text-slate-600"><span>Less: Cost of Goods Sold (Batch COGS)</span><span className="font-mono">-{formatINR(overview.pnl.cogs)}</span></div>
              <div className="flex justify-between py-2 font-semibold text-navy-900 border-t border-slate-200"><span>Gross Profit ({overview.pnl.grossMarginPercent}%)</span><span className="font-mono text-teal-700">{formatINR(overview.pnl.grossProfit)}</span></div>
              <div className="flex justify-between py-1 text-slate-600"><span>Less: Operating Expenses</span><span className="font-mono">-{formatINR(overview.pnl.operatingExpenses)}</span></div>
              <div className="flex justify-between py-1 text-slate-600"><span>Less: Expiry &amp; Damage Write-offs</span><span className="font-mono">-{formatINR(overview.pnl.writeOffLoss)}</span></div>
              <div className="flex justify-between py-2.5 text-sm font-semibold text-navy-900 border-t-2 border-navy-900/15">
                <span>Net Profit ({overview.pnl.netMarginPercent}%)</span>
                <span className="font-mono text-teal-700">{formatINR(overview.pnl.netProfit)}</span>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Cash Flow & Receivables/Payables" />
            <div className="p-5 space-y-3 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-100"><span>Cash &amp; Digital Inflows</span><span className="font-mono text-emerald-700 font-semibold">{formatINR(overview.cashFlow.inflow)}</span></div>
              <div className="flex justify-between py-1.5 border-b border-slate-100"><span>Supplier &amp; Expense Outflows</span><span className="font-mono text-rose-700 font-semibold">{formatINR(overview.cashFlow.outflow)}</span></div>
              <div className="flex justify-between py-2 font-semibold text-navy-900"><span>Net Cash Flow</span><span className="font-mono">{formatINR(overview.cashFlow.netCashFlow)}</span></div>
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="flex justify-between"><span>Supplier Outstanding Payables</span><span className="font-mono font-semibold text-rose-700">{formatINR(overview.balances.supplierOutstanding)}</span></div>
                <div className="flex justify-between"><span>Customer Credit Receivables</span><span className="font-mono font-semibold text-amber-700">{formatINR(overview.balances.customerOutstanding)}</span></div>
              </div>
            </div>
          </Card>
        </div>
      )}

      {tab === "expenses" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Expense #</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Branch</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Description</th>
                  <th className="px-4 py-3 font-medium">Method</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {expenses.map((e) => (
                  <tr key={e.id}>
                    <td className="px-4 py-3 font-mono">{e.expenseNumber}</td>
                    <td className="px-4 py-3">{formatDate(e.expenseDate)}</td>
                    <td className="px-4 py-3 font-mono">{e.branch.code}</td>
                    <td className="px-4 py-3"><Badge variant="neutral">{e.category}</Badge></td>
                    <td className="px-4 py-3">{e.description}</td>
                    <td className="px-4 py-3">{e.paymentMethod}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold">{formatINR(e.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "payments" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Payment #</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Direction</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Method</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-mono">{p.paymentNumber}</td>
                    <td className="px-4 py-3">{formatDateTime(p.paymentDate)}</td>
                    <td className="px-4 py-3">
                      <Badge variant={p.direction === "INBOUND" ? "success" : "danger"}>{p.direction}</Badge>
                    </td>
                    <td className="px-4 py-3">{p.referenceType}</td>
                    <td className="px-4 py-3">{p.method}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold">{formatINR(p.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "registers" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Branch</th>
                  <th className="px-4 py-3 font-medium">Opened</th>
                  <th className="px-4 py-3 font-medium text-right">Opening Cash</th>
                  <th className="px-4 py-3 font-medium text-right">Cash Sales</th>
                  <th className="px-4 py-3 font-medium text-right">Expected Closing</th>
                  <th className="px-4 py-3 font-medium text-right">Actual / Variance</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {registers.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-mono">{r.branch.code}</td>
                    <td className="px-4 py-3">{formatDateTime(r.openedAt)}</td>
                    <td className="px-4 py-3 text-right font-mono">{formatINR(r.openingCash)}</td>
                    <td className="px-4 py-3 text-right font-mono">{formatINR(r.cashSales)}</td>
                    <td className="px-4 py-3 text-right font-mono">{formatINR(r.expectedClosing)}</td>
                    <td className="px-4 py-3 text-right font-mono">
                      {r.actualClosing !== null ? `${formatINR(r.actualClosing)} (${formatINR(r.variance)})` : "—"}
                    </td>
                    <td className="px-4 py-3"><Badge variant={r.status === "OPEN" ? "teal" : "neutral"}>{r.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={expOpen} onClose={() => setExpOpen(false)} title="Record Operating Expense">
        <form onSubmit={handleAddExpense} className="space-y-4">
          <Select label="Branch" value={expForm.branchId} onChange={(e) => setExpForm({ ...expForm, branchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Input label="Category" required value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })} />
          <Input label="Description" required value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} />
          <Input label="Amount (₹)" type="number" step="0.01" required value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} />
          <Select label="Payment Method" value={expForm.paymentMethod} onChange={(e) => setExpForm({ ...expForm, paymentMethod: e.target.value })}>
            <option value="BANK_TRANSFER">Bank Transfer</option>
            <option value="UPI">UPI</option>
            <option value="CASH">Cash</option>
          </Select>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setExpOpen(false)}>Cancel</Button>
            <Button type="submit">Save Expense</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
