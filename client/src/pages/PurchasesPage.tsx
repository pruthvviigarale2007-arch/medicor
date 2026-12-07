import React, { useCallback, useEffect, useState } from "react";
import { PackageCheck, Plus } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, ApiError } from "../lib/api";
import { formatDate, formatINR } from "../lib/format";
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui/Primitives";

interface PurchaseOrder {
  id: string;
  poNumber: string;
  status: string;
  orderDate: string;
  totalAmount: number;
  paidAmount: number;
  supplier: { id: string; companyName: string };
  branch: { id: string; name: string; code: string };
  items: Array<{
    id: string;
    medicineId: string;
    orderedQty: number;
    receivedQty: number;
    unitCost: number;
    mrp: number;
    sellingPrice: number;
    medicine: { name: string; medicineCode: string };
  }>;
  goodsReceipts: Array<{ id: string; grnNumber: string; supplierInvoiceNo: string; receivedDate: string; totalAmount: number }>;
}

export const PurchasesPage: React.FC = () => {
  const { can, branches, activeBranchId } = useAuth();
  const [purchases, setPurchases] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; companyName: string }>>([]);
  const [medicines, setMedicines] = useState<Array<{ id: string; name: string; medicineCode: string }>>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [receiveTarget, setReceiveTarget] = useState<PurchaseOrder | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [poForm, setPoForm] = useState({
    branchId: activeBranchId || branches[0]?.id || "",
    supplierId: "",
    medicineId: "",
    orderedQty: "20",
    unitCost: "100",
    mrp: "150",
    sellingPrice: "140",
    notes: "",
  });

  const [grnInvoiceNo, setGrnInvoiceNo] = useState("");
  const [grnLines, setGrnLines] = useState<
    Record<string, { receivedQty: string; batchNumber: string; manufacturingDate: string; expiryDate: string }>
  >({});

  const loadData = useCallback(async () => {
    const [pRes, sRes, mRes] = await Promise.all([
      apiRequest<{ purchases: PurchaseOrder[] }>("/purchases"),
      apiRequest<{ suppliers: Array<{ id: string; companyName: string }> }>("/suppliers"),
      apiRequest<{ medicines: Array<{ id: string; name: string; medicineCode: string }> }>("/medicines"),
    ]);
    setPurchases(pRes.purchases);
    setSuppliers(sRes.suppliers);
    setMedicines(mRes.medicines);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, activeBranchId]);

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      await apiRequest("/purchases", {
        method: "POST",
        body: JSON.stringify({
          branchId: poForm.branchId || activeBranchId || branches[0]?.id,
          supplierId: poForm.supplierId,
          notes: poForm.notes,
          submitAsOrdered: true,
          items: [
            {
              medicineId: poForm.medicineId,
              orderedQty: Number(poForm.orderedQty),
              unitCost: Number(poForm.unitCost),
              mrp: Number(poForm.mrp),
              sellingPrice: Number(poForm.sellingPrice),
            },
          ],
        }),
      });
      setNotice("Purchase order created (stock updates upon verified GRN receipt)");
      setCreateOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create purchase order");
    }
  };

  const openGrnModal = (po: PurchaseOrder) => {
    setReceiveTarget(po);
    setGrnInvoiceNo(`SINV-${Date.now().toString().slice(-5)}`);
    const initial: typeof grnLines = {};
    for (const it of po.items) {
      const pending = it.orderedQty - it.receivedQty;
      if (pending > 0) {
        initial[it.id] = {
          receivedQty: String(pending),
          batchNumber: `GRN-${Math.floor(1000 + Math.random() * 9000)}`,
          manufacturingDate: new Date().toISOString().slice(0, 10),
          expiryDate: new Date(Date.now() + 540 * 86400000).toISOString().slice(0, 10),
        };
      }
    }
    setGrnLines(initial);
  };

  const handleReceiveGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveTarget) return;
    setError("");
    try {
      const items = Object.entries(grnLines).map(([purchaseItemId, line]) => ({
        purchaseItemId,
        receivedQty: Number(line.receivedQty),
        batchNumber: line.batchNumber,
        manufacturingDate: line.manufacturingDate,
        expiryDate: line.expiryDate,
      }));
      await apiRequest(`/purchases/${receiveTarget.id}/receive`, {
        method: "POST",
        body: JSON.stringify({ supplierInvoiceNo: grnInvoiceNo, items }),
      });
      setNotice("Goods Received Note (GRN) verified — batches & inventory updated");
      setReceiveTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to receive goods");
    }
  };

  return (
    <div className="space-y-5">
      {notice && <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5 text-xs text-teal-800">{notice}</div>}
      {error && <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs text-rose-700">{error}</div>}

      <div className="flex justify-between items-center">
        <div className="text-xs text-slate-500">
          Workflow: Purchase Order → Goods Received Verification (GRN) → Batch Creation → Supplier Payable
        </div>
        {can("purchases:create") && (
          <Button
            size="sm"
            onClick={() => {
              setPoForm((f) => ({
                ...f,
                branchId: activeBranchId || branches[0]?.id || "",
                supplierId: suppliers[0]?.id || "",
                medicineId: medicines[0]?.id || "",
              }));
              setCreateOpen(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            New Purchase Order
          </Button>
        )}
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">PO #</th>
                <th className="px-4 py-3 font-medium">Supplier</th>
                <th className="px-4 py-3 font-medium">Branch</th>
                <th className="px-4 py-3 font-medium">Order Date</th>
                <th className="px-4 py-3 font-medium">Items</th>
                <th className="px-4 py-3 font-medium text-right">Total</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchases.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3 font-mono font-medium text-navy-900">{p.poNumber}</td>
                  <td className="px-4 py-3 font-medium">{p.supplier.companyName}</td>
                  <td className="px-4 py-3 font-mono">{p.branch.code}</td>
                  <td className="px-4 py-3">{formatDate(p.orderDate)}</td>
                  <td className="px-4 py-3">
                    {p.items.map((i) => `${i.medicine.name} (${i.receivedQty}/${i.orderedQty})`).join(", ")}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold">{formatINR(p.totalAmount)}</td>
                  <td className="px-4 py-3">
                    <Badge variant={p.status === "RECEIVED" ? "success" : p.status === "CANCELLED" ? "danger" : "warning"}>
                      {p.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {can("purchases:receive") && p.status !== "RECEIVED" && p.status !== "CANCELLED" && (
                      <Button size="sm" onClick={() => openGrnModal(p)}>
                        <PackageCheck className="w-3.5 h-3.5" />
                        Receive GRN
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Purchase Order" wide>
        <form onSubmit={handleCreatePo} className="grid sm:grid-cols-2 gap-4">
          <Select label="Branch" value={poForm.branchId} onChange={(e) => setPoForm({ ...poForm, branchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select label="Supplier" value={poForm.supplierId} onChange={(e) => setPoForm({ ...poForm, supplierId: e.target.value })}>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.companyName}</option>)}
          </Select>
          <Select label="Medicine" value={poForm.medicineId} onChange={(e) => setPoForm({ ...poForm, medicineId: e.target.value })}>
            {medicines.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.medicineCode})</option>)}
          </Select>
          <Input label="Ordered Quantity" type="number" min="1" required value={poForm.orderedQty} onChange={(e) => setPoForm({ ...poForm, orderedQty: e.target.value })} />
          <Input label="Unit Purchase Rate (₹)" type="number" step="0.01" required value={poForm.unitCost} onChange={(e) => setPoForm({ ...poForm, unitCost: e.target.value })} />
          <Input label="MRP (₹)" type="number" step="0.01" required value={poForm.mrp} onChange={(e) => setPoForm({ ...poForm, mrp: e.target.value })} />
          <Input label="Selling Price (₹)" type="number" step="0.01" required value={poForm.sellingPrice} onChange={(e) => setPoForm({ ...poForm, sellingPrice: e.target.value })} />
          <Input label="Notes" value={poForm.notes} onChange={(e) => setPoForm({ ...poForm, notes: e.target.value })} />
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit">Issue Purchase Order</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(receiveTarget)} onClose={() => setReceiveTarget(null)} title={`Goods Received Note — ${receiveTarget?.poNumber || ""}`} wide>
        {receiveTarget && (
          <form onSubmit={handleReceiveGrn} className="space-y-4 text-xs">
            <Input label="Supplier Invoice Number" required value={grnInvoiceNo} onChange={(e) => setGrnInvoiceNo(e.target.value)} />
            {receiveTarget.items
              .filter((i) => i.orderedQty > i.receivedQty)
              .map((it) => {
                const line = grnLines[it.id];
                if (!line) return null;
                return (
                  <div key={it.id} className="border border-slate-200 rounded-xl p-3 space-y-3">
                    <div className="font-semibold text-navy-900">
                      {it.medicine.name} (Pending: {it.orderedQty - it.receivedQty})
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <Input
                        label="Qty Received"
                        type="number"
                        required
                        value={line.receivedQty}
                        onChange={(e) => setGrnLines({ ...grnLines, [it.id]: { ...line, receivedQty: e.target.value } })}
                      />
                      <Input
                        label="Batch #"
                        required
                        value={line.batchNumber}
                        onChange={(e) => setGrnLines({ ...grnLines, [it.id]: { ...line, batchNumber: e.target.value } })}
                      />
                      <Input
                        label="Mfg Date"
                        type="date"
                        required
                        value={line.manufacturingDate}
                        onChange={(e) => setGrnLines({ ...grnLines, [it.id]: { ...line, manufacturingDate: e.target.value } })}
                      />
                      <Input
                        label="Expiry Date"
                        type="date"
                        required
                        value={line.expiryDate}
                        onChange={(e) => setGrnLines({ ...grnLines, [it.id]: { ...line, expiryDate: e.target.value } })}
                      />
                    </div>
                  </div>
                );
              })}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReceiveTarget(null)}>Cancel</Button>
              <Button type="submit">Verify Receipt &amp; Update Inventory</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
