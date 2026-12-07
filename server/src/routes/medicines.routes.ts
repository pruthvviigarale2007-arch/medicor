import { Router } from "express";
import { PrescriptionClassification } from "@prisma/client";
import { z } from "zod";
import * as XLSX from "xlsx";
import { prisma } from "../lib/prisma.js";
import { createAuditLog } from "../lib/audit.js";
import { extractGtinFromScan, PHARMA_BARCODE_REGISTRY } from "../lib/barcodeRegistry.js";
import { buildMedicineSearchWhere, matchesNormalizedQuery } from "../lib/medicineSearch.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { uploadSpreadsheet } from "../middleware/upload.js";
import { validateBody } from "../middleware/validate.js";

const router = Router();
router.use(authenticate);

const medicineSchema = z.object({
  medicineCode: z.string().min(1).max(40).optional(),
  name: z.string().trim().min(1).max(160),
  genericName: z.string().trim().min(1).max(160),
  brandName: z.string().trim().min(1).max(160),
  categoryId: z.string().optional(),
  manufacturerId: z.string().optional(),
  composition: z.string().trim().min(1),
  dosageForm: z.string().trim().min(1),
  strength: z.string().trim().min(1),
  packSize: z.string().trim().min(1),
  hsnCode: z.string().trim().min(1).max(16),
  gstRate: z.coerce.number().min(0).max(28),
  barcode: z.string().optional().nullable(),
  prescriptionType: z.nativeEnum(PrescriptionClassification).default("OTC"),
  description: z.string().optional().nullable(),
  rackLocation: z.string().trim().min(1).max(60).optional().default("Rack A-01"),
  storageCondition: z.string().optional().default("Store below 25°C in a dry place"),
  minReorderLevel: z.coerce.number().int().min(1).default(50),
});

router.get("/meta/categories", requirePermission("medicines:view"), async (_req, res, next) => {
  try {
    const categories = await prisma.category.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { medicines: true } } },
    });
    return res.json({ categories });
  } catch (err) {
    next(err);
  }
});

router.post("/meta/categories", requirePermission("medicines:manage"), async (req, res, next) => {
  try {
    const { name, description, gstDefaultRate } = z
      .object({
        name: z.string().min(2),
        description: z.string().optional(),
        gstDefaultRate: z.coerce.number().min(0).max(28).default(12),
      })
      .parse(req.body);
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    const category = await prisma.category.create({
      data: { name, slug, description, gstDefaultRate },
    });
    return res.status(201).json({ category });
  } catch (err) {
    next(err);
  }
});

router.get("/meta/manufacturers", requirePermission("medicines:view"), async (_req, res, next) => {
  try {
    const manufacturers = await prisma.manufacturer.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { medicines: true } } },
    });
    return res.json({ manufacturers });
  } catch (err) {
    next(err);
  }
});

router.post("/meta/manufacturers", requirePermission("medicines:manage"), async (req, res, next) => {
  try {
    const data = z
      .object({
        name: z.string().min(2),
        code: z.string().min(2).max(20),
        country: z.string().default("India"),
        contactEmail: z.string().email().optional().or(z.literal("")),
        phone: z.string().optional(),
      })
      .parse(req.body);
    const manufacturer = await prisma.manufacturer.create({
      data: {
        ...data,
        contactEmail: data.contactEmail || null,
      },
    });
    return res.status(201).json({ manufacturer });
  } catch (err) {
    next(err);
  }
});

router.get("/export", requirePermission("medicines:view"), async (req, res, next) => {
  try {
    const medicines = await prisma.medicine.findMany({
      where: { deletedAt: null },
      include: { category: true, manufacturer: true, inventories: true },
      orderBy: { name: "asc" },
    });

    const rows = medicines.map((m) => ({
      "Medicine Code": m.medicineCode,
      "Medicine Name": m.name,
      "Generic Name": m.genericName,
      "Brand Name": m.brandName,
      Category: m.category.name,
      Manufacturer: m.manufacturer.name,
      Composition: m.composition,
      "Dosage Form": m.dosageForm,
      Strength: m.strength,
      "Pack Size": m.packSize,
      "HSN Code": m.hsnCode,
      "GST %": Number(m.gstRate),
      Barcode: m.barcode || "",
      "Rack Location": m.rackLocation,
      "Prescription Type": m.prescriptionType,
      "Reorder Level": m.minReorderLevel,
      "Total Stock": m.inventories.reduce((acc, inv) => acc + inv.totalAvailableQty, 0),
      Status: m.status,
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, "Medicines");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader("Content-Disposition", 'attachment; filename="medicore-catalogue.xlsx"');
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
});

router.post(
  "/import",
  requirePermission("medicines:manage"),
  uploadSpreadsheet.single("file"),
  async (req, res, next) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "Excel or CSV file is required" });
      }
      const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet);

      let importedCount = 0;
      const errors: string[] = [];

      const [categories, manufacturers] = await Promise.all([
        prisma.category.findMany(),
        prisma.manufacturer.findMany(),
      ]);

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const name = String(r["Medicine Name"] || r["name"] || "").trim();
        const genericName = String(r["Generic Name"] || r["genericName"] || name).trim();
        if (!name) {
          errors.push(`Row ${i + 2}: Missing medicine name`);
          continue;
        }
        const catName = String(r["Category"] || r["category"] || "Tablets").trim();
        let cat = categories.find((c) => c.name.toLowerCase() === catName.toLowerCase());
        if (!cat) cat = categories[0];

        const mfgName = String(r["Manufacturer"] || r["manufacturer"] || "").trim();
        let mfg = manufacturers.find((m) => m.name.toLowerCase() === mfgName.toLowerCase());
        if (!mfg) mfg = manufacturers[0];

        if (!cat || !mfg) {
          errors.push(`Row ${i + 2}: Missing category or manufacturer`);
          continue;
        }

        const code =
          String(r["Medicine Code"] || r["medicineCode"] || "").trim() ||
          `MED-${Date.now().toString().slice(-5)}-${i + 1}`;

        await prisma.medicine.upsert({
          where: { medicineCode: code },
          update: {
            name,
            genericName,
            brandName: String(r["Brand Name"] || r["brandName"] || name),
            composition: String(r["Composition"] || genericName),
            dosageForm: String(r["Dosage Form"] || "Tablet"),
            strength: String(r["Strength"] || "500mg"),
            packSize: String(r["Pack Size"] || "10 Tabs"),
            hsnCode: String(r["HSN Code"] || "30049099"),
            gstRate: Number(r["GST %"] || 12),
            rackLocation: String(r["Rack Location"] || r["rackLocation"] || r["Rack"] || "Rack A-01").trim(),
          },
          create: {
            medicineCode: code,
            name,
            genericName,
            brandName: String(r["Brand Name"] || r["brandName"] || name),
            categoryId: cat.id,
            manufacturerId: mfg.id,
            composition: String(r["Composition"] || genericName),
            dosageForm: String(r["Dosage Form"] || "Tablet"),
            strength: String(r["Strength"] || "500mg"),
            packSize: String(r["Pack Size"] || "10 Tabs"),
            hsnCode: String(r["HSN Code"] || "30049099"),
            gstRate: Number(r["GST %"] || 12),
            barcode: r["Barcode"] ? String(r["Barcode"]) : null,
            rackLocation: String(r["Rack Location"] || r["rackLocation"] || r["Rack"] || "Rack A-01").trim(),
            minReorderLevel: Number(r["Reorder Level"] || 50),
          },
        });
        importedCount++;
      }

      await createAuditLog({
        userId: req.user!.id,
        branchId: req.activeBranchId,
        action: "IMPORT_MEDICINES",
        entityType: "Medicine",
        entityId: "bulk",
        newValues: { importedCount, errorsCount: errors.length },
      });

      return res.json({ importedCount, errors });
    } catch (err) {
      next(err);
    }
  }
);

router.get("/", requirePermission("medicines:view"), async (req, res, next) => {
  try {
    const search = (req.query.search as string | undefined)?.trim();
    const categoryId = req.query.categoryId as string | undefined;
    const manufacturerId = req.query.manufacturerId as string | undefined;
    const rackLocation = (req.query.rackLocation as string | undefined)?.trim();
    const status = req.query.status as string | undefined;
    const sortBy = (req.query.sortBy as string | undefined) || "name";
    const sortDir = req.query.sortDir === "desc" ? "desc" : "asc";

    const baseWhere: Record<string, unknown> = { deletedAt: null };
    if (categoryId) baseWhere.categoryId = categoryId;
    if (manufacturerId) baseWhere.manufacturerId = manufacturerId;
    if (rackLocation) baseWhere.rackLocation = { equals: rackLocation, mode: "insensitive" };
    if (status && (status === "ACTIVE" || status === "INACTIVE")) baseWhere.status = status;

    const where: Record<string, unknown> = { ...baseWhere };
    if (search) {
      Object.assign(where, buildMedicineSearchWhere(search) || {});
    }

    const orderBy =
      sortBy === "medicineCode"
        ? { medicineCode: sortDir as "asc" | "desc" }
        : sortBy === "rackLocation"
        ? { rackLocation: sortDir as "asc" | "desc" }
        : sortBy === "createdAt"
        ? { createdAt: sortDir as "asc" | "desc" }
        : { name: sortDir as "asc" | "desc" };

    const includeConfig = {
      category: true,
      manufacturer: true,
      inventories: {
        where: req.activeBranchId ? { branchId: req.activeBranchId } : {},
        include: { branch: { select: { id: true, name: true, code: true } } },
      },
      batches: {
        where: {
          ...(req.activeBranchId ? { branchId: req.activeBranchId } : {}),
          availableQty: { gt: 0 },
        },
        orderBy: { expiryDate: "asc" as const },
        take: 5,
      },
    };

    let [medicines, distinctRacks] = await Promise.all([
      prisma.medicine.findMany({
        where,
        orderBy,
        include: includeConfig,
      }),
      prisma.medicine.findMany({
        where: { deletedAt: null },
        distinct: ["rackLocation"],
        select: { rackLocation: true },
        orderBy: { rackLocation: "asc" },
      }),
    ]);

    if (search && medicines.length === 0) {
      const candidates = await prisma.medicine.findMany({
        where: baseWhere,
        orderBy,
        include: includeConfig,
      });
      medicines = candidates.filter((m) =>
        matchesNormalizedQuery(
          [m.name, m.genericName, m.brandName, m.strength, m.medicineCode, m.rackLocation, m.barcode],
          search
        )
      );
    }

    const formatted = medicines.map((m) => ({
      ...m,
      totalStock: m.inventories.reduce((acc, inv) => acc + inv.totalAvailableQty, 0),
    }));

    return res.json({
      medicines: formatted,
      racks: distinctRacks.map((r) => r.rackLocation).filter(Boolean),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/barcode-lookup/:barcode", requirePermission("medicines:view"), async (req, res, next) => {
  try {
    const raw = String(req.params.barcode || "");
    const barcode = extractGtinFromScan(raw);
    if (!barcode) {
      return res.status(400).json({ error: "Barcode is required" });
    }

    // 1. Check existing catalogue in PostgreSQL
    const existing = await prisma.medicine.findFirst({
      where: {
        deletedAt: null,
        OR: [{ barcode }, { barcode: raw.trim() }, { medicineCode: barcode }],
      },
      include: { category: true, manufacturer: true },
    });

    if (existing) {
      return res.json({
        found: true,
        source: "catalogue",
        existingMedicineId: existing.id,
        barcode: existing.barcode || barcode,
        details: {
          name: existing.name,
          genericName: existing.genericName,
          brandName: existing.brandName,
          categoryId: existing.categoryId,
          manufacturerId: existing.manufacturerId,
          composition: existing.composition,
          dosageForm: existing.dosageForm,
          strength: existing.strength,
          packSize: existing.packSize,
          hsnCode: existing.hsnCode,
          gstRate: Number(existing.gstRate),
          barcode: existing.barcode || barcode,
          rackLocation: existing.rackLocation,
          prescriptionType: existing.prescriptionType,
          storageCondition: existing.storageCondition,
          minReorderLevel: existing.minReorderLevel,
          description: existing.description || "",
        },
      });
    }

    // 2. Check built-in pharmaceutical barcode registry
    const regMatch = PHARMA_BARCODE_REGISTRY.find((r) => r.barcode === barcode);
    if (regMatch) {
      const [cat, mfg] = await Promise.all([
        prisma.category.findFirst({
          where: { name: { equals: regMatch.categoryName, mode: "insensitive" } },
        }),
        prisma.manufacturer.findFirst({
          where: { name: { contains: regMatch.manufacturerName.split(" ")[0], mode: "insensitive" } },
        }),
      ]);

      return res.json({
        found: true,
        source: "registry",
        barcode,
        details: {
          name: regMatch.name,
          genericName: regMatch.genericName,
          brandName: regMatch.brandName,
          categoryId: cat?.id || "",
          manufacturerId: mfg?.id || "",
          composition: regMatch.composition,
          dosageForm: regMatch.dosageForm,
          strength: regMatch.strength,
          packSize: regMatch.packSize,
          hsnCode: regMatch.hsnCode,
          gstRate: regMatch.gstRate,
          barcode,
          prescriptionType: regMatch.prescriptionType,
          storageCondition: regMatch.storageCondition,
          minReorderLevel: regMatch.minReorderLevel,
          description: regMatch.description,
        },
      });
    }

    // 3. Fallback external lookup (OpenFDA NDC / OpenProductFacts) with strict 2.5s timeout
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const upcResp = await fetch(
        `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json`,
        { signal: controller.signal }
      );
      clearTimeout(timer);

      if (upcResp.ok) {
        const upcJson = (await upcResp.json()) as {
          status?: number;
          product?: { product_name?: string; brands?: string; quantity?: string; generic_name?: string };
        };
        if (upcJson.status === 1 && upcJson.product?.product_name) {
          return res.json({
            found: true,
            source: "external",
            barcode,
            details: {
              name: upcJson.product.product_name,
              genericName: upcJson.product.generic_name || upcJson.product.product_name,
              brandName: upcJson.product.brands || upcJson.product.product_name.split(" ")[0],
              composition: upcJson.product.generic_name || upcJson.product.product_name,
              dosageForm: "Pack",
              strength: upcJson.product.quantity || "Standard",
              packSize: upcJson.product.quantity || "1 Pack",
              hsnCode: "30049099",
              gstRate: 12,
              barcode,
              prescriptionType: "OTC",
              storageCondition: "Store below 25°C in a dry place",
              minReorderLevel: 50,
              description: "",
            },
          });
        }
      }
    } catch {
      // ignore network/timeout if offline or blocked
    }

    return res.json({
      found: false,
      source: "none",
      barcode,
      details: null,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", requirePermission("medicines:view"), async (req, res, next) => {
  try {
    const medicine = await prisma.medicine.findUnique({
      where: { id: String(req.params.id) },
      include: {
        category: true,
        manufacturer: true,
        inventories: { include: { branch: true } },
        batches: {
          where: req.activeBranchId ? { branchId: req.activeBranchId } : {},
          orderBy: { expiryDate: "asc" },
          include: { branch: true, supplier: { select: { id: true, companyName: true } } },
        },
      },
    });
    if (!medicine || medicine.deletedAt) {
      return res.status(404).json({ error: "Medicine not found" });
    }
    return res.json({ medicine });
  } catch (err) {
    next(err);
  }
});

router.post("/", requirePermission("medicines:manage"), validateBody(medicineSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof medicineSchema>;
    const medicineCode =
      data.medicineCode || `MED-${Math.floor(100000 + Math.random() * 900000)}`;

    let categoryId = data.categoryId;
    if (!categoryId) {
      const firstCat = await prisma.category.findFirst({ select: { id: true } });
      if (!firstCat) return res.status(400).json({ error: "No medicine category exists" });
      categoryId = firstCat.id;
    }

    let manufacturerId = data.manufacturerId;
    if (!manufacturerId) {
      const firstMfg = await prisma.manufacturer.findFirst({ select: { id: true } });
      if (!firstMfg) return res.status(400).json({ error: "No manufacturer exists" });
      manufacturerId = firstMfg.id;
    }

    const medicine = await prisma.medicine.create({
      data: {
        ...data,
        categoryId,
        manufacturerId,
        medicineCode,
        barcode: data.barcode || null,
      },
      include: { category: true, manufacturer: true },
    });

    await createAuditLog({
      userId: req.user!.id,
      branchId: req.activeBranchId,
      action: "CREATE_MEDICINE",
      entityType: "Medicine",
      entityId: medicine.id,
      newValues: { medicineCode, name: medicine.name },
    });

    return res.status(201).json({ medicine });
  } catch (err) {
    next(err);
  }
});

router.put("/:id", requirePermission("medicines:manage"), validateBody(medicineSchema.partial()), async (req, res, next) => {
  try {
    const existing = await prisma.medicine.findUnique({ where: { id: String(req.params.id) } });
    if (!existing || existing.deletedAt) {
      return res.status(404).json({ error: "Medicine not found" });
    }

    const updated = await prisma.medicine.update({
      where: { id: existing.id },
      data: req.body,
      include: { category: true, manufacturer: true },
    });

    if (typeof req.body.rackLocation === "string" && req.body.rackLocation.trim()) {
      await prisma.medicineBatch.updateMany({
        where: {
          medicineId: existing.id,
          status: "ACTIVE",
          ...(req.activeBranchId ? { branchId: req.activeBranchId } : {}),
        },
        data: { storageLocation: req.body.rackLocation.trim() },
      });
    }

    await createAuditLog({
      userId: req.user!.id,
      branchId: req.activeBranchId,
      action: "UPDATE_MEDICINE",
      entityType: "Medicine",
      entityId: updated.id,
      oldValues: { name: existing.name, gstRate: existing.gstRate },
      newValues: { name: updated.name, gstRate: updated.gstRate },
    });

    return res.json({ medicine: updated });
  } catch (err) {
    next(err);
  }
});

router.patch("/:id/status", requirePermission("medicines:manage"), async (req, res, next) => {
  try {
    const { status } = z.object({ status: z.enum(["ACTIVE", "INACTIVE"]) }).parse(req.body);
    const updated = await prisma.medicine.update({
      where: { id: String(req.params.id) },
      data: { status },
    });
    await createAuditLog({
      userId: req.user!.id,
      branchId: req.activeBranchId,
      action: "TOGGLE_MEDICINE_STATUS",
      entityType: "Medicine",
      entityId: updated.id,
      newValues: { status },
    });
    return res.json({ medicine: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
