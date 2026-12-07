import React, { useCallback, useEffect, useState } from "react";
import { Download, FileText, Printer, RotateCcw, Search, Trash2 } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, ApiError, downloadFile } from "../lib/api";
import { formatDate, formatDateTime, formatINR } from "../lib/format";
import { Badge, Button, Card, CardHeader, Input, Modal, Select } from "../components/ui/Primitives";

interface PosMedicine {
  id: string;
  medicineCode: string;
  name: string;
  genericName: string;
  strength: string;
  packSize: string;
  hsnCode: string;
  gstRate: number;
  barcode?: string | null;
  prescriptionType: string;
  totalAvailable: number;
  batches: Array<{
    id: string;
    batchNumber: string;
    expiryDate: string;
    mrp: number;
    sellingPrice: number;
    availableQty: number;
  }>;
}

interface CartLine {
  medicine: PosMedicine;
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  unitPrice: number;
  mrp: number;
  gstRate: number;
  maxQty: number;
  quantity: number;
}

interface SaleRecord {
  id: string;
  invoiceNumber: string;
  saleDate: string;
  subtotal: number;
  discountAmount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  totalAmount: number;
  paymentMethod: string;
  status: string;
  branch: { name: string; code: string; gstin: string; address?: string; drugLicenseNo?: string };
  customer?: { id: string; fullName: string; phone: string } | null;
  cashier?: { fullName: string };
  items: Array<{
    id: string;
    quantity: number;
    returnedQty: number;
    mrp: number;
    unitPrice: number;
    gstRate: number;
    lineTotal: number;
    medicine: { name: string; hsnCode: string };
    batch: { batchNumber: string; expiryDate: string };
  }>;
}

export const PosPage: React.FC = () => {
  const { user, can, branches, activeBranchId } = useAuth();
  const posBranchId = activeBranchId || user?.branchId || branches[0]?.id || "";

  const [tab, setTab] = useState<"terminal" | "history" | "returns">("terminal");
  const [mobilePane, setMobilePane] = useState<"catalog" | "cart">("catalog");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PosMedicine[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; fullName: string; phone: string }>>([]);
  const [customerId, setCustomerId] = useState("");
  const [discountPercent, setDiscountPercent] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "UPI" | "CARD" | "SPLIT" | "CREDIT">("UPI");
  const [splitCash, setSplitCash] = useState("");
  const [splitUpi, setSplitUpi] = useState("");
  const [rxRef, setRxRef] = useState("");

  const [register, setRegister] = useState<{ id: string; openingCash: number; cashSales: number; expectedClosing: number } | null>(null);
  const [openRegModal, setOpenRegModal] = useState(false);
  const [closeRegModal, setCloseRegModal] = useState(false);
  const [regCashInput, setRegCashInput] = useState("5000");

  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [returnsList, setReturnsList] = useState<Array<{ id: string; returnNumber: string; totalRefund: number; reason: string; createdAt: string; sale: { invoiceNumber: string } }>>([]);
  const [activeInvoice, setActiveInvoice] = useState<SaleRecord | null>(null);
  const [returnTarget, setReturnTarget] = useState<SaleRecord | null>(null);
  const [returnQtyMap, setReturnQtyMap] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const searchMedicines = useCallback(
    async (qText: string) => {
      if (!posBranchId) return;
      const res = await apiRequest<{ items: PosMedicine[] }>(
        `/pos/search?q=${encodeURIComponent(qText)}&branchId=${posBranchId}`
      );
      setResults(res.items);
      // Auto-add if exact barcode match
      if (qText.length >= 8) {
        const barcodeHit = res.items.find((i) => i.barcode === qText.trim() && i.batches.length > 0);
        if (barcodeHit) {
          addToCart(barcodeHit);
          setQuery("");
        }
      }
    },
    [posBranchId]
  );

  const loadAux = useCallback(async () => {
    const [cRes, regRes, sRes, rRes] = await Promise.all([
      apiRequest<{ customers: Array<{ id: string; fullName: string; phone: string }> }>("/customers"),
      apiRequest<{ register: typeof register }>(`/pos/register/current?branchId=${posBranchId}`),
      apiRequest<{ sales: SaleRecord[] }>("/pos/sales"),
      apiRequest<{ returns: typeof returnsList }>("/pos/returns"),
    ]);
    setCustomers(cRes.customers);
    setRegister(regRes.register);
    setSales(sRes.sales);
    setReturnsList(rRes.returns);
  }, [posBranchId]);

  useEffect(() => {
    searchMedicines(query);
  }, [query, searchMedicines]);

  useEffect(() => {
    if (posBranchId) loadAux();
  }, [posBranchId, loadAux]);

  useEffect(() => {
    const onSynced = () => {
      searchMedicines(query);
      if (posBranchId) loadAux();
    };
    window.addEventListener("medicore:synced", onSynced);
    return () => window.removeEventListener("medicore:synced", onSynced);
  }, [query, posBranchId, searchMedicines, loadAux]);

  const addToCart = (med: PosMedicine, batchIdOverride?: string) => {
    setError("");
    const chosen = batchIdOverride
      ? med.batches.find((b) => b.id === batchIdOverride)
      : med.batches[0]; // FEFO: backend returns sorted by earliest expiryDate
    if (!chosen) {
      setError(`No non-expired active stock available for ${med.name}`);
      return;
    }

    setCart((prev) => {
      const idx = prev.findIndex((c) => c.batchId === chosen.id);
      if (idx >= 0) {
        const next = [...prev];
        if (next[idx].quantity < chosen.availableQty) {
          next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        }
        return next;
      }
      return [
        ...prev,
        {
          medicine: med,
          batchId: chosen.id,
          batchNumber: chosen.batchNumber,
          expiryDate: chosen.expiryDate,
          unitPrice: chosen.sellingPrice,
          mrp: chosen.mrp,
          gstRate: med.gstRate,
          maxQty: chosen.availableQty,
          quantity: 1,
        },
      ];
    });
  };

  const subtotal = cart.reduce((s, c) => s + c.unitPrice * c.quantity, 0);
  const discountAmt = (subtotal * discountPercent) / 100;
  const grandTotal = Math.max(0, subtotal - discountAmt);
  const needsRx = cart.some((c) => c.medicine.prescriptionType !== "OTC");

  const handleCheckout = async () => {
    if (cart.length === 0) return;
    setError("");
    setNotice("");
    if (needsRx && !customerId) {
      setError("Schedule H/H1/X items in cart require selecting a customer for regulatory compliance.");
      return;
    }

    let payments;
    if (paymentMethod === "SPLIT") {
      const cAmt = Number(splitCash || 0);
      const uAmt = Number(splitUpi || 0);
      if (cAmt + uAmt < grandTotal - 0.05) {
        setError("Split payment amounts must cover the grand total.");
        return;
      }
      payments = [
        ...(cAmt > 0 ? [{ method: "CASH" as const, amount: cAmt }] : []),
        ...(uAmt > 0 ? [{ method: "UPI" as const, amount: uAmt }] : []),
      ];
    }

    try {
      const res = await apiRequest<{ sale: SaleRecord; offlineQueued?: boolean }>("/pos/sales", {
        method: "POST",
        body: JSON.stringify({
          branchId: posBranchId,
          customerId: customerId || null,
          discountPercent: Number(discountPercent),
          paymentMethod,
          payments,
          notes: rxRef ? `Rx Ref: ${rxRef}` : undefined,
          items: cart.map((c) => ({
            medicineId: c.medicine.id,
            batchId: c.batchId,
            quantity: c.quantity,
          })),
        }),
      });
      setCart([]);
      setDiscountPercent(0);
      setRxRef("");
      setActiveInvoice(res.sale);
      setNotice(
        res.offlineQueued
          ? `Saved offline — Invoice ${res.sale.invoiceNumber} queued and will sync when internet returns`
          : `Invoice ${res.sale.invoiceNumber} generated`
      );
      await Promise.all([searchMedicines(query), loadAux()]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Checkout failed");
    }
  };

  const handleOpenRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest("/pos/register/open", {
      method: "POST",
      body: JSON.stringify({ branchId: posBranchId, openingCash: Number(regCashInput) }),
    });
    setOpenRegModal(false);
    loadAux();
  };

  const handleCloseRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!register) return;
    await apiRequest("/pos/register/close", {
      method: "POST",
      body: JSON.stringify({ registerId: register.id, actualClosing: Number(regCashInput) }),
    });
    setCloseRegModal(false);
    loadAux();
  };

  const handleSalesReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;
    const items = Object.entries(returnQtyMap)
      .filter(([, qty]) => qty > 0)
      .map(([saleItemId, quantity]) => ({ saleItemId, quantity }));
    if (items.length === 0) return;

    try {
      await apiRequest(`/pos/sales/${returnTarget.id}/return`, {
        method: "POST",
        body: JSON.stringify({ reason: returnReason, refundMethod: "CASH", restock: true, items }),
      });
      setNotice("Sales return and refund processed");
      setReturnTarget(null);
      setReturnQtyMap({});
      setReturnReason("");
      await loadAux();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Return failed");
    }
  };

  return (
    <div className="space-y-5">
      {notice && <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5 text-xs text-teal-800">{notice}</div>}
      {error && <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs text-rose-700">{error}</div>}

      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex bg-white border border-slate-200 rounded-lg p-1 text-xs">
          {(["terminal", "history", "returns"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3.5 py-1.5 rounded-md font-medium transition-colors ${
                tab === t ? "bg-navy-900 text-white" : "text-slate-600 hover:text-navy-900"
              }`}
            >
              {t === "terminal" ? "POS Billing Terminal" : t === "history" ? "Invoices & Receipts" : "Sales Returns"}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          {register ? (
            <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span className="text-slate-600">Register Open • Expected:</span>
              <span className="font-mono font-semibold text-navy-900">{formatINR(register.expectedClosing)}</span>
              {can("pos:register") && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setRegCashInput(String(register.expectedClosing));
                    setCloseRegModal(true);
                  }}
                >
                  Close Shift
                </Button>
              )}
            </div>
          ) : (
            can("pos:register") && (
              <Button size="sm" variant="outline" onClick={() => setOpenRegModal(true)}>
                Open Cash Register
              </Button>
            )
          )}
        </div>
      </div>

      {tab === "terminal" && (
        <>
          <div className="lg:hidden grid grid-cols-2 gap-2 bg-white p-1 border border-slate-200 rounded-lg text-xs">
            <button
              onClick={() => setMobilePane("catalog")}
              className={`py-2 rounded-md font-medium ${
                mobilePane === "catalog" ? "bg-navy-900 text-white" : "text-slate-600"
              }`}
            >
              Medicines
            </button>
            <button
              onClick={() => setMobilePane("cart")}
              className={`py-2 rounded-md font-medium ${
                mobilePane === "cart" ? "bg-teal-600 text-white" : "text-slate-600"
              }`}
            >
              Current Bill ({cart.length})
            </button>
          </div>

          <div className="grid lg:grid-cols-12 gap-6 items-start">
            {/* Left: Medicine & Barcode Search */}
            <div className={`lg:col-span-7 space-y-4 ${mobilePane === "catalog" ? "block" : "hidden lg:block"}`}>
            <Card className="p-4">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Scan barcode or search medicine / generic name"
                  className="w-full h-10 pl-10 pr-4 rounded-lg border border-slate-200 text-sm focus:border-teal-600 focus:outline-none"
                  autoFocus
                />
              </div>
            </Card>

            <div className="grid sm:grid-cols-2 gap-3">
              {results.map((m) => (
                <Card key={m.id} className="p-4 flex flex-col justify-between">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-navy-900">{m.name}</div>
                        <div className="text-xs text-slate-500">{m.genericName} • {m.strength}</div>
                      </div>
                      <Badge variant={m.prescriptionType === "OTC" ? "neutral" : "warning"}>
                        {m.prescriptionType.replace(/_/g, " ")}
                      </Badge>
                    </div>

                    <div className="mt-3 space-y-1.5">
                      {m.batches.length === 0 ? (
                        <div className="text-xs text-rose-600">Out of non-expired stock</div>
                      ) : (
                        m.batches.slice(0, 2).map((b, i) => (
                          <button
                            key={b.id}
                            onClick={() => addToCart(m, b.id)}
                            className="w-full flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-teal-600 hover:bg-teal-50/40 transition-colors"
                          >
                            <span className="font-mono text-slate-700">
                              {b.batchNumber} {i === 0 ? "(FEFO)" : ""}
                            </span>
                            <span className="text-slate-500">Exp {formatDate(b.expiryDate)}</span>
                            <span className="font-semibold text-navy-900 tabular-nums">
                              {formatINR(b.sellingPrice)} ({b.availableQty})
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          </div>

          {/* Right: Billing Cart & Checkout */}
          <Card className={`lg:col-span-5 lg:sticky lg:top-20 ${mobilePane === "cart" ? "block" : "hidden lg:block"}`}>
            <CardHeader
              title="Current Bill"
              subtitle={`${cart.length} line items`}
              action={
                cart.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => setCart([])}>
                    Clear
                  </Button>
                )
              }
            />
            <div className="p-4 space-y-4">
              <Select label="Customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">Walk-in Customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} ({c.phone})
                  </option>
                ))}
              </Select>

              {needsRx && (
                <Input
                  label="Prescription Ref / Doctor Name (Schedule H/H1)"
                  value={rxRef}
                  onChange={(e) => setRxRef(e.target.value)}
                  placeholder="Dr. Sharma — Rx #4021"
                />
              )}

              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto border border-slate-100 rounded-lg">
                {cart.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    Select a medicine batch on the left to begin billing
                  </div>
                ) : (
                  cart.map((line) => (
                    <div key={line.batchId} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-navy-900 truncate">{line.medicine.name}</div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {line.batchNumber} • {formatINR(line.unitPrice)} • {line.gstRate}% GST
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          max={line.maxQty}
                          value={line.quantity}
                          onChange={(e) => {
                            const val = Math.max(1, Math.min(line.maxQty, Number(e.target.value || 1)));
                            setCart((prev) =>
                              prev.map((c) => (c.batchId === line.batchId ? { ...c, quantity: val } : c))
                            );
                          }}
                          className="w-14 h-7 rounded border border-slate-200 px-1.5 text-center font-mono"
                        />
                        <div className="w-20 text-right font-mono font-semibold tabular-nums">
                          {formatINR(line.unitPrice * line.quantity)}
                        </div>
                        <button
                          onClick={() => setCart((prev) => prev.filter((c) => c.batchId !== line.batchId))}
                          className="p-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                {can("pos:discount") ? (
                  <Input
                    label="Discount (%)"
                    type="number"
                    min={0}
                    max={25}
                    value={discountPercent}
                    onChange={(e) => setDiscountPercent(Number(e.target.value || 0))}
                  />
                ) : (
                  <div className="text-xs text-slate-400 self-end pb-2">Discount: 0%</div>
                )}
                <Select
                  label="Payment Method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                >
                  <option value="UPI">UPI</option>
                  <option value="CASH">Cash</option>
                  <option value="CARD">Card</option>
                  <option value="SPLIT">Split (Cash + UPI)</option>
                  <option value="CREDIT">Customer Credit</option>
                </Select>
              </div>

              {paymentMethod === "SPLIT" && (
                <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <Input label="Cash (₹)" type="number" value={splitCash} onChange={(e) => setSplitCash(e.target.value)} />
                  <Input label="UPI (₹)" type="number" value={splitUpi} onChange={(e) => setSplitUpi(e.target.value)} />
                </div>
              )}

              <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal (incl. GST)</span>
                  <span className="font-mono tabular-nums">{formatINR(subtotal)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Discount ({discountPercent}%)</span>
                  <span className="font-mono tabular-nums">-{formatINR(discountAmt)}</span>
                </div>
                <div className="flex justify-between text-base font-semibold text-navy-900 pt-1.5 border-t border-slate-200">
                  <span>Grand Total</span>
                  <span className="font-mono text-teal-700 tabular-nums">{formatINR(grandTotal)}</span>
                </div>
              </div>

              <Button onClick={handleCheckout} disabled={cart.length === 0} className="w-full">
                Complete Sale &amp; Generate Invoice
              </Button>
            </div>
          </Card>
          </div>
        </>
      )}

      {tab === "history" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Invoice #</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Payment</th>
                  <th className="px-4 py-3 font-medium text-right">Total</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sales.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 font-mono font-medium text-navy-900">{s.invoiceNumber}</td>
                    <td className="px-4 py-3">{formatDateTime(s.saleDate)}</td>
                    <td className="px-4 py-3">{s.customer?.fullName || "Walk-in"}</td>
                    <td className="px-4 py-3"><Badge variant="neutral">{s.paymentMethod}</Badge></td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">{formatINR(s.totalAmount)}</td>
                    <td className="px-4 py-3">
                      <Badge variant={s.status === "COMPLETED" ? "success" : "warning"}>{s.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                      <Button size="sm" variant="outline" onClick={() => setActiveInvoice(s)}>
                        <FileText className="w-3 h-3" />
                        View
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => downloadFile(`/pos/sales/${s.id}/pdf`, `${s.invoiceNumber}.pdf`)}
                      >
                        <Download className="w-3 h-3" />
                        PDF
                      </Button>
                      {can("pos:return") && s.status !== "RETURNED" && (
                        <Button size="sm" variant="ghost" onClick={() => setReturnTarget(s)}>
                          <RotateCcw className="w-3 h-3" />
                          Return
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "returns" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Return #</th>
                  <th className="px-4 py-3 font-medium">Invoice #</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Reason</th>
                  <th className="px-4 py-3 font-medium text-right">Refund Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {returnsList.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">No sales returns recorded</td></tr>
                ) : (
                  returnsList.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3 font-mono">{r.returnNumber}</td>
                      <td className="px-4 py-3 font-mono">{r.sale.invoiceNumber}</td>
                      <td className="px-4 py-3">{formatDateTime(r.createdAt)}</td>
                      <td className="px-4 py-3">{r.reason}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-rose-700">{formatINR(r.totalRefund)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Printable Invoice Modal */}
      <Modal
        open={Boolean(activeInvoice)}
        onClose={() => setActiveInvoice(null)}
        title={`Invoice ${activeInvoice?.invoiceNumber || ""}`}
        wide
      >
        {activeInvoice && (
          <div className="space-y-4 text-xs">
            <div className="flex justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="text-sm font-semibold text-navy-900">MEDICORE PHARMACY — {activeInvoice.branch.name}</div>
                <div className="text-slate-500">GSTIN: {activeInvoice.branch.gstin}</div>
              </div>
              <div className="text-right">
                <div className="font-mono font-semibold">{activeInvoice.invoiceNumber}</div>
                <div className="text-slate-500">{formatDateTime(activeInvoice.saleDate)}</div>
              </div>
            </div>
            <table className="w-full text-left border border-slate-200">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2">Medicine</th>
                  <th className="px-3 py-2">Batch</th>
                  <th className="px-3 py-2">Exp</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2 text-right">Rate</th>
                  <th className="px-3 py-2 text-right">GST</th>
                  <th className="px-3 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeInvoice.items.map((it) => (
                  <tr key={it.id}>
                    <td className="px-3 py-2 font-medium">{it.medicine.name}</td>
                    <td className="px-3 py-2 font-mono">{it.batch.batchNumber}</td>
                    <td className="px-3 py-2">{formatDate(it.batch.expiryDate)}</td>
                    <td className="px-3 py-2 text-right font-mono">{it.quantity}</td>
                    <td className="px-3 py-2 text-right font-mono">{formatINR(it.unitPrice)}</td>
                    <td className="px-3 py-2 text-right font-mono">{Number(it.gstRate)}%</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">{formatINR(it.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex justify-between items-end pt-2">
              <div className="space-x-2 no-print">
                <Button size="sm" variant="outline" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </Button>
                <Button
                  size="sm"
                  onClick={() => downloadFile(`/pos/sales/${activeInvoice.id}/pdf`, `${activeInvoice.invoiceNumber}.pdf`)}
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF
                </Button>
              </div>
              <div className="text-right space-y-1">
                <div>Taxable: <span className="font-mono">{formatINR(activeInvoice.taxableAmount)}</span></div>
                <div>CGST + SGST: <span className="font-mono">{formatINR(Number(activeInvoice.cgstAmount) + Number(activeInvoice.sgstAmount))}</span></div>
                <div className="text-sm font-semibold text-navy-900">
                  Grand Total: <span className="font-mono text-teal-700">{formatINR(activeInvoice.totalAmount)}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Open / Close Register Modals */}
      <Modal open={openRegModal} onClose={() => setOpenRegModal(false)} title="Open Daily Cash Register">
        <form onSubmit={handleOpenRegister} className="space-y-4">
          <Input label="Opening Cash Float (₹)" type="number" required value={regCashInput} onChange={(e) => setRegCashInput(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpenRegModal(false)}>Cancel</Button>
            <Button type="submit">Open Register</Button>
          </div>
        </form>
      </Modal>

      <Modal open={closeRegModal} onClose={() => setCloseRegModal(false)} title="Close Daily Cash Register">
        <form onSubmit={handleCloseRegister} className="space-y-4">
          <Input label="Counted Actual Cash (₹)" type="number" step="0.01" required value={regCashInput} onChange={(e) => setRegCashInput(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCloseRegModal(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Finalize Closing</Button>
          </div>
        </form>
      </Modal>

      {/* Sales Return Modal */}
      <Modal open={Boolean(returnTarget)} onClose={() => setReturnTarget(null)} title={`Return Items — ${returnTarget?.invoiceNumber || ""}`}>
        {returnTarget && (
          <form onSubmit={handleSalesReturn} className="space-y-4 text-xs">
            {returnTarget.items.map((it) => {
              const max = it.quantity - it.returnedQty;
              return (
                <div key={it.id} className="flex items-center justify-between border border-slate-200 rounded-lg p-2.5">
                  <div>
                    <div className="font-medium">{it.medicine.name}</div>
                    <div className="text-slate-500">Returnable: {max}</div>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={max}
                    value={returnQtyMap[it.id] || 0}
                    onChange={(e) => setReturnQtyMap({ ...returnQtyMap, [it.id]: Number(e.target.value || 0) })}
                    className="w-16 h-8 rounded border border-slate-200 text-center font-mono"
                  />
                </div>
              );
            })}
            <Input label="Return Reason" required value={returnReason} onChange={(e) => setReturnReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReturnTarget(null)}>Cancel</Button>
              <Button type="submit" variant="danger">Process Refund</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
