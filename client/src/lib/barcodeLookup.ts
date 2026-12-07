export interface BarcodeLookupDetails {
  name: string;
  genericName: string;
  brandName: string;
  categoryId?: string;
  manufacturerId?: string;
  categoryName?: string;
  manufacturerName?: string;
  composition: string;
  dosageForm: string;
  strength: string;
  packSize: string;
  hsnCode: string;
  gstRate: number;
  barcode: string;
  rackLocation?: string;
  prescriptionType: "OTC" | "SCHEDULE_H" | "SCHEDULE_H1" | "SCHEDULE_X" | "NARCOTIC";
  storageCondition: string;
  minReorderLevel: number;
  description: string;
}

export const OFFLINE_BARCODE_SAMPLES: Array<BarcodeLookupDetails> = [
  {
    barcode: "8901234500201",
    name: "Crocin Advance 650",
    genericName: "Paracetamol",
    brandName: "Crocin",
    categoryName: "Tablets",
    manufacturerName: "GSK Pharmaceuticals",
    composition: "Paracetamol IP 650mg",
    dosageForm: "Tablet",
    strength: "650mg",
    packSize: "15 Tabs",
    hsnCode: "30049099",
    gstRate: 12,
    prescriptionType: "OTC",
    storageCondition: "Store below 25°C in a dry place",
    minReorderLevel: 80,
    description: "Fast-release analgesic and antipyretic tablets",
  },
  {
    barcode: "8901234500202",
    name: "Allegra 120mg",
    genericName: "Fexofenadine Hydrochloride",
    brandName: "Allegra",
    categoryName: "Tablets",
    manufacturerName: "Sun Pharmaceutical",
    composition: "Fexofenadine Hydrochloride IP 120mg",
    dosageForm: "Tablet",
    strength: "120mg",
    packSize: "10 Tabs",
    hsnCode: "30049099",
    gstRate: 12,
    prescriptionType: "SCHEDULE_H",
    storageCondition: "Store below 30°C away from moisture",
    minReorderLevel: 50,
    description: "Non-drowsy antihistamine for allergic rhinitis",
  },
  {
    barcode: "8901234500203",
    name: "Shelcal 500",
    genericName: "Calcium + Vitamin D3",
    brandName: "Shelcal",
    categoryName: "Tablets",
    manufacturerName: "Cipla Ltd",
    composition: "Elemental Calcium 500mg + Cholecalciferol 250 IU",
    dosageForm: "Tablet",
    strength: "500mg",
    packSize: "15 Tabs",
    hsnCode: "30049099",
    gstRate: 12,
    prescriptionType: "OTC",
    storageCondition: "Store below 25°C in a dry place",
    minReorderLevel: 60,
    description: "Calcium and Vitamin D3 nutritional supplement",
  },
  {
    barcode: "8901234500204",
    name: "Montair LC",
    genericName: "Montelukast + Levocetirizine",
    brandName: "Montair",
    categoryName: "Tablets",
    manufacturerName: "Cipla Ltd",
    composition: "Montelukast Sodium 10mg + Levocetirizine 5mg",
    dosageForm: "Tablet",
    strength: "10mg/5mg",
    packSize: "15 Tabs",
    hsnCode: "30049099",
    gstRate: 12,
    prescriptionType: "SCHEDULE_H",
    storageCondition: "Store below 25°C protected from light",
    minReorderLevel: 60,
    description: "Leukotriene receptor antagonist and antihistamine combination",
  },
  {
    barcode: "8901491101837",
    name: "Moxikind-CV 625",
    genericName: "Amoxycillin + Clavulanic Acid",
    brandName: "Moxikind-CV",
    categoryName: "Tablets",
    manufacturerName: "Mankind Pharma",
    composition: "Amoxycillin 500mg + Clavulanic Acid 125mg",
    dosageForm: "Tablet",
    strength: "625mg",
    packSize: "10 Tabs",
    hsnCode: "30041020",
    gstRate: 12,
    prescriptionType: "SCHEDULE_H1",
    storageCondition: "Store below 25°C away from moisture",
    minReorderLevel: 50,
    description: "Broad-spectrum beta-lactamase inhibitor antibiotic",
  },
];

export function extractGtin(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, "");
  const gs1 = cleaned.match(/^(?:\(01\)|01)(\d{14})/);
  if (gs1) {
    return gs1[1].startsWith("0") ? gs1[1].slice(1) : gs1[1];
  }
  return cleaned;
}

export interface BrowserBarcodeDetector {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
}

export function createBarcodeDetector(): BrowserBarcodeDetector | null {
  const win = window as unknown as {
    BarcodeDetector?: new (opts: { formats: string[] }) => BrowserBarcodeDetector;
  };
  if (!win.BarcodeDetector) return null;
  try {
    return new win.BarcodeDetector({
      formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code"],
    });
  } catch {
    return null;
  }
}
