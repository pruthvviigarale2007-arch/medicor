import { Router } from "express";
import { BatchStatus, StockMovementType } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { createAuditLog, emitNotification } from "../lib/audit.js";
import { num } from "../lib/decimal.js";
import { authenticate, requirePermission, resolveTargetBranchId } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";

const router = Router();
router.use(authenticate);

export async function syncInventoryTotal(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  branchId: string,
  medicineId: string
) {
  const agg = await tx.medicineBatch.aggregate({
    where: {
      branchId,
      medicineId,
      status: "ACTIVE",
      expiryDate: { gt: new Date() },
      availableQty: { gt: 0 },
    },
    _sum: { availableQty: true },
  });

  const med = await tx.medicine.findUnique({
    where: { id: medicineId },
    select: { minReorderLevel: true, name: true },
  });

  const total = agg._sum.availableQty || 0;
  const inv = await tx.inventory.upsert({
    where: { branchId_medicineId: { branchId, medicineId } },
    update: { totalAvailableQty: total },
    create: {
      branchId,
      medicineId,
      totalAvailableQty: total,
      reorderLevel: med?.minReorderLevel || 50,
    },
  });

  if (med && total <= inv.reorderLevel) {
    await emitNotification({
      branchId,
      targetRole: "INVENTORY_MANAGER",
      type: "LOW_STOCK",
      severity: total === 0 ? "CRITICAL" : "WARNING",
      title: total === 0 ? `Out of stock: ${med.name}` : `Low stock: ${med.name}`,
      message: `${med.name} has ${total} units remaining (reorder level: ${inv.reorderLevel}).`,
      entityType: "Medicine",
      entityId: medicineId,
    });
  }

  return inv;
}

router.get("/", requirePermission("inventory:view"), async (req, res, next) => {
  try {
    const search = (req.query.search as string | undefined)?.trim();
    const lowStockOnly = req.query.lowStockOnly === "true";

    const inventories = await prisma.inventory.findMany({
      where: {
        ...(req.activeBranchId ? { branchId: req.activeBranchId } : {}),
        ...(search
          ? {
              medicine: {
                OR: [
                  { name: { contains: search, mode: "insensitive" } },
                  { genericName: { contains: search, mode: "insensitive" } },
                  { medicineCode: { contains: search, mode: "insensitive" } },
                ],
              },
            }
          : {}),
      },
      include: {
        branch: { select: { id: true, name: true, code: true } },
        medicine: {
          include: {
            category: { select: { name: true } },
            manufacturer: { select: { name: true } },
            batches: {
              where: {
                ...(req.activeBranchId ? { branchId: req.activeBranchId } : {}),
                availableQty: { gt: 0 },
              },
              orderBy: { expiryDate: "asc" },
            },
          },
        },
      },
      orderBy: { totalAvailableQty: "asc" },
    });

    const filtered = lowStockOnly
      ? inventories.filter((i) => i.totalAvailableQty <= i.reorderLevel)
      : inventories;

    const totalValuation = filtered.reduce((sum, inv) => {
      const val = inv.medicine.batches
        .filter((b) => b.branchId === inv.branchId)
        .reduce((bSum, b) => bSum + b.availableQty * num(b.purchasePrice), 0);
      return sum + val;
    }, 0);

    return res.json({ inventories: filtered, totalValuation: Number(totalValuation.toFixed(2)) });
  } catch (err) {
    next(err);
  }
});

router.get("/batches", requirePermission("inventory:view"), async (req, res, next) => {
  try {
    const medicineId = req.query.medicineId as string | undefined;
    const status = req.query.status as BatchStatus | undefined;

    const batches = await prisma.medicineBatch.findMany({
      where: {
        ...(req.activeBranchId ? { branchId: req.activeBranchId } : {}),
        ...(medicineId ? { medicineId } : {}),
        ...(status ? { status } : {}),
      },
      include: {
        medicine: { select: { id: true, name: true, genericName: true, medicineCode: true, gstRate: true } },
        branch: { select: { id: true, name: true, code: true } },
        supplier: { select: { id: true, companyName: true } },
      },
      orderBy: { expiryDate: "asc" },
    });

    return res.json({ batches });
  } catch (err) {
    next(err);
  }
});

const addBatchSchema = z.object({
  branchId: z.string().optional(),
  medicineId: z.string().min(1),
  supplierId: z.string().optional().nullable(),
  batchNumber: z.string().min(2).max(50),
  manufacturingDate: z.string().min(4),
  expiryDate: z.string().min(4),
  purchasePrice: z.coerce.number().positive(),
  mrp: z.coerce.number().positive(),
  sellingPrice: z.coerce.number().positive(),
  quantity: z.coerce.number().int().positive(),
  storageLocation: z.string().trim().optional(),
});

router.post("/batches", requirePermission("inventory:manage"), validateBody(addBatchSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof addBatchSchema>;
    const branchId = resolveTargetBranchId(req, data.branchId);
    if (!branchId) return res.status(400).json({ error: "Branch context is required" });

    const expDate = new Date(data.expiryDate);
    if (expDate <= new Date()) {
      return res.status(400).json({ error: "Cannot add already-expired batch as active stock" });
    }

    const medicine = await prisma.medicine.findUnique({ where: { id: data.medicineId } });
    if (!medicine) return res.status(404).json({ error: "Medicine not found" });

    const result = await prisma.$transaction(async (tx) => {
      const batch = await tx.medicineBatch.create({
        data: {
          batchNumber: data.batchNumber,
          medicineId: data.medicineId,
          branchId,
          supplierId: data.supplierId || null,
          manufacturingDate: new Date(data.manufacturingDate),
          expiryDate: expDate,
          purchasePrice: data.purchasePrice,
          mrp: data.mrp,
          sellingPrice: data.sellingPrice,
          gstRate: medicine.gstRate,
          initialQty: data.quantity,
          availableQty: data.quantity,
          storageLocation: data.storageLocation || medicine.rackLocation || "Rack A-01",
          status: "ACTIVE",
        },
      });

      await tx.stockMovement.create({
        data: {
          branchId,
          medicineId: data.medicineId,
          batchId: batch.id,
          movementType: "ADJUSTMENT_ADD",
          quantityDelta: data.quantity,
          balanceAfter: data.quantity,
          unitCost: data.purchasePrice,
          referenceType: "MANUAL_BATCH_ADD",
          referenceId: batch.id,
          reason: "Direct opening / stock entry",
          performedById: req.user!.id,
        },
      });

      const inv = await syncInventoryTotal(tx, branchId, data.medicineId);
      return { batch, inv };
    });

    await createAuditLog({
      userId: req.user!.id,
      branchId,
      action: "ADD_STOCK_BATCH",
      entityType: "MedicineBatch",
      entityId: result.batch.id,
      newValues: { batchNumber: data.batchNumber, quantity: data.quantity },
    });

    return res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

const adjustSchema = z.object({
  batchId: z.string().min(1),
  adjustmentType: z.enum(["ADJUSTMENT_ADD", "ADJUSTMENT_SUB", "DAMAGE_WRITE_OFF", "EXPIRED_QUARANTINE"]),
  quantity: z.coerce.number().int().positive(),
  reason: z.string().min(3),
});

router.post("/adjust", requirePermission("inventory:manage"), validateBody(adjustSchema), async (req, res, next) => {
  try {
    const { batchId, adjustmentType, quantity, reason } = req.body as z.infer<typeof adjustSchema>;

    const batch = await prisma.medicineBatch.findUnique({ where: { id: batchId } });
    if (!batch) return res.status(404).json({ error: "Batch not found" });

    if (req.activeBranchId && batch.branchId !== req.activeBranchId) {
      return res.status(403).json({ error: "Cannot adjust stock belonging to another branch" });
    }

    const delta = adjustmentType === "ADJUSTMENT_ADD" ? quantity : -quantity;
    const nextQty = batch.availableQty + delta;
    if (nextQty < 0) {
      return res.status(400).json({ error: "Insufficient batch quantity for reduction" });
    }

    let nextStatus = batch.status;
    if (adjustmentType === "EXPIRED_QUARANTINE") {
      nextStatus = "QUARANTINED";
    } else if (nextQty === 0) {
      nextStatus = "DEPLETED";
    } else if (nextQty > 0 && batch.status === "DEPLETED") {
      nextStatus = "ACTIVE";
    }

    const updated = await prisma.$transaction(async (tx) => {
      const b = await tx.medicineBatch.update({
        where: { id: batch.id },
        data: { availableQty: nextQty, status: nextStatus },
      });

      await tx.stockMovement.create({
        data: {
          branchId: batch.branchId,
          medicineId: batch.medicineId,
          batchId: batch.id,
          movementType: adjustmentType as StockMovementType,
          quantityDelta: delta,
          balanceAfter: nextQty,
          unitCost: batch.purchasePrice,
          referenceType: "STOCK_ADJUSTMENT",
          referenceId: batch.id,
          reason,
          performedById: req.user!.id,
        },
      });

      await syncInventoryTotal(tx, batch.branchId, batch.medicineId);
      return b;
    });

    await createAuditLog({
      userId: req.user!.id,
      branchId: batch.branchId,
      action: adjustmentType,
      entityType: "MedicineBatch",
      entityId: batch.id,
      oldValues: { availableQty: batch.availableQty, status: batch.status },
      newValues: { availableQty: nextQty, status: nextStatus, reason },
    });

    return res.json({ batch: updated });
  } catch (err) {
    next(err);
  }
});

router.patch("/reorder-level", requirePermission("inventory:manage"), async (req, res, next) => {
  try {
    const { branchId, medicineId, reorderLevel } = z
      .object({
        branchId: z.string().optional(),
        medicineId: z.string().min(1),
        reorderLevel: z.coerce.number().int().min(1),
      })
      .parse(req.body);
    const targetBranch = resolveTargetBranchId(req, branchId);
    if (!targetBranch) return res.status(400).json({ error: "Branch is required" });

    const inv = await prisma.inventory.upsert({
      where: { branchId_medicineId: { branchId: targetBranch, medicineId } },
      update: { reorderLevel },
      create: { branchId: targetBranch, medicineId, reorderLevel, totalAvailableQty: 0 },
    });

    return res.json({ inventory: inv });
  } catch (err) {
    next(err);
  }
});

router.post("/verify", requirePermission("inventory:verify"), async (req, res, next) => {
  try {
    const { batchId, physicalQty, notes } = z
      .object({
        batchId: z.string().min(1),
        physicalQty: z.coerce.number().int().min(0),
        notes: z.string().optional(),
      })
      .parse(req.body);

    const batch = await prisma.medicineBatch.findUnique({ where: { id: batchId } });
    if (!batch) return res.status(404).json({ error: "Batch not found" });

    const delta = physicalQty - batch.availableQty;

    const updated = await prisma.$transaction(async (tx) => {
      const b = await tx.medicineBatch.update({
        where: { id: batch.id },
        data: {
          availableQty: physicalQty,
          status: physicalQty === 0 ? "DEPLETED" : batch.status,
        },
      });

      await tx.stockMovement.create({
        data: {
          branchId: batch.branchId,
          medicineId: batch.medicineId,
          batchId: batch.id,
          movementType: "PHYSICAL_VERIFY",
          quantityDelta: delta,
          balanceAfter: physicalQty,
          unitCost: batch.purchasePrice,
          referenceType: "PHYSICAL_AUDIT",
          referenceId: batch.id,
          reason: notes || `Physical verification (variance: ${delta})`,
          performedById: req.user!.id,
        },
      });

      const inv = await syncInventoryTotal(tx, batch.branchId, batch.medicineId);
      await tx.inventory.update({
        where: { id: inv.id },
        data: { lastVerifiedAt: new Date() },
      });

      return b;
    });

    return res.json({ batch: updated, variance: delta });
  } catch (err) {
    next(err);
  }
});

router.get("/movements", requirePermission("inventory:view"), async (req, res, next) => {
  try {
    const movements = await prisma.stockMovement.findMany({
      where: req.activeBranchId ? { branchId: req.activeBranchId } : {},
      orderBy: { createdAt: "desc" },
      take: 150,
      include: {
        medicine: { select: { name: true, medicineCode: true } },
        batch: { select: { batchNumber: true } },
        branch: { select: { name: true, code: true } },
        performedBy: { select: { fullName: true } },
      },
    });
    return res.json({ movements });
  } catch (err) {
    next(err);
  }
});

router.get("/transfers", requirePermission("inventory:view"), async (req, res, next) => {
  try {
    const transfers = await prisma.stockTransfer.findMany({
      where: req.activeBranchId
        ? {
            OR: [
              { fromBranchId: req.activeBranchId },
              { toBranchId: req.activeBranchId },
            ],
          }
        : {},
      orderBy: { createdAt: "desc" },
      include: {
        fromBranch: { select: { id: true, name: true, code: true } },
        toBranch: { select: { id: true, name: true, code: true } },
        createdBy: { select: { fullName: true } },
        items: {
          include: {
            medicine: { select: { name: true, medicineCode: true } },
            batch: { select: { batchNumber: true, expiryDate: true } },
          },
        },
      },
    });
    return res.json({ transfers });
  } catch (err) {
    next(err);
  }
});

const transferSchema = z.object({
  fromBranchId: z.string().optional(),
  toBranchId: z.string().min(1),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        batchId: z.string().min(1),
        quantity: z.coerce.number().int().positive(),
      })
    )
    .min(1),
});

router.post("/transfers", requirePermission("inventory:transfer"), validateBody(transferSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof transferSchema>;
    const fromBranchId = resolveTargetBranchId(req, data.fromBranchId);
    if (!fromBranchId) return res.status(400).json({ error: "Source branch required" });
    if (fromBranchId === data.toBranchId) {
      return res.status(400).json({ error: "Source and destination branch must differ" });
    }

    const transfer = await prisma.$transaction(async (tx) => {
      const transferNumber = `TRF-${Date.now().toString().slice(-6)}`;
      const itemInputs = [];

      for (const line of data.items) {
        const batch = await tx.medicineBatch.findUnique({ where: { id: line.batchId } });
        if (!batch || batch.branchId !== fromBranchId) {
          throw new Error("Invalid source batch for branch");
        }
        if (batch.status !== "ACTIVE" || batch.expiryDate <= new Date()) {
          throw new Error(`Batch ${batch.batchNumber} cannot be transferred (expired or restricted)`);
        }
        if (batch.availableQty < line.quantity) {
          throw new Error(`Insufficient stock in batch ${batch.batchNumber}`);
        }

        const nextQty = batch.availableQty - line.quantity;
        await tx.medicineBatch.update({
          where: { id: batch.id },
          data: {
            availableQty: nextQty,
            status: nextQty === 0 ? "DEPLETED" : "ACTIVE",
          },
        });

        await tx.stockMovement.create({
          data: {
            branchId: fromBranchId,
            medicineId: batch.medicineId,
            batchId: batch.id,
            movementType: "TRANSFER_OUT",
            quantityDelta: -line.quantity,
            balanceAfter: nextQty,
            unitCost: batch.purchasePrice,
            referenceType: "STOCK_TRANSFER",
            referenceId: transferNumber,
            reason: `Transfer to branch ${data.toBranchId}`,
            performedById: req.user!.id,
          },
        });

        await syncInventoryTotal(tx, fromBranchId, batch.medicineId);

        itemInputs.push({
          medicineId: batch.medicineId,
          batchId: batch.id,
          quantity: line.quantity,
          unitCost: batch.purchasePrice,
          mrp: batch.mrp,
          sellingPrice: batch.sellingPrice,
        });
      }

      const trf = await tx.stockTransfer.create({
        data: {
          transferNumber,
          fromBranchId,
          toBranchId: data.toBranchId,
          status: "IN_TRANSIT",
          notes: data.notes,
          createdById: req.user!.id,
          items: { create: itemInputs },
        },
        include: { items: true, fromBranch: true, toBranch: true },
      });

      return trf;
    });

    await emitNotification({
      branchId: data.toBranchId,
      targetRole: "INVENTORY_MANAGER",
      type: "STOCK_TRANSFER",
      severity: "INFO",
      title: `Incoming stock transfer ${transfer.transferNumber}`,
      message: `Transfer dispatched from ${transfer.fromBranch.name} to ${transfer.toBranch.name}.`,
      entityType: "StockTransfer",
      entityId: transfer.id,
    });

    return res.status(201).json({ transfer });
  } catch (err) {
    next(err);
  }
});

router.patch("/transfers/:id/receive", requirePermission("inventory:transfer"), async (req, res, next) => {
  try {
    const transfer = await prisma.stockTransfer.findUnique({
      where: { id: String(req.params.id) },
      include: { items: { include: { batch: true } } },
    });
    if (!transfer) return res.status(404).json({ error: "Transfer not found" });
    if (transfer.status !== "IN_TRANSIT" && transfer.status !== "PENDING") {
      return res.status(400).json({ error: "Transfer is already finalized" });
    }

    const updated = await prisma.$transaction(async (tx) => {
      for (const item of transfer.items) {
        const srcBatch = item.batch;
        const existingDestBatch = await tx.medicineBatch.findUnique({
          where: {
            medicineId_branchId_batchNumber: {
              medicineId: item.medicineId,
              branchId: transfer.toBranchId,
              batchNumber: srcBatch.batchNumber,
            },
          },
        });

        let destBatchId: string;
        let balanceAfter: number;

        if (existingDestBatch) {
          balanceAfter = existingDestBatch.availableQty + item.quantity;
          await tx.medicineBatch.update({
            where: { id: existingDestBatch.id },
            data: { availableQty: balanceAfter, status: "ACTIVE" },
          });
          destBatchId = existingDestBatch.id;
        } else {
          const created = await tx.medicineBatch.create({
            data: {
              batchNumber: srcBatch.batchNumber,
              medicineId: item.medicineId,
              branchId: transfer.toBranchId,
              supplierId: srcBatch.supplierId,
              manufacturingDate: srcBatch.manufacturingDate,
              expiryDate: srcBatch.expiryDate,
              purchasePrice: item.unitCost,
              mrp: item.mrp,
              sellingPrice: item.sellingPrice,
              gstRate: srcBatch.gstRate,
              initialQty: item.quantity,
              availableQty: item.quantity,
              storageLocation: srcBatch.storageLocation,
              status: "ACTIVE",
            },
          });
          destBatchId = created.id;
          balanceAfter = item.quantity;
        }

        await tx.stockMovement.create({
          data: {
            branchId: transfer.toBranchId,
            medicineId: item.medicineId,
            batchId: destBatchId,
            movementType: "TRANSFER_IN",
            quantityDelta: item.quantity,
            balanceAfter,
            unitCost: item.unitCost,
            referenceType: "STOCK_TRANSFER",
            referenceId: transfer.transferNumber,
            reason: `Received from ${transfer.fromBranchId}`,
            performedById: req.user!.id,
          },
        });

        await syncInventoryTotal(tx, transfer.toBranchId, item.medicineId);
      }

      return tx.stockTransfer.update({
        where: { id: transfer.id },
        data: {
          status: "RECEIVED",
          approvedById: req.user!.id,
          receivedAt: new Date(),
        },
      });
    });

    return res.json({ transfer: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
