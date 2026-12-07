import React, { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api";
import { formatINR } from "../lib/format";
import { Badge, Button, Card, Input, Modal } from "../components/ui/Primitives";

interface BranchComparison {
  id: string;
  code: string;
  name: string;
  city: string;
  status: string;
  manager: string;
  employees: number;
  orders: number;
  revenue: number;
  expenses: number;
  stockValue: number;
}

export const BranchesPage: React.FC = () => {
  const { can } = useAuth();
  const [comparison, setComparison] = useState<BranchComparison[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({
    code: "",
    name: "",
    address: "",
    city: "",
    state: "Maharashtra",
    pincode: "",
    phone: "",
    email: "",
    gstin: "",
    drugLicenseNo: "",
  });

  const load = async () => {
    const res = await apiRequest<{ comparison: BranchComparison[] }>("/branches/comparison");
    setComparison(res.comparison);
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest("/branches", { method: "POST", body: JSON.stringify(form) });
    setAddOpen(false);
    load();
  };

  const toggleStatus = async (b: BranchComparison) => {
    const next = b.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    await apiRequest(`/branches/${b.id}/status`, { method: "PATCH", body: JSON.stringify({ status: next }) });
    load();
  };

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        {can("branches:manage") && (
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            Create Branch
          </Button>
        )}
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Code</th>
                <th className="px-4 py-3 font-medium">Branch Name &amp; City</th>
                <th className="px-4 py-3 font-medium">Manager</th>
                <th className="px-4 py-3 font-medium text-right">Staff</th>
                <th className="px-4 py-3 font-medium text-right">Orders</th>
                <th className="px-4 py-3 font-medium text-right">Revenue</th>
                <th className="px-4 py-3 font-medium text-right">Stock Value</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {comparison.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-3 font-mono font-semibold text-navy-900">{b.code}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-navy-900">{b.name}</div>
                    <div className="text-[11px] text-slate-500">{b.city}</div>
                  </td>
                  <td className="px-4 py-3">{b.manager}</td>
                  <td className="px-4 py-3 text-right font-mono">{b.employees}</td>
                  <td className="px-4 py-3 text-right font-mono">{b.orders}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-teal-700">{formatINR(b.revenue)}</td>
                  <td className="px-4 py-3 text-right font-mono">{formatINR(b.stockValue)}</td>
                  <td className="px-4 py-3"><Badge variant={b.status === "ACTIVE" ? "success" : "neutral"}>{b.status}</Badge></td>
                  <td className="px-4 py-3 text-right">
                    {can("branches:manage") && (
                      <Button size="sm" variant="ghost" onClick={() => toggleStatus(b)}>
                        {b.status === "ACTIVE" ? "Deactivate" : "Activate"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Create Pharmacy Branch" wide>
        <form onSubmit={handleCreate} className="grid sm:grid-cols-2 gap-4">
          <Input label="Branch Code" placeholder="BR-DEL" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
          <Input label="Branch Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label="Address" required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <Input label="City" required value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
          <Input label="State" required value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
          <Input label="Pincode" required value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value })} />
          <Input label="Phone" required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <Input label="Email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Input label="GSTIN" required value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} />
          <Input label="Drug Licence No" required value={form.drugLicenseNo} onChange={(e) => setForm({ ...form, drugLicenseNo: e.target.value })} />
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button type="submit">Create Branch</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
