import React, { useCallback, useEffect, useState } from "react";
import {
  Award,
  Banknote,
  Download,
  Edit3,
  FilePlus2,
  FileText,
  Plus,
  Search,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, ApiError, downloadFile } from "../lib/api";
import { formatDate, formatDateTime, formatINR } from "../lib/format";
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui/Primitives";

interface CustomerRow {
  id: string;
  customerCode: string;
  fullName: string;
  phone: string;
  email?: string | null;
  address?: string | null;
  dateOfBirth?: string | null;
  gstin?: string | null;
  loyaltyPoints: number;
  creditLimit: number;
  outstandingBalance: number;
  medicalNotes?: string | null;
  _count: { sales: number; prescriptions: number; salesReturns?: number };
}

interface CustomerDetail extends CustomerRow {
  totalSpent: number;
  sales: Array<{
    id: string;
    invoiceNumber: string;
    saleDate: string;
    totalAmount: number;
    paymentMethod: string;
    status: string;
    branch: { name: string; code: string };
    items: Array<{
      id: string;
      quantity: number;
      medicine: { name: string };
      batch: { batchNumber: string };
    }>;
  }>;
  prescriptions?: Array<{
    id: string;
    prescriptionNo: string;
    doctorName: string;
    doctorRegNo?: string | null;
    patientAge?: number | null;
    issuedDate: string;
    notes?: string | null;
    fileUrl?: string | null;
    fileName?: string | null;
    verifiedBy?: { fullName: string } | null;
  }>;
  salesReturns: Array<{
    id: string;
    returnNumber: string;
    totalRefund: number;
    reason: string;
    createdAt: string;
    sale: { invoiceNumber: string };
  }>;
  payments: Array<{
    id: string;
    paymentNumber: string;
    direction: string;
    referenceType: string;
    method: string;
    amount: number;
    paymentDate: string;
  }>;
}

const emptyForm = {
  fullName: "",
  phone: "",
  email: "",
  address: "",
  dateOfBirth: "",
  gstin: "",
  creditLimit: "2000",
  medicalNotes: "",
};

export const CustomersPage: React.FC = () => {
  const { can, branches, activeBranchId } = useAuth();
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [sortBy, setSortBy] = useState("recent");

  const [formOpen, setFormOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRow | null>(null);
  const [form, setForm] = useState(emptyForm);

  const [rxTarget, setRxTarget] = useState<CustomerRow | null>(null);
  const [rxForm, setRxForm] = useState({
    doctorName: "",
    doctorRegNo: "",
    patientAge: "",
    notes: "",
  });
  const [rxFile, setRxFile] = useState<File | null>(null);

  const [payTarget, setPayTarget] = useState<CustomerRow | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("UPI");
  const [payRef, setPayRef] = useState("");

  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [detailTab, setDetailTab] = useState<"overview" | "invoices" | "prescriptions" | "ledger">("overview");
  const [loyaltyDelta, setLoyaltyDelta] = useState("50");
  const [loyaltyReason, setLoyaltyReason] = useState("");

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    if (filter !== "all") params.set("filter", filter);
    if (sortBy !== "recent") params.set("sortBy", sortBy);
    const res = await apiRequest<{ customers: CustomerRow[] }>(`/customers?${params.toString()}`);
    setCustomers(res.customers);
  }, [search, filter, sortBy]);

  useEffect(() => {
    load();
    const onSynced = () => load();
    window.addEventListener("medicore:synced", onSynced);
    return () => window.removeEventListener("medicore:synced", onSynced);
  }, [load]);

  const openDetails = async (id: string, tab: typeof detailTab = "overview") => {
    const res = await apiRequest<{ customer: CustomerDetail }>(`/customers/${id}`);
    setDetail(res.customer);
    setDetailTab(tab);
  };

  const openCreate = () => {
    setEditingCustomer(null);
    setForm(emptyForm);
    setFormOpen(true);
  };

  const openEdit = (c: CustomerRow) => {
    setEditingCustomer(c);
    setForm({
      fullName: c.fullName,
      phone: c.phone,
      email: c.email || "",
      address: c.address || "",
      dateOfBirth: c.dateOfBirth ? c.dateOfBirth.slice(0, 10) : "",
      gstin: c.gstin || "",
      creditLimit: String(c.creditLimit ?? 0),
      medicalNotes: c.medicalNotes || "",
    });
    setFormOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const payload = {
        ...form,
        dateOfBirth: form.dateOfBirth || null,
        gstin: form.gstin || null,
        medicalNotes: form.medicalNotes || null,
      };
      if (editingCustomer) {
        await apiRequest(`/customers/${editingCustomer.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        setNotice(`Updated profile for ${form.fullName}`);
        if (detail?.id === editingCustomer.id) {
          await openDetails(editingCustomer.id, detailTab);
        }
      } else {
        await apiRequest("/customers", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setNotice(`Registered customer ${form.fullName}`);
      }
      setFormOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save customer");
    }
  };

  const handleUploadRx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rxTarget) return;
    setError("");
    try {
      const fd = new FormData();
      fd.append("doctorName", rxForm.doctorName);
      if (rxForm.doctorRegNo) fd.append("doctorRegNo", rxForm.doctorRegNo);
      if (rxForm.patientAge) fd.append("patientAge", rxForm.patientAge);
      if (rxForm.notes) fd.append("notes", rxForm.notes);
      const targetBranch = activeBranchId || branches[0]?.id;
      if (targetBranch) fd.append("branchId", targetBranch);
      if (rxFile) fd.append("file", rxFile);

      await apiRequest(`/customers/${rxTarget.id}/prescriptions`, {
        method: "POST",
        body: fd,
        isFormData: true,
      });
      setNotice(`Prescription attached for ${rxTarget.fullName}`);
      const targetId = rxTarget.id;
      setRxTarget(null);
      setRxForm({ doctorName: "", doctorRegNo: "", patientAge: "", notes: "" });
      setRxFile(null);
      await load();
      if (detail?.id === targetId) {
        await openDetails(targetId, "prescriptions");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to upload prescription");
    }
  };

  const handleCreditPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setError("");
    try {
      await apiRequest(`/customers/${payTarget.id}/payments`, {
        method: "POST",
        body: JSON.stringify({
          amount: Number(payAmount),
          method: payMethod,
          transactionRef: payRef || undefined,
          branchId: activeBranchId || branches[0]?.id,
        }),
      });
      setNotice(`Recorded ${formatINR(payAmount)} credit settlement from ${payTarget.fullName}`);
      const targetId = payTarget.id;
      setPayTarget(null);
      setPayAmount("");
      setPayRef("");
      await load();
      if (detail?.id === targetId) {
        await openDetails(targetId, "ledger");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to record payment");
    }
  };

  const handleLoyaltyAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setError("");
    try {
      await apiRequest(`/customers/${detail.id}/loyalty`, {
        method: "POST",
        body: JSON.stringify({
          delta: Number(loyaltyDelta),
          reason: loyaltyReason || "Manual loyalty adjustment",
        }),
      });
      setNotice("Loyalty points updated");
      setLoyaltyReason("");
      await load();
      await openDetails(detail.id, "overview");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update loyalty points");
    }
  };

  return (
    <div className="space-y-5">
      {notice && (
        <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5 text-xs text-teal-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Search, Filter, Sort & Action Bar */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, phone, code"
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 bg-white text-xs focus:border-teal-600 focus:outline-none"
              />
            </div>

            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
            >
              <option value="all">All customers</option>
              <option value="credit">With credit balance</option>
              <option value="prescriptions">With prescriptions</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
            >
              <option value="recent">Sort: Newest</option>
              <option value="name">Sort: Name</option>
              <option value="loyalty">Sort: Loyalty points</option>
              <option value="balance">Sort: Credit balance</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => downloadFile("/customers/export", "medicore-customers.xlsx")}
            >
              <Download className="w-3.5 h-3.5" />
              Export Excel
            </Button>
            {can("customers:manage") && (
              <Button size="sm" onClick={openCreate}>
                <Plus className="w-3.5 h-3.5" />
                Register customer
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Customer Directory Table */}
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Code</th>
                <th className="px-4 py-3 font-medium">Customer</th>
                <th className="px-4 py-3 font-medium">Contact</th>
                <th className="px-4 py-3 font-medium text-right">Orders</th>
                <th className="px-4 py-3 font-medium text-right">Rx files</th>
                <th className="px-4 py-3 font-medium text-right">Loyalty</th>
                <th className="px-4 py-3 font-medium text-right">Credit balance</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    No customer profiles found
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-slate-600">{c.customerCode}</td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => openDetails(c.id)}
                        className="font-semibold text-navy-900 hover:text-teal-700 text-left"
                      >
                        {c.fullName}
                      </button>
                      {c.gstin && (
                        <div className="text-[11px] font-mono text-slate-400">GSTIN {c.gstin}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono">{c.phone}</div>
                      <div className="text-[11px] text-slate-400">{c.email || "—"}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{c._count.sales}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{c._count.prescriptions}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      <Badge variant="teal">{c.loyaltyPoints} pts</Badge>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      <span
                        className={
                          Number(c.outstandingBalance) > 0
                            ? "text-amber-700 font-semibold"
                            : "text-slate-600"
                        }
                      >
                        {formatINR(c.outstandingBalance)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                      <Button size="sm" variant="outline" onClick={() => openDetails(c.id)}>
                        <FileText className="w-3.5 h-3.5" />
                        Profile
                      </Button>
                      {can("customers:manage") && (
                        <Button size="sm" variant="ghost" onClick={() => openEdit(c)}>
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit
                        </Button>
                      )}
                      {can("customers:medical_view") && (
                        <Button size="sm" variant="ghost" onClick={() => setRxTarget(c)}>
                          <FilePlus2 className="w-3.5 h-3.5" />
                          Add Rx
                        </Button>
                      )}
                      {can("finance:manage") && Number(c.outstandingBalance) > 0 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setPayTarget(c);
                            setPayAmount(String(c.outstandingBalance));
                          }}
                        >
                          <Banknote className="w-3.5 h-3.5" />
                          Settle
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Register / Edit Customer Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingCustomer ? `Edit ${editingCustomer.fullName}` : "Register customer"}
        wide
      >
        <form onSubmit={handleSaveCustomer} className="grid sm:grid-cols-2 gap-4">
          <Input
            label="Full name"
            required
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
          />
          <Input
            label="Phone number"
            required
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
          <Input
            label="Email"
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          <Input
            label="Date of birth"
            type="date"
            value={form.dateOfBirth}
            onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
          />
          <Input
            label="Address"
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
          />
          <Input
            label="GSTIN (B2B / Institutional)"
            value={form.gstin}
            onChange={(e) => setForm({ ...form, gstin: e.target.value })}
          />
          <Input
            label="Credit limit (₹)"
            type="number"
            min="0"
            value={form.creditLimit}
            onChange={(e) => setForm({ ...form, creditLimit: e.target.value })}
          />
          <Input
            label="Medical notes / allergies"
            value={form.medicalNotes}
            onChange={(e) => setForm({ ...form, medicalNotes: e.target.value })}
            placeholder="Allergies or dispensing notes"
          />
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">
              {editingCustomer ? "Save changes" : "Register customer"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Attach Prescription Modal */}
      <Modal
        open={Boolean(rxTarget)}
        onClose={() => setRxTarget(null)}
        title={`Attach prescription — ${rxTarget?.fullName || ""}`}
      >
        <form onSubmit={handleUploadRx} className="space-y-4">
          <Input
            label="Prescribing doctor name"
            required
            value={rxForm.doctorName}
            onChange={(e) => setRxForm({ ...rxForm, doctorName: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Doctor reg. no."
              value={rxForm.doctorRegNo}
              onChange={(e) => setRxForm({ ...rxForm, doctorRegNo: e.target.value })}
              placeholder="MMC-2019-4410"
            />
            <Input
              label="Patient age"
              type="number"
              min="0"
              max="120"
              value={rxForm.patientAge}
              onChange={(e) => setRxForm({ ...rxForm, patientAge: e.target.value })}
            />
          </div>
          <Input
            label="Dispensing notes"
            value={rxForm.notes}
            onChange={(e) => setRxForm({ ...rxForm, notes: e.target.value })}
          />
          <label className="block text-xs font-medium text-slate-700">
            Prescription document (PDF, PNG, JPG)
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              onChange={(e) => setRxFile(e.target.files?.[0] || null)}
              className="mt-1.5 block w-full text-xs text-slate-600"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRxTarget(null)}>
              Cancel
            </Button>
            <Button type="submit">Save prescription</Button>
          </div>
        </form>
      </Modal>

      {/* Record Credit Payment Modal */}
      <Modal
        open={Boolean(payTarget)}
        onClose={() => setPayTarget(null)}
        title={`Settle credit balance — ${payTarget?.fullName || ""}`}
      >
        <form onSubmit={handleCreditPayment} className="space-y-4">
          <Input
            label="Payment amount (₹)"
            type="number"
            step="0.01"
            min="1"
            required
            value={payAmount}
            onChange={(e) => setPayAmount(e.target.value)}
          />
          <Select label="Payment method" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
            <option value="UPI">UPI</option>
            <option value="CASH">Cash</option>
            <option value="CARD">Card</option>
            <option value="BANK_TRANSFER">Bank transfer</option>
          </Select>
          <Input
            label="Transaction reference"
            value={payRef}
            onChange={(e) => setPayRef(e.target.value)}
            placeholder="UTR / Reference ID"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>
              Cancel
            </Button>
            <Button type="submit">Record payment</Button>
          </div>
        </form>
      </Modal>

      {/* Full Customer 360° Profile Modal */}
      <Modal
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail?.fullName || "Customer profile"}
        subtitle={detail ? `${detail.customerCode} • ${detail.phone}` : ""}
        wide
      >
        {detail && (
          <div className="space-y-4 text-xs">
            {/* Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <div>
                <span className="text-slate-500 block">Lifetime spend</span>
                <span className="font-mono font-semibold text-navy-900">{formatINR(detail.totalSpent)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Loyalty points</span>
                <span className="font-mono font-semibold text-teal-700">{detail.loyaltyPoints} pts</span>
              </div>
              <div>
                <span className="text-slate-500 block">Credit limit</span>
                <span className="font-mono text-slate-700">{formatINR(detail.creditLimit)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Outstanding balance</span>
                <span className="font-mono font-semibold text-amber-700">
                  {formatINR(detail.outstandingBalance)}
                </span>
              </div>
            </div>

            {/* Profile Tabs */}
            <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-2">
              {(
                [
                  ["overview", "Overview"],
                  ["invoices", `Invoices (${detail.sales.length})`],
                  ...(can("customers:medical_view")
                    ? [["prescriptions", `Prescriptions (${detail.prescriptions?.length || 0})`] as const]
                    : []),
                  ["ledger", `Returns & credit (${detail.salesReturns.length + detail.payments.length})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setDetailTab(key as typeof detailTab)}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    detailTab === key
                      ? "bg-navy-900 text-white"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {detailTab === "overview" && (
              <div className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-3 border border-slate-200 rounded-xl p-4">
                  <div>
                    <span className="text-slate-500 block">Email</span>
                    <span className="font-medium text-navy-900">{detail.email || "—"}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Address</span>
                    <span className="font-medium text-navy-900">{detail.address || "—"}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">GSTIN</span>
                    <span className="font-mono">{detail.gstin || "—"}</span>
                  </div>
                  {can("customers:medical_view") && (
                    <div>
                      <span className="text-slate-500 block">Date of birth</span>
                      <span>{detail.dateOfBirth ? formatDate(detail.dateOfBirth) : "—"}</span>
                    </div>
                  )}
                  {can("customers:medical_view") && (
                    <div className="sm:col-span-2 pt-2 border-t border-slate-100">
                      <span className="text-slate-500 block">Medical notes &amp; allergies</span>
                      <span className="text-slate-700">{detail.medicalNotes || "None recorded"}</span>
                    </div>
                  )}
                </div>

                {can("customers:manage") && (
                  <form
                    onSubmit={handleLoyaltyAdjust}
                    className="flex flex-wrap items-end gap-2.5 border border-slate-200 rounded-xl p-3.5 bg-slate-50/70"
                  >
                    <Input
                      label="Adjust loyalty points (+/-)"
                      type="number"
                      value={loyaltyDelta}
                      onChange={(e) => setLoyaltyDelta(e.target.value)}
                      className="w-32"
                    />
                    <div className="flex-1 min-w-[160px]">
                      <Input
                        label="Reason"
                        placeholder="Bonus or redemption"
                        value={loyaltyReason}
                        onChange={(e) => setLoyaltyReason(e.target.value)}
                      />
                    </div>
                    <Button type="submit" size="sm" variant="outline">
                      <Award className="w-3.5 h-3.5" />
                      Update points
                    </Button>
                    <Button type="button" size="sm" onClick={() => openEdit(detail)}>
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit profile
                    </Button>
                  </form>
                )}
              </div>
            )}

            {detailTab === "invoices" && (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {detail.sales.length === 0 ? (
                  <div className="p-6 text-center text-slate-500">No invoices found</div>
                ) : (
                  detail.sales.map((s) => (
                    <div key={s.id} className="p-3.5 flex items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-navy-900">{s.invoiceNumber}</span>
                          <Badge variant="neutral">{s.branch.code}</Badge>
                          <Badge variant={s.status === "COMPLETED" ? "success" : "warning"}>
                            {s.status}
                          </Badge>
                        </div>
                        <div className="text-slate-500">
                          {formatDateTime(s.saleDate)} •{" "}
                          {s.items.map((it) => `${it.medicine.name} ×${it.quantity}`).join(", ")}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono font-semibold text-navy-900 tabular-nums">
                          {formatINR(s.totalAmount)}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            downloadFile(
                              `/customers/${detail.id}/invoices/${s.id}/pdf`,
                              `${s.invoiceNumber}.pdf`
                            )
                          }
                        >
                          <Download className="w-3.5 h-3.5" />
                          PDF
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {detailTab === "prescriptions" && can("customers:medical_view") && (
              <div className="space-y-3">
                <div className="flex justify-end">
                  <Button size="sm" onClick={() => setRxTarget(detail)}>
                    <FilePlus2 className="w-3.5 h-3.5" />
                    Add prescription
                  </Button>
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {!detail.prescriptions || detail.prescriptions.length === 0 ? (
                    <div className="p-6 text-center text-slate-500">No prescriptions uploaded</div>
                  ) : (
                    detail.prescriptions.map((rx) => (
                      <div key={rx.id} className="p-3.5 flex items-center justify-between gap-3">
                        <div>
                          <div className="font-mono font-semibold text-navy-900">
                            {rx.prescriptionNo} — Dr. {rx.doctorName}
                          </div>
                          <div className="text-slate-500 mt-0.5">
                            {formatDate(rx.issuedDate)}
                            {rx.doctorRegNo ? ` • Reg ${rx.doctorRegNo}` : ""}
                            {rx.patientAge ? ` • Age ${rx.patientAge}` : ""}
                            {rx.verifiedBy ? ` • Verified by ${rx.verifiedBy.fullName}` : ""}
                          </div>
                          {rx.notes && <div className="text-slate-600 mt-1">{rx.notes}</div>}
                        </div>
                        {rx.fileUrl && (
                          <a
                            href={rx.fileUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="px-3 py-1.5 rounded-lg border border-slate-200 text-teal-700 hover:bg-slate-50 font-medium"
                          >
                            View scan
                          </a>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {detailTab === "ledger" && (
              <div className="space-y-4">
                {can("finance:manage") && Number(detail.outstandingBalance) > 0 && (
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      onClick={() => {
                        setPayTarget(detail);
                        setPayAmount(String(detail.outstandingBalance));
                      }}
                    >
                      <Banknote className="w-3.5 h-3.5" />
                      Record credit payment
                    </Button>
                  </div>
                )}

                <div>
                  <div className="font-semibold text-navy-900 mb-2">Payments &amp; settlements</div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                    {detail.payments.length === 0 ? (
                      <div className="p-4 text-center text-slate-500">No payments recorded</div>
                    ) : (
                      detail.payments.map((p) => (
                        <div key={p.id} className="px-3.5 py-2.5 flex justify-between items-center">
                          <div>
                            <span className="font-mono font-medium">{p.paymentNumber}</span>
                            <span className="text-slate-400 ml-2">{p.referenceType}</span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-slate-500">{formatDate(p.paymentDate)}</span>
                            <Badge variant="neutral">{p.method}</Badge>
                            <span className="font-mono font-semibold text-navy-900 tabular-nums">
                              {formatINR(p.amount)}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div>
                  <div className="font-semibold text-navy-900 mb-2">Sales returns</div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                    {detail.salesReturns.length === 0 ? (
                      <div className="p-4 text-center text-slate-500">No sales returns</div>
                    ) : (
                      detail.salesReturns.map((r) => (
                        <div key={r.id} className="px-3.5 py-2.5 flex justify-between items-center">
                          <div>
                            <span className="font-mono font-medium">{r.returnNumber}</span>
                            <span className="text-slate-500 ml-2">
                              ({r.sale.invoiceNumber}) — {r.reason}
                            </span>
                          </div>
                          <span className="font-mono font-semibold text-rose-700 tabular-nums">
                            {formatINR(r.totalRefund)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
