import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileText,
  MapPin,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, ApiError, downloadFile } from "../lib/api";
import { formatDate, formatDateTime, formatINR } from "../lib/format";
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui/Primitives";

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
  rackLocation: string;
  prescriptionType: string;
  totalAvailable: number;
  batches: Array<{
    id: string;
    batchNumber: string;
    expiryDate: string;
    mrp: number;
    sellingPrice: number;
    availableQty: number;
    storageLocation?: string;
  }>;
}

interface CartLine {
  medicine: PosMedicine;
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  rackLocation: string;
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

const PAYMENT_METHODS: Array<{ id: "UPI" | "CASH" | "CARD" | "SPLIT" | "CREDIT"; label: string }> = [
  { id: "UPI", label: "UPI" },
  { id: "CASH", label: "Cash" },
  { id: "CARD", label: "Card" },
  { id: "SPLIT", label: "Split" },
  { id: "CREDIT", label: "Credit" },
];

export const PosPage: React.FC = () => {
  const { user, can, branches, activeBranchId } = useAuth();
  const posBranchId = activeBranchId || user?.branchId || branches[0]?.id || "";

  const [tab, setTab] = useState<"terminal" | "history" | "returns">("terminal");
  const [mobilePane, setMobilePane] = useState<"catalog" | "cart">("catalog");
  const [query, setQuery] = useState("");
  const [rackFilter, setRackFilter] = useState("");
  const [racks, setRacks] = useState<string[]>([]);
  const [results, setResults] = useState<PosMedicine[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; fullName: string; phone: string }>>([]);
  const [customerId, setCustomerId] = useState("");
  const [discountPercent, setDiscountPercent] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "UPI" | "CARD" | "SPLIT" | "CREDIT">("UPI");
  const [splitCash, setSplitCash] = useState("");
  const [splitUpi, setSplitUpi] = useState("");
  const [rxRef, setRxRef] = useState("");
  const [submittingSale, setSubmittingSale] = useState(false);

  const [register, setRegister] = useState<{
    id: string;
    openingCash: number;
    cashSales: number;
    expectedClosing: number;
  } | null>(null);
  const [openRegModal, setOpenRegModal] = useState(false);
  const [closeRegModal, setCloseRegModal] = useState(false);
  const [regCashInput, setRegCashInput] = useState("5000");

  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [returnsList, setReturnsList] = useState<
    Array<{ id: string; returnNumber: string; totalRefund: number; reason: string; createdAt: string; sale: { invoiceNumber: string } }>
  >([]);
  const [activeInvoice, setActiveInvoice] = useState<SaleRecord | null>(null);
  const [returnTarget, setReturnTarget] = useState<SaleRecord | null>(null);
  const [returnQtyMap, setReturnQtyMap] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const addToCart = useCallback((med: PosMedicine, batchIdOverride?: string) => {
    setError("");
    const chosen = batchIdOverride
      ? med.batches.find((b) => b.id === batchIdOverride)
      : med.batches[0]; // Automatic FEFO (earliest expiry first)
    if (!chosen) {
      setError(`Out of stock for ${med.name}`);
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
          rackLocation: med.rackLocation || chosen.storageLocation || "Rack A-01",
          unitPrice: chosen.sellingPrice,
          mrp: chosen.mrp,
          gstRate: med.gstRate,
          maxQty: chosen.availableQty,
          quantity: 1,
        },
      ];
    });
  }, []);

  const searchMedicines = useCallback(
    async (qText: string, rack: string) => {
      if (!posBranchId) return;
      const params = new URLSearchParams({
        q: qText,
        branchId: posBranchId,
      });
      if (rack) params.set("rack", rack);
      const res = await apiRequest<{ items: PosMedicine[]; racks?: string[] }>(`/pos/search?${params.toString()}`);
      setResults(res.items);
      if (res.racks && res.racks.length > 0) {
        setRacks(res.racks);
      }

      // Auto-add if exact barcode scanned
      if (qText.trim().length >= 8) {
        const barcodeHit = res.items.find((i) => i.barcode === qText.trim() && i.batches.length > 0);
        if (barcodeHit) {
          addToCart(barcodeHit);
          setQuery("");
        }
      }
    },
    [posBranchId, addToCart]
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
    searchMedicines(query, rackFilter);
  }, [query, rackFilter, searchMedicines]);

  useEffect(() => {
    if (posBranchId) loadAux();
  }, [posBranchId, loadAux]);

  useEffect(() => {
    const onSynced = () => {
      searchMedicines(query, rackFilter);
      if (posBranchId) loadAux();
    };
    window.addEventListener("medicore:synced", onSynced);
    return () => window.removeEventListener("medicore:synced", onSynced);
  }, [query, rackFilter, posBranchId, searchMedicines, loadAux]);

  const availableRacks = useMemo(() => {
    const set = new Set<string>(racks);
    results.forEach((m) => {
      if (m.rackLocation) set.add(m.rackLocation);
    });
    if (rackFilter) set.add(rackFilter);
    return Array.from(set).sort();
  }, [racks, results, rackFilter]);

  const cartQtyByMed = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart) {
      map.set(line.medicine.id, (map.get(line.medicine.id) || 0) + line.quantity);
    }
    return map;
  }, [cart]);

  const updateLineQty = (batchId: string, nextQty: number) => {
    setCart((prev) => {
      if (nextQty <= 0) {
        return prev.filter((c) => c.batchId !== batchId);
      }
      return prev.map((c) =>
        c.batchId === batchId ? { ...c, quantity: Math.min(c.maxQty, nextQty) } : c
      );
    });
  };

  const subtotal = cart.reduce((s, c) => s + c.unitPrice * c.quantity, 0);
  const discountAmt = (subtotal * discountPercent) / 100;
  const grandTotal = Math.max(0, subtotal - discountAmt);
  const needsRx = cart.some((c) => c.medicine.prescriptionType !== "OTC");
  const totalUnits = cart.reduce((s, c) => s + c.quantity, 0);

  const handleCheckout = async () => {
    if (cart.length === 0 || submittingSale) return;
    setError("");
    setNotice("");
    if (needsRx && !customerId) {
      setError("Please select a Customer above (required for Schedule H / H1 medicines).");
      return;
    }

    let payments;
    if (paymentMethod === "SPLIT") {
      const cAmt = Number(splitCash || 0);
      const uAmt = Number(splitUpi || 0);
      if (cAmt + uAmt < grandTotal - 0.05) {
        setError("Cash + UPI must equal the Total to Pay.");
        return;
      }
      payments = [
        ...(cAmt > 0 ? [{ method: "CASH" as const, amount: cAmt }] : []),
        ...(uAmt > 0 ? [{ method: "UPI" as const, amount: uAmt }] : []),
      ];
    }

    setSubmittingSale(true);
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
      setCustomerId("");
      setRxRef("");
      setSplitCash("");
      setSplitUpi("");
      setActiveInvoice(res.sale);
      setNotice(
        res.offlineQueued
          ? `Saved offline — Bill ${res.sale.invoiceNumber} will sync when online`
          : `Bill ${res.sale.invoiceNumber} completed`
      );
      await Promise.all([searchMedicines(query, rackFilter), loadAux()]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not complete sale");
    } finally {
      setSubmittingSale(false);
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
      setNotice("Return & refund completed");
      setReturnTarget(null);
      setReturnQtyMap({});
      setReturnReason("");
      await loadAux();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Return failed");
    }
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5 text-xs text-teal-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Clean Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex bg-white border border-slate-200 rounded-xl p-1 text-xs shadow-sm">
          {(
            [
              { id: "terminal", label: "New Bill" },
              { id: "history", label: "Recent Bills" },
              { id: "returns", label: "Returns" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-4 py-1.5 rounded-lg font-medium transition-colors ${
                tab === t.id ? "bg-navy-900 text-white" : "text-slate-600 hover:text-navy-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          {register ? (
            <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span className="text-slate-500">Cash in drawer:</span>
              <span className="font-mono font-semibold text-navy-900">{formatINR(register.expectedClosing)}</span>
              {can("pos:register") && (
                <button
                  onClick={() => {
                    setRegCashInput(String(register.expectedClosing));
                    setCloseRegModal(true);
                  }}
                  className="ml-1 text-slate-500 hover:text-navy-900 underline"
                >
                  Close Shift
                </button>
              )}
            </div>
          ) : (
            can("pos:register") && (
              <Button size="sm" variant="outline" onClick={() => setOpenRegModal(true)}>
                Open Cash Shift
              </Button>
            )
          )}
        </div>
      </div>

      {tab === "terminal" && (
        <>
          {/* Mobile Tab Switcher */}
          <div className="lg:hidden grid grid-cols-2 gap-2 bg-white p-1 border border-slate-200 rounded-xl text-xs">
            <button
              onClick={() => setMobilePane("catalog")}
              className={`py-2 rounded-lg font-medium ${
                mobilePane === "catalog" ? "bg-navy-900 text-white" : "text-slate-600"
              }`}
            >
              Find Medicines
            </button>
            <button
              onClick={() => setMobilePane("cart")}
              className={`py-2 rounded-lg font-medium ${
                mobilePane === "cart" ? "bg-teal-600 text-white" : "text-slate-600"
              }`}
            >
              Bill ({totalUnits}) • {formatINR(grandTotal)}
            </button>
          </div>

          <div className="grid lg:grid-cols-12 gap-5 items-start">
            {/* LEFT: Simple Medicine Search & One-Tap Add */}
            <div className={`lg:col-span-7 space-y-3.5 ${mobilePane === "catalog" ? "block" : "hidden lg:block"}`}>
              <Card className="p-3.5 space-y-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search medicine name, rack (e.g. Rack A-01), or scan barcode..."
                    className="w-full h-11 pl-10 pr-10 rounded-xl border border-slate-200 text-sm focus:border-teal-600 focus:outline-none"
                    autoFocus
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-navy-900"
                      aria-label="Clear search"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {availableRacks.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setRackFilter("")}
                      className={`px-2.5 py-1 rounded-lg border whitespace-nowrap transition-colors ${
                        rackFilter === ""
                          ? "bg-navy-900 text-white border-navy-900"
                          : "bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      All Racks
                    </button>
                    {availableRacks.map((rack) => (
                      <button
                        key={rack}
                        type="button"
                        onClick={() => setRackFilter(rack === rackFilter ? "" : rack)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border whitespace-nowrap font-mono transition-colors ${
                          rackFilter === rack
                            ? "bg-teal-600 text-white border-teal-600"
                            : "bg-white text-slate-700 border-slate-200 hover:border-teal-500"
                        }`}
                      >
                        <MapPin className="w-3 h-3" />
                        {rack}
                      </button>
                    ))}
                  </div>
                )}
              </Card>

              <div className="grid sm:grid-cols-2 gap-3">
                {results.map((m) => {
                  const firstBatch = m.batches[0];
                  const inBillQty = cartQtyByMed.get(m.id) || 0;
                  const outOfStock = !firstBatch || m.totalAvailable === 0;

                  return (
                    <div
                      key={m.id}
                      onClick={() => {
                        if (!outOfStock) addToCart(m);
                      }}
                      className={`group rounded-2xl border p-4 bg-white transition-all flex flex-col justify-between ${
                        outOfStock
                          ? "border-slate-200 opacity-60 cursor-not-allowed"
                          : inBillQty > 0
                          ? "border-teal-500 ring-1 ring-teal-500/30 cursor-pointer shadow-sm"
                          : "border-slate-200 hover:border-teal-500 hover:shadow-sm cursor-pointer"
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-navy-900 truncate">{m.name}</div>
                            <div className="text-xs text-slate-500 truncate">
                              {m.genericName} • {m.packSize}
                            </div>
                          </div>
                          {inBillQty > 0 && (
                            <span className="shrink-0 rounded-full bg-teal-600 text-white text-[11px] font-semibold px-2 py-0.5 tabular-nums">
                              {inBillQty} in bill
                            </span>
                          )}
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-md bg-teal-50 border border-teal-200 px-2 py-0.5 font-mono text-[11px] font-semibold text-teal-800">
                            <MapPin className="w-3 h-3 text-teal-600" />
                            {m.rackLocation || firstBatch?.storageLocation || "Rack A-01"}
                          </span>
                          {m.prescriptionType !== "OTC" && (
                            <Badge variant="warning">{m.prescriptionType.replace(/_/g, " ")}</Badge>
                          )}
                        </div>
                      </div>

                      <div className="mt-3.5 pt-3 border-t border-slate-100 flex items-center justify-between">
                        {outOfStock ? (
                          <span className="text-xs font-medium text-rose-600">Out of stock</span>
                        ) : (
                          <>
                            <div>
                              <div className="text-base font-bold text-navy-900 tabular-nums">
                                {formatINR(firstBatch.sellingPrice)}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {m.totalAvailable} in stock • Exp {formatDate(firstBatch.expiryDate)}
                              </div>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                addToCart(m);
                              }}
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {results.length === 0 && (
                <Card className="p-8 text-center text-xs text-slate-500">
                  No matching medicines found. Try clearing the search or rack filter.
                </Card>
              )}
            </div>

            {/* RIGHT: Clean, Simple Billing Panel */}
            <Card className={`lg:col-span-5 lg:sticky lg:top-20 ${mobilePane === "cart" ? "block" : "hidden lg:block"}`}>
              <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-teal-700" />
                  <div>
                    <div className="text-sm font-semibold text-navy-900">Current Bill</div>
                    <div className="text-[11px] text-slate-500">
                      {cart.length === 0 ? "Tap any medicine to add" : `${cart.length} medicines • ${totalUnits} packs`}
                    </div>
                  </div>
                </div>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCart([])}
                    className="text-xs text-slate-500 hover:text-rose-600"
                  >
                    Clear all
                  </button>
                )}
              </div>

              <div className="p-4 space-y-4">
                {/* Bill Items */}
                <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto border border-slate-200 rounded-xl bg-slate-50/40">
                  {cart.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-400">
                      Click any medicine card on the left to add it to this bill.
                    </div>
                  ) : (
                    cart.map((line) => (
                      <div key={line.batchId} className="p-3 bg-white flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-navy-900 truncate">{line.medicine.name}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                            <span className="inline-flex items-center gap-0.5 font-mono text-teal-700 font-medium">
                              <MapPin className="w-2.5 h-2.5" />
                              {line.rackLocation}
                            </span>
                            <span>•</span>
                            <span>{formatINR(line.unitPrice)} each</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center border border-slate-200 rounded-lg bg-slate-50">
                            <button
                              type="button"
                              onClick={() => updateLineQty(line.batchId, line.quantity - 1)}
                              className="w-7 h-7 flex items-center justify-center text-slate-600 hover:text-navy-900"
                              aria-label="Decrease quantity"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <input
                              type="number"
                              min={1}
                              max={line.maxQty}
                              value={line.quantity}
                              onChange={(e) =>
                                updateLineQty(line.batchId, Math.max(1, Number(e.target.value || 1)))
                              }
                              className="w-10 h-7 bg-transparent text-center font-mono font-semibold text-navy-900 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => updateLineQty(line.batchId, line.quantity + 1)}
                              className="w-7 h-7 flex items-center justify-center text-slate-600 hover:text-navy-900"
                              aria-label="Increase quantity"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>

                          <div className="w-16 text-right font-mono font-semibold text-navy-900 tabular-nums">
                            {formatINR(line.unitPrice * line.quantity)}
                          </div>

                          <button
                            type="button"
                            onClick={() => updateLineQty(line.batchId, 0)}
                            className="p-1 text-slate-400 hover:text-rose-600"
                            aria-label="Remove item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Quick Payment Buttons */}
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Payment Mode</label>
                  <div className="grid grid-cols-5 gap-1.5">
                    {PAYMENT_METHODS.map((pm) => (
                      <button
                        key={pm.id}
                        type="button"
                        onClick={() => setPaymentMethod(pm.id)}
                        className={`py-2 rounded-lg text-xs font-medium border transition-colors ${
                          paymentMethod === pm.id
                            ? "bg-navy-900 text-white border-navy-900"
                            : "bg-white text-slate-700 border-slate-200 hover:border-slate-300"
                        }`}
                      >
                        {pm.label}
                      </button>
                    ))}
                  </div>
                </div>

                {paymentMethod === "SPLIT" && (
                  <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <Input label="Cash (₹)" type="number" value={splitCash} onChange={(e) => setSplitCash(e.target.value)} />
                    <Input label="UPI (₹)" type="number" value={splitUpi} onChange={(e) => setSplitUpi(e.target.value)} />
                  </div>
                )}

                {/* Customer & Discount */}
                <div className="grid sm:grid-cols-2 gap-3">
                  <Select
                    label={needsRx ? "Customer (Required for Rx)" : "Customer (Optional)"}
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                  >
                    <option value="">Walk-in Customer</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName} ({c.phone})
                      </option>
                    ))}
                  </Select>

                  {can("pos:discount") && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Discount (%)</label>
                      <div className="flex items-center gap-1.5">
                        {[0, 5, 10].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            onClick={() => setDiscountPercent(pct)}
                            className={`px-2.5 h-9 rounded-lg text-xs font-medium border ${
                              discountPercent === pct
                                ? "bg-teal-600 text-white border-teal-600"
                                : "bg-white text-slate-700 border-slate-200"
                            }`}
                          >
                            {pct}%
                          </button>
                        ))}
                        <input
                          type="number"
                          min={0}
                          max={25}
                          value={discountPercent}
                          onChange={(e) => setDiscountPercent(Math.min(25, Math.max(0, Number(e.target.value || 0))))}
                          className="w-14 h-9 rounded-lg border border-slate-200 px-2 text-xs text-center font-mono"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {needsRx && (
                  <Input
                    label="Doctor / Prescription Ref"
                    value={rxRef}
                    onChange={(e) => setRxRef(e.target.value)}
                    placeholder="e.g. Dr. Sharma — Rx #4021"
                  />
                )}

                {/* Simple Total Box */}
                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-1.5 text-xs">
                  {discountAmt > 0 && (
                    <>
                      <div className="flex justify-between text-slate-600">
                        <span>Subtotal</span>
                        <span className="font-mono tabular-nums">{formatINR(subtotal)}</span>
                      </div>
                      <div className="flex justify-between text-emerald-700">
                        <span>Discount ({discountPercent}%)</span>
                        <span className="font-mono tabular-nums">-{formatINR(discountAmt)}</span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between items-center text-base font-bold text-navy-900">
                    <span>Total to Pay</span>
                    <span className="text-xl font-mono text-teal-700 tabular-nums">{formatINR(grandTotal)}</span>
                  </div>
                </div>

                <Button
                  onClick={handleCheckout}
                  disabled={cart.length === 0 || submittingSale}
                  className="w-full h-11 text-sm"
                >
                  {submittingSale
                    ? "Generating Bill..."
                    : cart.length === 0
                    ? "Add Medicines to Bill"
                    : `Complete Bill • ${formatINR(grandTotal)}`}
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
                  <th className="px-4 py-3 font-medium">Bill #</th>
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
                    <td className="px-4 py-3">
                      <Badge variant="neutral">{s.paymentMethod}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                      {formatINR(s.totalAmount)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={s.status === "COMPLETED" ? "success" : "warning"}>{s.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                      <Button size="sm" variant="outline" onClick={() => setActiveInvoice(s)}>
                        <FileText className="w-3 h-3" />
                        Receipt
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
                  <th className="px-4 py-3 font-medium">Bill #</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Reason</th>
                  <th className="px-4 py-3 font-medium text-right">Refund Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {returnsList.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      No returns recorded yet
                    </td>
                  </tr>
                ) : (
                  returnsList.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3 font-mono">{r.returnNumber}</td>
                      <td className="px-4 py-3 font-mono">{r.sale.invoiceNumber}</td>
                      <td className="px-4 py-3">{formatDateTime(r.createdAt)}</td>
                      <td className="px-4 py-3">{r.reason}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-rose-700">
                        {formatINR(r.totalRefund)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Printable Receipt Modal */}
      <Modal
        open={Boolean(activeInvoice)}
        onClose={() => setActiveInvoice(null)}
        title={`Bill Receipt — ${activeInvoice?.invoiceNumber || ""}`}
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
            <div className="flex flex-wrap justify-between items-end gap-3 pt-2">
              <div className="flex flex-wrap gap-2 no-print">
                <Button size="sm" variant="outline" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => downloadFile(`/pos/sales/${activeInvoice.id}/pdf`, `${activeInvoice.invoiceNumber}.pdf`)}
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF
                </Button>
                <Button size="sm" onClick={() => setActiveInvoice(null)}>
                  New Bill
                </Button>
              </div>
              <div className="text-right space-y-1">
                <div>
                  Taxable: <span className="font-mono">{formatINR(activeInvoice.taxableAmount)}</span>
                </div>
                <div>
                  CGST + SGST:{" "}
                  <span className="font-mono">
                    {formatINR(Number(activeInvoice.cgstAmount) + Number(activeInvoice.sgstAmount))}
                  </span>
                </div>
                <div className="text-sm font-semibold text-navy-900">
                  Total Paid: <span className="font-mono text-teal-700">{formatINR(activeInvoice.totalAmount)}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Open / Close Register Modals */}
      <Modal open={openRegModal} onClose={() => setOpenRegModal(false)} title="Open Cash Shift">
        <form onSubmit={handleOpenRegister} className="space-y-4">
          <Input
            label="Opening Cash (₹)"
            type="number"
            required
            value={regCashInput}
            onChange={(e) => setRegCashInput(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpenRegModal(false)}>
              Cancel
            </Button>
            <Button type="submit">Open Shift</Button>
          </div>
        </form>
      </Modal>

      <Modal open={closeRegModal} onClose={() => setCloseRegModal(false)} title="Close Cash Shift">
        <form onSubmit={handleCloseRegister} className="space-y-4">
          <Input
            label="Counted Cash (₹)"
            type="number"
            step="0.01"
            required
            value={regCashInput}
            onChange={(e) => setRegCashInput(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCloseRegModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="secondary">
              Close Shift
            </Button>
          </div>
        </form>
      </Modal>

      {/* Sales Return Modal */}
      <Modal
        open={Boolean(returnTarget)}
        onClose={() => setReturnTarget(null)}
        title={`Return Items — ${returnTarget?.invoiceNumber || ""}`}
      >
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
              <Button type="button" variant="outline" onClick={() => setReturnTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger">
                Process Refund
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
