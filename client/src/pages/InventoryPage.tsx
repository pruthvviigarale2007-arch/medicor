import React, { useCallback, useEffect, useState } from "react";
import { ArrowRightLeft, CheckCircle2, Plus, SlidersHorizontal } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, ApiError } from "../lib/api";
import { formatDate, formatDateTime, formatINR } from "../lib/format";
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui/Primitives";

interface BatchRow {
  id: string;
  batchNumber: string;
  medicineId: string;
  branchId: string;
  expiryDate: string;
  purchasePrice: number;
  mrp: number;
  sellingPrice: number;
  availableQty: number;
  storageLocation: string;
  status: string;
  medicine: { id: string; name: string; genericName: string; medicineCode: string };
  branch: { id: string; name: string; code: string };
  supplier?: { companyName: string } | null;
}

interface MovementRow {
  id: string;
  movementType: string;
  quantityDelta: number;
  balanceAfter: number;
  reason?: string | null;
  createdAt: string;
  medicine: { name: string };
  batch?: { batchNumber: string } | null;
  branch: { code: string };
  performedBy?: { fullName: string } | null;
}

interface TransferRow {
  id: string;
  transferNumber: string;
  status: string;
  createdAt: string;
  fromBranch: { name: string; code: string };
  toBranch: { id: string; name: string; code: string };
  items: Array<{ id: string; quantity: number; medicine: { name: string }; batch: { batchNumber: string } }>;
}

export const InventoryPage: React.FC = () => {
  const { can, branches, activeBranchId } = useAuth();
  const [tab, setTab] = useState<"batches" | "movements" | "transfers">("batches");
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [transfers, setTransfers] = useState<TransferRow[]>([]);
  const [medicines, setMedicines] = useState<Array<{ id: string; name: string; medicineCode: string }>>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; companyName: string }>>([]);

  const [addOpen, setAddOpen] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<BatchRow | null>(null);
  const [verifyTarget, setVerifyTarget] = useState<BatchRow | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [batchForm, setBatchForm] = useState({
    branchId: activeBranchId || branches[0]?.id || "",
    medicineId: "",
    supplierId: "",
    batchNumber: "",
    manufacturingDate: new Date().toISOString().slice(0, 10),
    expiryDate: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
    purchasePrice: "",
    mrp: "",
    sellingPrice: "",
    quantity: "",
    storageLocation: "Rack A-01",
  });

  const [adjustForm, setAdjustForm] = useState({
    adjustmentType: "ADJUSTMENT_SUB",
    quantity: "1",
    reason: "",
  });

  const [verifyQty, setVerifyQty] = useState("");
  const [transferForm, setTransferForm] = useState({
    fromBranchId: activeBranchId || branches[0]?.id || "",
    toBranchId: branches[1]?.id || "",
    batchId: "",
    quantity: "5",
    notes: "",
  });

  const loadAll = useCallback(async () => {
    const [bRes, mRes, tRes, medRes] = await Promise.all([
      apiRequest<{ batches: BatchRow[] }>("/inventory/batches"),
      apiRequest<{ movements: MovementRow[] }>("/inventory/movements"),
      apiRequest<{ transfers: TransferRow[] }>("/inventory/transfers"),
      apiRequest<{ medicines: Array<{ id: string; name: string; medicineCode: string }> }>("/medicines"),
    ]);
    setBatches(bRes.batches);
    setMovements(mRes.movements);
    setTransfers(tRes.transfers);
    setMedicines(medRes.medicines);
    try {
      const sRes = await apiRequest<{ suppliers: Array<{ id: string; companyName: string }> }>("/suppliers");
      setSuppliers(sRes.suppliers);
    } catch {
      // role might not have suppliers:view
    }
  }, []);

  useEffect(() => {
    loadAll();
    const onSynced = () => loadAll();
    window.addEventListener("medicore:synced", onSynced);
    return () => window.removeEventListener("medicore:synced", onSynced);
  }, [loadAll, activeBranchId]);

  const handleAddBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      await apiRequest("/inventory/batches", {
        method: "POST",
        body: JSON.stringify({
          ...batchForm,
          branchId: batchForm.branchId || activeBranchId || branches[0]?.id,
          supplierId: batchForm.supplierId || null,
        }),
      });
      setNotice("Batch added to inventory");
      setAddOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add batch");
    }
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setError("");
    try {
      await apiRequest("/inventory/adjust", {
        method: "POST",
        body: JSON.stringify({ batchId: adjustTarget.id, ...adjustForm }),
      });
      setNotice("Stock adjustment recorded in audit log");
      setAdjustTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Adjustment failed");
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyTarget) return;
    await apiRequest("/inventory/verify", {
      method: "POST",
      body: JSON.stringify({ batchId: verifyTarget.id, physicalQty: Number(verifyQty) }),
    });
    setNotice("Physical verification completed");
    setVerifyTarget(null);
    await loadAll();
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      await apiRequest("/inventory/transfers", {
        method: "POST",
        body: JSON.stringify({
          fromBranchId: transferForm.fromBranchId,
          toBranchId: transferForm.toBranchId,
          notes: transferForm.notes,
          items: [{ batchId: transferForm.batchId, quantity: Number(transferForm.quantity) }],
        }),
      });
      setNotice("Stock transfer dispatched");
      setTransferOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Transfer failed");
    }
  };

  const receiveTransfer = async (id: string) => {
    await apiRequest(`/inventory/transfers/${id}/receive`, { method: "PATCH" });
    setNotice("Inter-branch stock transfer received");
    await loadAll();
  };

  return (
    <div className="space-y-5">
      {notice && <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5 text-xs text-teal-800">{notice}</div>}
      {error && <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs text-rose-700">{error}</div>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex bg-white border border-slate-200 rounded-lg p-1 text-xs">
          {(["batches", "movements", "transfers"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3.5 py-1.5 rounded-md font-medium transition-colors ${
                tab === t ? "bg-navy-900 text-white" : "text-slate-600 hover:text-navy-900"
              }`}
            >
              {t === "batches" ? "Batch-Wise Stock" : t === "movements" ? "Movement Audit Trail" : "Branch Transfers"}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {can("inventory:transfer") && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const activeBatch = batches.find((b) => b.status === "ACTIVE" && b.availableQty > 0);
                setTransferForm({
                  fromBranchId: activeBatch?.branchId || activeBranchId || branches[0]?.id || "",
                  toBranchId: branches.find((b) => b.id !== (activeBatch?.branchId || branches[0]?.id))?.id || "",
                  batchId: activeBatch?.id || "",
                  quantity: "5",
                  notes: "",
                });
                setTransferOpen(true);
              }}
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              Transfer Stock
            </Button>
          )}
          {can("inventory:manage") && (
            <Button
              size="sm"
              onClick={() => {
                setBatchForm((f) => ({ ...f, medicineId: medicines[0]?.id || "", branchId: activeBranchId || branches[0]?.id || "" }));
                setAddOpen(true);
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              Add Batch Stock
            </Button>
          )}
        </div>
      </div>

      {tab === "batches" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Batch #</th>
                  <th className="px-4 py-3 font-medium">Medicine</th>
                  <th className="px-4 py-3 font-medium">Branch / Rack</th>
                  <th className="px-4 py-3 font-medium">Expiry</th>
                  <th className="px-4 py-3 font-medium text-right">Purchase / Selling</th>
                  <th className="px-4 py-3 font-medium text-right">Available</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.map((b) => {
                  const expired = new Date(b.expiryDate) <= new Date();
                  return (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono font-medium text-navy-900">{b.batchNumber}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-navy-900">{b.medicine.name}</div>
                        <div className="text-[11px] text-slate-500">{b.medicine.genericName}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-mono text-slate-700">{b.branch.code}</span>
                        <div className="text-[11px] text-slate-400">{b.storageLocation}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={expired ? "text-rose-600 font-medium" : "text-slate-700"}>
                          {formatDate(b.expiryDate)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div>{formatINR(b.purchasePrice)}</div>
                        <div className="text-[11px] text-teal-700">Sell: {formatINR(b.sellingPrice)}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                        {b.availableQty}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            b.status === "ACTIVE" && !expired
                              ? "success"
                              : b.status === "DEPLETED"
                              ? "neutral"
                              : "danger"
                          }
                        >
                          {expired && b.status === "ACTIVE" ? "EXPIRED" : b.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                        {can("inventory:manage") && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setAdjustTarget(b);
                              setAdjustForm({ adjustmentType: "ADJUSTMENT_SUB", quantity: "1", reason: "" });
                            }}
                          >
                            <SlidersHorizontal className="w-3 h-3" />
                            Adjust
                          </Button>
                        )}
                        {can("inventory:verify") && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setVerifyTarget(b);
                              setVerifyQty(String(b.availableQty));
                            }}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Verify
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "movements" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium">Branch</th>
                  <th className="px-4 py-3 font-medium">Medicine / Batch</th>
                  <th className="px-4 py-3 font-medium">Movement</th>
                  <th className="px-4 py-3 font-medium text-right">Delta</th>
                  <th className="px-4 py-3 font-medium text-right">Balance</th>
                  <th className="px-4 py-3 font-medium">Reason / User</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2.5 text-slate-500">{formatDateTime(m.createdAt)}</td>
                    <td className="px-4 py-2.5 font-mono">{m.branch.code}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-navy-900">{m.medicine.name}</div>
                      <div className="text-[11px] font-mono text-slate-400">{m.batch?.batchNumber || "—"}</div>
                    </td>
                    <td className="px-4 py-2.5"><Badge variant="neutral">{m.movementType}</Badge></td>
                    <td className={`px-4 py-2.5 text-right font-mono font-semibold ${m.quantityDelta >= 0 ? "text-teal-700" : "text-rose-600"}`}>
                      {m.quantityDelta >= 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono">{m.balanceAfter}</td>
                    <td className="px-4 py-2.5">
                      <div>{m.reason || "—"}</div>
                      <div className="text-[11px] text-slate-400">{m.performedBy?.fullName || "System"}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "transfers" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Transfer #</th>
                  <th className="px-4 py-3 font-medium">From → To</th>
                  <th className="px-4 py-3 font-medium">Items</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transfers.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">No inter-branch transfers recorded</td></tr>
                ) : (
                  transfers.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-3 font-mono font-medium">{t.transferNumber}</td>
                      <td className="px-4 py-3">{t.fromBranch.code} → {t.toBranch.code}</td>
                      <td className="px-4 py-3">
                        {t.items.map((it) => `${it.medicine.name} (${it.quantity})`).join(", ")}
                      </td>
                      <td className="px-4 py-3">{formatDate(t.createdAt)}</td>
                      <td className="px-4 py-3">
                        <Badge variant={t.status === "RECEIVED" ? "success" : "warning"}>{t.status}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {t.status === "IN_TRANSIT" && can("inventory:transfer") && (
                          <Button size="sm" onClick={() => receiveTransfer(t.id)}>Mark Received</Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Add Batch Modal */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add Stock Batch" wide>
        <form onSubmit={handleAddBatch} className="grid sm:grid-cols-2 gap-4">
          <Select label="Branch" value={batchForm.branchId} onChange={(e) => setBatchForm({ ...batchForm, branchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select label="Medicine" value={batchForm.medicineId} onChange={(e) => setBatchForm({ ...batchForm, medicineId: e.target.value })}>
            {medicines.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.medicineCode})</option>)}
          </Select>
          <Input label="Batch Number" required value={batchForm.batchNumber} onChange={(e) => setBatchForm({ ...batchForm, batchNumber: e.target.value })} />
          <Select label="Supplier (optional)" value={batchForm.supplierId} onChange={(e) => setBatchForm({ ...batchForm, supplierId: e.target.value })}>
            <option value="">Direct / Unassigned</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.companyName}</option>)}
          </Select>
          <Input label="Mfg Date" type="date" required value={batchForm.manufacturingDate} onChange={(e) => setBatchForm({ ...batchForm, manufacturingDate: e.target.value })} />
          <Input label="Expiry Date" type="date" required value={batchForm.expiryDate} onChange={(e) => setBatchForm({ ...batchForm, expiryDate: e.target.value })} />
          <Input label="Purchase Price (₹)" type="number" step="0.01" required value={batchForm.purchasePrice} onChange={(e) => setBatchForm({ ...batchForm, purchasePrice: e.target.value })} />
          <Input label="MRP (₹)" type="number" step="0.01" required value={batchForm.mrp} onChange={(e) => setBatchForm({ ...batchForm, mrp: e.target.value })} />
          <Input label="Selling Price (₹)" type="number" step="0.01" required value={batchForm.sellingPrice} onChange={(e) => setBatchForm({ ...batchForm, sellingPrice: e.target.value })} />
          <Input label="Quantity" type="number" required value={batchForm.quantity} onChange={(e) => setBatchForm({ ...batchForm, quantity: e.target.value })} />
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button type="submit">Add Batch</Button>
          </div>
        </form>
      </Modal>

      {/* Adjust Stock Modal */}
      <Modal open={Boolean(adjustTarget)} onClose={() => setAdjustTarget(null)} title={`Adjust Batch ${adjustTarget?.batchNumber || ""}`}>
        <form onSubmit={handleAdjust} className="space-y-4">
          <Select label="Adjustment Type" value={adjustForm.adjustmentType} onChange={(e) => setAdjustForm({ ...adjustForm, adjustmentType: e.target.value })}>
            <option value="ADJUSTMENT_ADD">Add Stock Correction</option>
            <option value="ADJUSTMENT_SUB">Subtract Stock Correction</option>
            <option value="DAMAGE_WRITE_OFF">Damaged Stock Write-off</option>
            <option value="EXPIRED_QUARANTINE">Quarantine Expired Stock</option>
          </Select>
          <Input label="Quantity" type="number" min="1" required value={adjustForm.quantity} onChange={(e) => setAdjustForm({ ...adjustForm, quantity: e.target.value })} />
          <Input label="Audit Reason" required value={adjustForm.reason} onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAdjustTarget(null)}>Cancel</Button>
            <Button type="submit">Apply Adjustment</Button>
          </div>
        </form>
      </Modal>

      {/* Verify Modal */}
      <Modal open={Boolean(verifyTarget)} onClose={() => setVerifyTarget(null)} title={`Physical Verification — ${verifyTarget?.batchNumber || ""}`}>
        <form onSubmit={handleVerify} className="space-y-4">
          <Input label="Counted Physical Quantity" type="number" min="0" required value={verifyQty} onChange={(e) => setVerifyQty(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setVerifyTarget(null)}>Cancel</Button>
            <Button type="submit">Confirm Physical Count</Button>
          </div>
        </form>
      </Modal>

      {/* Transfer Modal */}
      <Modal open={transferOpen} onClose={() => setTransferOpen(false)} title="Inter-Branch Stock Transfer">
        <form onSubmit={handleTransfer} className="space-y-4">
          <Select label="From Branch" value={transferForm.fromBranchId} onChange={(e) => setTransferForm({ ...transferForm, fromBranchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select label="To Branch" value={transferForm.toBranchId} onChange={(e) => setTransferForm({ ...transferForm, toBranchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select label="Select Active Batch" value={transferForm.batchId} onChange={(e) => setTransferForm({ ...transferForm, batchId: e.target.value })}>
            {batches
              .filter((b) => b.branchId === transferForm.fromBranchId && b.status === "ACTIVE" && b.availableQty > 0)
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.medicine.name} — {b.batchNumber} (Avail: {b.availableQty})
                </option>
              ))}
          </Select>
          <Input label="Quantity" type="number" min="1" required value={transferForm.quantity} onChange={(e) => setTransferForm({ ...transferForm, quantity: e.target.value })} />
          <Input label="Notes" value={transferForm.notes} onChange={(e) => setTransferForm({ ...transferForm, notes: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setTransferOpen(false)}>Cancel</Button>
            <Button type="submit">Dispatch Transfer</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
