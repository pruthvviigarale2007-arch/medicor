import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Download, MapPin, Plus, ScanBarcode, Search, Upload, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, ApiError, downloadFile } from "../lib/api";
import {
  BarcodeLookupDetails,
  createBarcodeDetector,
  extractGtin,
  OFFLINE_BARCODE_SAMPLES,
} from "../lib/barcodeLookup";
import { formatDate, formatINR } from "../lib/format";
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui/Primitives";

interface Category {
  id: string;
  name: string;
  gstDefaultRate: number;
}
interface Manufacturer {
  id: string;
  name: string;
  code: string;
}
interface MedicineRow {
  id: string;
  medicineCode: string;
  name: string;
  genericName: string;
  brandName: string;
  categoryId: string;
  manufacturerId: string;
  category: Category;
  manufacturer: Manufacturer;
  composition: string;
  dosageForm: string;
  strength: string;
  packSize: string;
  hsnCode: string;
  gstRate: number;
  barcode?: string | null;
  rackLocation: string;
  prescriptionType: string;
  description?: string | null;
  storageCondition: string;
  minReorderLevel: number;
  status: "ACTIVE" | "INACTIVE";
  totalStock: number;
  batches: Array<{
    id: string;
    batchNumber: string;
    expiryDate: string;
    mrp: number;
    sellingPrice: number;
    availableQty: number;
    storageLocation?: string;
    status: string;
  }>;
}

const RACK_SUGGESTIONS = [
  "Rack A-01",
  "Rack A-02",
  "Rack B-01",
  "Rack B-02",
  "Rack C-01",
  "Rack D-01",
  "Rack E-01",
  "Cold Fridge F-01",
];

export const MedicinesPage: React.FC = () => {
  const { can } = useAuth();
  const [medicines, setMedicines] = useState<MedicineRow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [manufacturers, setManufacturers] = useState<Manufacturer[]>([]);
  const [racks, setRacks] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [manufacturerId, setManufacturerId] = useState("");
  const [rackFilter, setRackFilter] = useState("");
  const [sortBy, setSortBy] = useState("name");

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MedicineRow | null>(null);
  const [selectedMed, setSelectedMed] = useState<MedicineRow | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  // Barcode scanner state inside Add/Edit modal
  const [scanInput, setScanInput] = useState("");
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [scanningLookup, setScanningLookup] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  const [form, setForm] = useState({
    name: "",
    genericName: "",
    brandName: "",
    categoryId: "",
    manufacturerId: "",
    composition: "",
    dosageForm: "Tablet",
    strength: "",
    packSize: "",
    hsnCode: "30049099",
    gstRate: "12",
    barcode: "",
    rackLocation: "Rack A-01",
    prescriptionType: "OTC",
    storageCondition: "Store below 25°C in a dry place",
    minReorderLevel: "50",
    description: "",
  });

  const loadData = useCallback(async () => {
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (categoryId) params.set("categoryId", categoryId);
    if (manufacturerId) params.set("manufacturerId", manufacturerId);
    if (rackFilter) params.set("rackLocation", rackFilter);
    params.set("sortBy", sortBy);

    const [mRes, cRes, mfgRes] = await Promise.all([
      apiRequest<{ medicines: MedicineRow[]; racks?: string[] }>(`/medicines?${params.toString()}`),
      apiRequest<{ categories: Category[] }>("/medicines/meta/categories"),
      apiRequest<{ manufacturers: Manufacturer[] }>("/medicines/meta/manufacturers"),
    ]);
    setMedicines(mRes.medicines);
    setRacks(mRes.racks || []);
    setCategories(cRes.categories);
    setManufacturers(mfgRes.manufacturers);
  }, [search, categoryId, manufacturerId, rackFilter, sortBy]);

  useEffect(() => {
    loadData();
    const onSynced = () => loadData();
    window.addEventListener("medicore:synced", onSynced);
    return () => window.removeEventListener("medicore:synced", onSynced);
  }, [loadData]);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const applyScannedDetails = useCallback(
    (code: string, d: BarcodeLookupDetails, sourceLabel: string) => {
      const matchedCat =
        d.categoryId ||
        categories.find((c) => c.name.toLowerCase() === (d.categoryName || "").toLowerCase())?.id ||
        categories[0]?.id ||
        "";
      const matchedMfg =
        d.manufacturerId ||
        manufacturers.find((m) =>
          m.name.toLowerCase().includes((d.manufacturerName || "").split(" ")[0].toLowerCase())
        )?.id ||
        manufacturers[0]?.id ||
        "";

      setForm((prev) => ({
        ...prev,
        barcode: d.barcode || code,
        name: d.name || prev.name,
        genericName: d.genericName || prev.genericName,
        brandName: d.brandName || prev.brandName,
        categoryId: matchedCat || prev.categoryId,
        manufacturerId: matchedMfg || prev.manufacturerId,
        composition: d.composition || prev.composition,
        dosageForm: d.dosageForm || prev.dosageForm,
        strength: d.strength || prev.strength,
        packSize: d.packSize || prev.packSize,
        hsnCode: d.hsnCode || prev.hsnCode,
        gstRate: String(d.gstRate ?? prev.gstRate),
        rackLocation: d.rackLocation || prev.rackLocation,
        prescriptionType: d.prescriptionType || prev.prescriptionType,
        storageCondition: d.storageCondition || prev.storageCondition,
        minReorderLevel: String(d.minReorderLevel ?? prev.minReorderLevel),
        description: d.description || prev.description,
      }));
      setScanStatus(sourceLabel);
    },
    [categories, manufacturers]
  );

  const lookupBarcode = useCallback(
    async (rawCode: string) => {
      const code = extractGtin(rawCode);
      if (!code) return;
      setScanInput(code);
      setScanningLookup(true);
      setScanStatus(null);

      try {
        const res = await apiRequest<{
          found: boolean;
          source: string;
          barcode: string;
          details: BarcodeLookupDetails | null;
        }>(`/medicines/barcode-lookup/${encodeURIComponent(code)}`);

        if (res.found && res.details) {
          applyScannedDetails(
            code,
            res.details,
            res.source === "catalogue"
              ? `Matched existing catalogue medicine: ${res.details.name}`
              : res.source === "external"
              ? `Auto-filled from external product database: ${res.details.name}`
              : `Auto-filled from pharmacy barcode registry: ${res.details.name}`
          );
          return;
        }
      } catch {
        // Offline fallback: check cached medicines list & offline pharma sample registry
        const localMed = medicines.find((m) => m.barcode === code || m.medicineCode === code);
        if (localMed) {
          applyScannedDetails(
            code,
            {
              name: localMed.name,
              genericName: localMed.genericName,
              brandName: localMed.brandName,
              categoryId: localMed.categoryId,
              manufacturerId: localMed.manufacturerId,
              composition: localMed.composition,
              dosageForm: localMed.dosageForm,
              strength: localMed.strength,
              packSize: localMed.packSize,
              hsnCode: localMed.hsnCode,
              gstRate: Number(localMed.gstRate),
              barcode: code,
              prescriptionType: localMed.prescriptionType as BarcodeLookupDetails["prescriptionType"],
              storageCondition: localMed.storageCondition,
              minReorderLevel: localMed.minReorderLevel,
              description: localMed.description || "",
            },
            `Matched cached catalogue item (offline): ${localMed.name}`
          );
          setScanningLookup(false);
          return;
        }

        const offlineSample = OFFLINE_BARCODE_SAMPLES.find((s) => s.barcode === code);
        if (offlineSample) {
          applyScannedDetails(
            code,
            offlineSample,
            `Auto-filled from offline pharma registry: ${offlineSample.name}`
          );
          setScanningLookup(false);
          return;
        }
      } finally {
        setScanningLookup(false);
      }

      setForm((prev) => ({ ...prev, barcode: code }));
      setScanStatus(`Barcode ${code} captured. No registry match found — enter details below.`);
    },
    [applyScannedDetails, medicines]
  );

  const startCameraScan = async () => {
    setScanStatus(null);
    const detector = createBarcodeDetector();
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanStatus("Camera API is unavailable in this browser context. Use a scanner or enter barcode.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);

      // Attach stream after video element renders
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);

      if (!detector) {
        setScanStatus("Camera open, but native BarcodeDetector is unavailable in this browser. Enter barcode manually.");
        return;
      }

      scanTimerRef.current = window.setInterval(async () => {
        if (!videoRef.current || videoRef.current.readyState < 2) return;
        try {
          const hits = await detector.detect(videoRef.current);
          if (hits.length > 0 && hits[0].rawValue) {
            const raw = hits[0].rawValue;
            stopCamera();
            await lookupBarcode(raw);
          }
        } catch {
          // frame detect skip
        }
      }, 350);
    } catch {
      setScanStatus("Camera permission denied or no camera detected.");
      stopCamera();
    }
  };

  const openCreate = () => {
    stopCamera();
    setEditing(null);
    setScanInput("");
    setScanStatus(null);
    setForm({
      name: "",
      genericName: "",
      brandName: "",
      categoryId: categories[0]?.id || "",
      manufacturerId: manufacturers[0]?.id || "",
      composition: "",
      dosageForm: "Tablet",
      strength: "",
      packSize: "",
      hsnCode: "30049099",
      gstRate: "12",
      barcode: "",
      rackLocation: "Rack A-01",
      prescriptionType: "OTC",
      storageCondition: "Store below 25°C in a dry place",
      minReorderLevel: "50",
      description: "",
    });
    setModalOpen(true);
  };

  const openEdit = (m: MedicineRow) => {
    stopCamera();
    setEditing(m);
    setScanInput(m.barcode || "");
    setScanStatus(null);
    setForm({
      name: m.name,
      genericName: m.genericName,
      brandName: m.brandName,
      categoryId: m.categoryId,
      manufacturerId: m.manufacturerId,
      composition: m.composition,
      dosageForm: m.dosageForm,
      strength: m.strength,
      packSize: m.packSize,
      hsnCode: m.hsnCode,
      gstRate: String(m.gstRate),
      barcode: m.barcode || "",
      rackLocation: m.rackLocation || "Rack A-01",
      prescriptionType: m.prescriptionType,
      storageCondition: m.storageCondition,
      minReorderLevel: String(m.minReorderLevel),
      description: m.description || "",
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const payload = {
        ...form,
        gstRate: Number(form.gstRate),
        minReorderLevel: Number(form.minReorderLevel),
        barcode: form.barcode || null,
      };
      if (editing) {
        const res = await apiRequest<{ offlineQueued?: boolean }>(`/medicines/${editing.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        setNotice(
          res.offlineQueued
            ? "Saved offline — medicine update queued for sync"
            : "Medicine updated"
        );
      } else {
        const res = await apiRequest<{ offlineQueued?: boolean }>("/medicines", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setNotice(
          res.offlineQueued
            ? "Saved offline — medicine queued for sync when internet returns"
            : "Medicine added to catalogue"
        );
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save medicine");
    }
  };

  const toggleStatus = async (m: MedicineRow) => {
    const next = m.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    await apiRequest(`/medicines/${m.id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: next }),
    });
    await loadData();
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    try {
      const res = await apiRequest<{ importedCount: number; errors: string[] }>("/medicines/import", {
        method: "POST",
        body: fd,
        isFormData: true,
      });
      setNotice(`Imported ${res.importedCount} medicines (${res.errors.length} skipped)`);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Import failed");
    } finally {
      e.target.value = "";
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

      {/* Toolbar */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, generic, rack, barcode"
                className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-xs focus:border-teal-600 focus:outline-none"
              />
            </div>
            <select
              value={rackFilter}
              onChange={(e) => setRackFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-xs bg-white"
            >
              <option value="">All Racks</option>
              {racks.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-xs bg-white"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={manufacturerId}
              onChange={(e) => setManufacturerId(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-xs bg-white"
            >
              <option value="">All Manufacturers</option>
              {manufacturers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-xs bg-white"
            >
              <option value="name">Sort: Name</option>
              <option value="rackLocation">Sort: Rack</option>
              <option value="medicineCode">Sort: Code</option>
              <option value="createdAt">Sort: Newest</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleImport} className="hidden" />
            {can("medicines:manage") && (
              <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                <Upload className="w-3.5 h-3.5" />
                Import Excel
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => downloadFile("/medicines/export", "medicore-catalogue.xlsx")}
            >
              <Download className="w-3.5 h-3.5" />
              Export Excel
            </Button>
            {can("medicines:manage") && (
              <Button size="sm" onClick={openCreate}>
                <Plus className="w-3.5 h-3.5" />
                Add Medicine
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Catalogue Table */}
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Code</th>
                <th className="px-4 py-3 font-medium">Medicine &amp; Generic</th>
                <th className="px-4 py-3 font-medium">Rack</th>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 font-medium">Manufacturer</th>
                <th className="px-4 py-3 font-medium">Pack / HSN</th>
                <th className="px-4 py-3 font-medium">Schedule</th>
                <th className="px-4 py-3 font-medium text-right">Stock</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {medicines.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono text-slate-600">{m.medicineCode}</td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => setSelectedMed(m)}
                      className="font-semibold text-navy-900 hover:text-teal-700 text-left"
                    >
                      {m.name}
                    </button>
                    <div className="text-[11px] text-slate-500">
                      {m.genericName} • {m.strength}
                    </div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1 rounded-md bg-teal-50 border border-teal-200 px-2 py-0.5 font-mono text-[11px] font-medium text-teal-800">
                      <MapPin className="w-3 h-3 text-teal-600" />
                      {m.rackLocation || "Rack A-01"}
                    </span>
                  </td>
                  <td className="px-4 py-3">{m.category.name}</td>
                  <td className="px-4 py-3">{m.manufacturer.name}</td>
                  <td className="px-4 py-3">
                    <div>{m.packSize}</div>
                    <div className="text-[11px] font-mono text-slate-400">
                      HSN {m.hsnCode} • {Number(m.gstRate)}% GST
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant={m.prescriptionType === "OTC" ? "neutral" : "warning"}>
                      {m.prescriptionType.replace(/_/g, " ")}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                    <span className={m.totalStock <= m.minReorderLevel ? "text-amber-600" : "text-navy-900"}>
                      {m.totalStock}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant={m.status === "ACTIVE" ? "success" : "neutral"}>{m.status}</Badge>
                  </td>
                  <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                    <Button size="sm" variant="ghost" onClick={() => setSelectedMed(m)}>
                      Details
                    </Button>
                    {can("medicines:manage") && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => openEdit(m)}>
                          Edit
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => toggleStatus(m)}>
                          {m.status === "ACTIVE" ? "Deactivate" : "Activate"}
                        </Button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Add / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => {
          stopCamera();
          setModalOpen(false);
        }}
        title={editing ? `Edit ${editing.name}` : "Add Medicine to Catalogue"}
        wide
      >
        <div className="mb-5 rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ScanBarcode className="w-4 h-4 text-teal-700" />
              <div>
                <div className="text-xs font-semibold text-navy-900">Scan medicine barcode</div>
                <div className="text-[11px] text-slate-500">
                  Scan via USB/Bluetooth scanner or camera to auto-fill medicine details
                </div>
              </div>
            </div>
            {cameraActive ? (
              <Button type="button" size="sm" variant="outline" onClick={stopCamera}>
                <X className="w-3.5 h-3.5" />
                Stop camera
              </Button>
            ) : (
              <Button type="button" size="sm" variant="outline" onClick={startCameraScan}>
                <Camera className="w-3.5 h-3.5" />
                Scan with camera
              </Button>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  lookupBarcode(scanInput);
                }
              }}
              placeholder="Scan or enter EAN-13 / GTIN barcode (press Enter)"
              className="flex-1 min-w-[200px] h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-mono text-slate-900 focus:border-teal-600 focus:outline-none"
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={scanningLookup || !scanInput.trim()}
              onClick={() => lookupBarcode(scanInput)}
            >
              {scanningLookup ? "Looking up..." : "Auto-fill"}
            </Button>
          </div>

          {cameraActive && (
            <div className="relative rounded-lg overflow-hidden border border-slate-300 bg-black max-h-56">
              <video ref={videoRef} playsInline muted className="w-full max-h-56 object-cover" />
              <div className="absolute inset-x-8 top-1/2 -translate-y-1/2 h-0.5 bg-teal-400/80" />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-500">Sample scans:</span>
            {OFFLINE_BARCODE_SAMPLES.map((s) => (
              <button
                key={s.barcode}
                type="button"
                onClick={() => lookupBarcode(s.barcode)}
                className="px-2 py-0.5 rounded border border-slate-200 bg-white hover:border-teal-600 text-slate-700 transition-colors"
              >
                {s.name}
              </button>
            ))}
          </div>

          {scanStatus && (
            <div className="rounded-lg bg-teal-50 border border-teal-200 px-3 py-2 text-xs text-teal-800">
              {scanStatus}
            </div>
          )}
        </div>

        <form onSubmit={handleSave} className="grid sm:grid-cols-2 gap-4">
          <Input label="Medicine Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label="Generic Name" required value={form.genericName} onChange={(e) => setForm({ ...form, genericName: e.target.value })} />
          <Input label="Brand Name" required value={form.brandName} onChange={(e) => setForm({ ...form, brandName: e.target.value })} />
          <Input label="Composition" required value={form.composition} onChange={(e) => setForm({ ...form, composition: e.target.value })} />
          <Select label="Category" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
          <Select label="Manufacturer" value={form.manufacturerId} onChange={(e) => setForm({ ...form, manufacturerId: e.target.value })}>
            {manufacturers.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </Select>
          <Input label="Dosage Form" required value={form.dosageForm} onChange={(e) => setForm({ ...form, dosageForm: e.target.value })} />
          <Input label="Strength" required value={form.strength} onChange={(e) => setForm({ ...form, strength: e.target.value })} />
          <Input label="Pack Size" required value={form.packSize} onChange={(e) => setForm({ ...form, packSize: e.target.value })} />
          <Input label="HSN Code" required value={form.hsnCode} onChange={(e) => setForm({ ...form, hsnCode: e.target.value })} />
          <Input label="GST Rate (%)" type="number" step="0.01" required value={form.gstRate} onChange={(e) => setForm({ ...form, gstRate: e.target.value })} />
          <Input label="Barcode" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} />
          <Select label="Prescription Classification" value={form.prescriptionType} onChange={(e) => setForm({ ...form, prescriptionType: e.target.value })}>
            <option value="OTC">OTC</option>
            <option value="SCHEDULE_H">Schedule H</option>
            <option value="SCHEDULE_H1">Schedule H1</option>
            <option value="SCHEDULE_X">Schedule X</option>
            <option value="NARCOTIC">Narcotic</option>
          </Select>
          <Input label="Min Reorder Level" type="number" required value={form.minReorderLevel} onChange={(e) => setForm({ ...form, minReorderLevel: e.target.value })} />
          <div className="sm:col-span-2 space-y-2">
            <Input
              label="Rack / Shelf Location"
              required
              value={form.rackLocation}
              onChange={(e) => setForm({ ...form, rackLocation: e.target.value })}
              placeholder="e.g. Rack A-01, Cold Fridge F-01"
            />
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-slate-500">Quick racks:</span>
              {RACK_SUGGESTIONS.map((rack) => (
                <button
                  key={rack}
                  type="button"
                  onClick={() => setForm({ ...form, rackLocation: rack })}
                  className={`px-2 py-0.5 rounded border transition-colors ${
                    form.rackLocation === rack
                      ? "bg-teal-600 text-white border-teal-600"
                      : "bg-white text-slate-700 border-slate-200 hover:border-teal-600"
                  }`}
                >
                  {rack}
                </button>
              ))}
            </div>
          </div>
          <div className="sm:col-span-2">
            <Input label="Storage Requirements" value={form.storageCondition} onChange={(e) => setForm({ ...form, storageCondition: e.target.value })} />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                stopCamera();
                setModalOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit">{editing ? "Save Changes" : "Create Medicine"}</Button>
          </div>
        </form>
      </Modal>

      {/* Medicine Details & Batch Stock Modal */}
      <Modal
        open={Boolean(selectedMed)}
        onClose={() => setSelectedMed(null)}
        title={selectedMed?.name || "Medicine Details"}
        subtitle={selectedMed ? `${selectedMed.medicineCode} • ${selectedMed.composition}` : ""}
        wide
      >
        {selectedMed && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <div><span className="text-slate-500 block">Rack Location</span><span className="font-mono font-semibold text-teal-700">{selectedMed.rackLocation || "Rack A-01"}</span></div>
              <div><span className="text-slate-500 block">Generic</span><span className="font-medium">{selectedMed.genericName}</span></div>
              <div><span className="text-slate-500 block">Storage</span><span className="font-medium">{selectedMed.storageCondition}</span></div>
              <div><span className="text-slate-500 block">Barcode</span><span className="font-mono">{selectedMed.barcode || "—"}</span></div>
              <div><span className="text-slate-500 block">Total Stock</span><span className="font-mono font-semibold text-teal-700">{selectedMed.totalStock}</span></div>
            </div>
            <div>
              <div className="font-semibold text-navy-900 mb-2">Active Batches (FEFO Order)</div>
              <table className="w-full text-left border border-slate-200 rounded-lg overflow-hidden">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Batch</th>
                    <th className="px-3 py-2">Rack</th>
                    <th className="px-3 py-2">Expiry</th>
                    <th className="px-3 py-2">MRP</th>
                    <th className="px-3 py-2">Selling Price</th>
                    <th className="px-3 py-2 text-right">Available</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedMed.batches.length === 0 ? (
                    <tr><td colSpan={6} className="px-3 py-4 text-center text-slate-500">No active batches</td></tr>
                  ) : (
                    selectedMed.batches.map((b) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2 font-mono">{b.batchNumber}</td>
                        <td className="px-3 py-2 font-mono text-teal-700">{b.storageLocation || selectedMed.rackLocation}</td>
                        <td className="px-3 py-2">{formatDate(b.expiryDate)}</td>
                        <td className="px-3 py-2 tabular-nums">{formatINR(b.mrp)}</td>
                        <td className="px-3 py-2 tabular-nums">{formatINR(b.sellingPrice)}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">{b.availableQty}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
