import React, { useEffect, useState } from "react";
import { Banknote, Plus } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, ApiError } from "../lib/api";
import { formatINR } from "../lib/format";
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui/Primitives";

interface SupplierRow {
  id: string;
  supplierCode: string;
  companyName: string;
  contactPerson: string;
  phone: string;
  email: string;
  city: string;
  state: string;
  gstin: string;
  drugLicenseNo: string;
  paymentTermsDays: number;
  currentBalance: number;
  status: string;
  _count: { purchaseOrders: number; payments: number };
}

export const SuppliersPage: React.FC = () => {
  const { can, branches, activeBranchId } = useAuth();
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<SupplierRow | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("BANK_TRANSFER");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [form, setForm] = useState({
    companyName: "",
    contactPerson: "",
    phone: "",
    email: "",
    address: "",
    city: "",
    state: "Maharashtra",
    gstin: "",
    drugLicenseNo: "",
    paymentTermsDays: "30",
    openingBalance: "0",
  });

  const load = async () => {
    const res = await apiRequest<{ suppliers: SupplierRow[] }>("/suppliers");
    setSuppliers(res.suppliers);
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      await apiRequest("/suppliers", { method: "POST", body: JSON.stringify(form) });
      setNotice("Supplier registered");
      setAddOpen(false);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to register supplier");
    }
  };

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    await apiRequest(`/suppliers/${payTarget.id}/payments`, {
      method: "POST",
      body: JSON.stringify({
        amount: Number(payAmount),
        method: payMethod,
        branchId: activeBranchId || branches[0]?.id,
      }),
    });
    setNotice(`Recorded payment of ${formatINR(payAmount)} to ${payTarget.companyName}`);
    setPayTarget(null);
    load();
  };

  return (
    <div className="space-y-5">
      {notice && <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5 text-xs text-teal-800">{notice}</div>}
      {error && <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs text-rose-700">{error}</div>}

      <div className="flex justify-end">
        {can("suppliers:manage") && (
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            Add Supplier
          </Button>
        )}
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Code</th>
                <th className="px-4 py-3 font-medium">Company &amp; Contact</th>
                <th className="px-4 py-3 font-medium">GSTIN &amp; Drug Licence</th>
                <th className="px-4 py-3 font-medium">Terms</th>
                <th className="px-4 py-3 font-medium text-right">Outstanding Balance</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {suppliers.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-3 font-mono">{s.supplierCode}</td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-navy-900">{s.companyName}</div>
                    <div className="text-[11px] text-slate-500">{s.contactPerson} • {s.phone}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px]">
                    <div>{s.gstin}</div>
                    <div className="text-slate-400">DL: {s.drugLicenseNo}</div>
                  </td>
                  <td className="px-4 py-3">Net {s.paymentTermsDays}d</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-rose-700">
                    {formatINR(s.currentBalance)}
                  </td>
                  <td className="px-4 py-3"><Badge variant="success">{s.status}</Badge></td>
                  <td className="px-4 py-3 text-right">
                    {can("suppliers:pay") && Number(s.currentBalance) > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setPayTarget(s);
                          setPayAmount(String(s.currentBalance));
                        }}
                      >
                        <Banknote className="w-3.5 h-3.5" />
                        Pay
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Register Pharmaceutical Supplier" wide>
        <form onSubmit={handleCreate} className="grid sm:grid-cols-2 gap-4">
          <Input label="Company Name" required value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} />
          <Input label="Contact Person" required value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} />
          <Input label="Phone" required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <Input label="Email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Input label="Address" required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <Input label="City" required value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
          <Input label="State" required value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
          <Input label="GSTIN" required value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} />
          <Input label="Drug Licence No" required value={form.drugLicenseNo} onChange={(e) => setForm({ ...form, drugLicenseNo: e.target.value })} />
          <Input label="Payment Terms (Days)" type="number" required value={form.paymentTermsDays} onChange={(e) => setForm({ ...form, paymentTermsDays: e.target.value })} />
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button type="submit">Save Supplier</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(payTarget)} onClose={() => setPayTarget(null)} title={`Record Supplier Payment — ${payTarget?.companyName || ""}`}>
        <form onSubmit={handlePay} className="space-y-4">
          <Input label="Payment Amount (₹)" type="number" step="0.01" required value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
          <Select label="Method" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
            <option value="BANK_TRANSFER">Bank Transfer (NEFT/RTGS)</option>
            <option value="UPI">UPI</option>
            <option value="CHEQUE">Cheque</option>
            <option value="CASH">Cash</option>
          </Select>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>Cancel</Button>
            <Button type="submit">Record Payout</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
