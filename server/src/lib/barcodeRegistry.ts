export interface BarcodeMedicineTemplate {
  barcode: string;
  name: string;
  genericName: string;
  brandName: string;
  categoryName: string;
  manufacturerName: string;
  composition: string;
  dosageForm: string;
  strength: string;
  packSize: string;
  hsnCode: string;
  gstRate: number;
  prescriptionType: "OTC" | "SCHEDULE_H" | "SCHEDULE_H1" | "SCHEDULE_X" | "NARCOTIC";
  storageCondition: string;
  minReorderLevel: number;
  description: string;
}

export const PHARMA_BARCODE_REGISTRY: BarcodeMedicineTemplate[] = [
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
    barcode: "8901234500205",
    name: "Omez 20 Capsule",
    genericName: "Omeprazole",
    brandName: "Omez",
    categoryName: "Capsules",
    manufacturerName: "Dr. Reddy's Laboratories",
    composition: "Omeprazole IP 20mg",
    dosageForm: "Capsule",
    strength: "20mg",
    packSize: "20 Caps",
    hsnCode: "30049099",
    gstRate: 12,
    prescriptionType: "SCHEDULE_H",
    storageCondition: "Store below 25°C in a dry place",
    minReorderLevel: 70,
    description: "Proton pump inhibitor for acid reflux and peptic ulcer",
  },
  {
    barcode: "8901234500206",
    name: "Volini Pain Relief Gel",
    genericName: "Diclofenac + Linseed Oil + Methyl Salicylate",
    brandName: "Volini",
    categoryName: "Ointments",
    manufacturerName: "Sun Pharmaceutical",
    composition: "Diclofenac Diethylamine 1.16% w/w + Menthol 5%",
    dosageForm: "Gel",
    strength: "1.16%",
    packSize: "75g Tube",
    hsnCode: "30049099",
    gstRate: 12,
    prescriptionType: "OTC",
    storageCondition: "Store below 30°C. Do not freeze.",
    minReorderLevel: 40,
    description: "Topical musculoskeletal analgesic gel",
  },
  {
    barcode: "8901234500207",
    name: "Digene Mint Gel",
    genericName: "Magaldrate + Simethicone",
    brandName: "Digene",
    categoryName: "Syrups",
    manufacturerName: "Abbott Healthcare",
    composition: "Dried Aluminium Hydroxide + Magnesium Hydroxide + Simethicone",
    dosageForm: "Syrup",
    strength: "200ml",
    packSize: "200ml Bottle",
    hsnCode: "30049099",
    gstRate: 12,
    prescriptionType: "OTC",
    storageCondition: "Store below 25°C. Shake well before use.",
    minReorderLevel: 45,
    description: "Antacid and antiflatulent oral suspension",
  },
  {
    barcode: "8901234500208",
    name: "Glycomet 500 SR",
    genericName: "Metformin Hydrochloride",
    brandName: "Glycomet",
    categoryName: "Tablets",
    manufacturerName: "Mankind Pharma",
    composition: "Metformin Hydrochloride IP 500mg Sustained Release",
    dosageForm: "Tablet",
    strength: "500mg",
    packSize: "20 Tabs",
    hsnCode: "30049099",
    gstRate: 12,
    prescriptionType: "SCHEDULE_H",
    storageCondition: "Store below 25°C in a dry place",
    minReorderLevel: 90,
    description: "Oral biguanide antihyperglycemic for Type 2 diabetes",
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
  {
    barcode: "8901148204105",
    name: "Calpol 500",
    genericName: "Paracetamol",
    brandName: "Calpol",
    categoryName: "Tablets",
    manufacturerName: "GSK Pharmaceuticals",
    composition: "Paracetamol IP 500mg",
    dosageForm: "Tablet",
    strength: "500mg",
    packSize: "15 Tabs",
    hsnCode: "30049099",
    gstRate: 12,
    prescriptionType: "OTC",
    storageCondition: "Store below 25°C in a dry place",
    minReorderLevel: 80,
    description: "Analgesic and antipyretic tablets",
  },
];

// Normalize GS1-128 barcodes (extract GTIN after AI (01) if scanned from a 2D/GS1 pharmacy label)
export function extractGtinFromScan(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, "");
  const gs1Match = cleaned.match(/^(?:\(01\)|01)(\d{14})/);
  if (gs1Match) {
    // Strip leading '0' if EAN-13
    return gs1Match[1].startsWith("0") ? gs1Match[1].slice(1) : gs1Match[1];
  }
  return cleaned;
}
