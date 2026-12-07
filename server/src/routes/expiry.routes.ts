import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { createAuditLog, emitNotification } from "../lib/audit.js";
import { num, roundMoney } from "../lib/decimal.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { syncInventoryTotal } from "./inventory.routes.js";

const router = Router();
router.use(authenticate);

router.get("/summary", requirePermission("expiry:view"), async (req, res, next) => {
  try {
    const now = new Date();
    const d30 = new Date(now.getTime() + 30 * 86400000);
    const d60 = new Date(now.getTime() + 60 * 86400000);
    const d90 = new Date(now.getTime() + 90 * 86400000);

    const batches = await prisma.medicineBatch.findMany({
      where: {
        ...(req.activeBranchId ? { branchId: req.activeBranchId } : {}),
        availableQty: { gt: 0 },
      },
      include: {
        medicine: { select: { id: true, name: true, genericName: true, medicineCode: true } },
        branch: { select: { id: true, name: true, code: true } },
        supplier: { select: { id: true, companyName: true } },
      },
      orderBy: { expiryDate: "asc" },
    });

    const expired = [];
    const within30 = [];
    const within60 = [];
    const within90 = [];
    const quarantined = [];

    let expiredLossValue = 0;
    let atRiskValue90 = 0;

    for (const b of batches) {
      const value = roundMoney(b.availableQty * num(b.purchasePrice));
      const row = {
        ...b,
        purchasePrice: num(b.purchasePrice),
        mrp: num(b.mrp),
        sellingPrice: num(b.sellingPrice),
        stockValue: value,
        daysToExpiry: Math.ceil((b.expiryDate.getTime() - now.getTime()) / 86400000),
      };

      if (b.status === "QUARANTINED" || b.status === "RECALLED") {
        quarantined.push(row);
        expiredLossValue = roundMoney(expiredLossValue + value);
      } else if (b.expiryDate <= now || b.status === "EXPIRED") {
        expired.push(row);
        expiredLossValue = roundMoney(expiredLossValue + value);
      } else if (b.expiryDate <= d30) {
        within30.push(row);
        atRiskValue90 = roundMoney(atRiskValue90 + value);
      } else if (b.expiryDate <= d60) {
        within60.push(row);
        atRiskValue90 = roundMoney(atRiskValue90 + value);
      } else if (b.expiryDate <= d90) {
        within90.push(row);
        atRiskValue90 = roundMoney(atRiskValue90 + value);
      }
    }

    return res.json({
      counts: {
        expired: expired.length,
        within30: within30.length,
        within60: within60.length,
        within90: within90.length,
        quarantined: quarantined.length,
      },
      lossSummary: {
        expiredLossValue,
        atRiskValue90,
      },
      expired,
      within30,
      within60,
      within90,
      quarantined,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/:batchId/quarantine", requirePermission("expiry:manage"), async (req, res, next) => {
  try {
    const { reason } = z.object({ reason: z.string().min(3).default("Expired / near-expiry isolation") }).parse(req.body);
    const batch = await prisma.medicineBatch.findUnique({
      where: { id: String(req.params.batchId) },
      include: { medicine: { select: { name: true } } },
    });
    if (!batch) return res.status(404).json({ error: "Batch not found" });

    const updated = await prisma.$transaction(async (tx) => {
      const b = await tx.medicineBatch.update({
        where: { id: batch.id },
        data: { status: "QUARANTINED" },
      });
      await tx.stockMovement.create({
        data: {
          branchId: batch.branchId,
          medicineId: batch.medicineId,
          batchId: batch.id,
          movementType: "EXPIRED_QUARANTINE",
          quantityDelta: 0,
          balanceAfter: batch.availableQty,
          unitCost: batch.purchasePrice,
          referenceType: "EXPIRY_ISOLATION",
          referenceId: batch.id,
          reason,
          performedById: req.user!.id,
        },
      });
      await syncInventoryTotal(tx, batch.branchId, batch.medicineId);
      return b;
    });

    await emitNotification({
      branchId: batch.branchId,
      targetRole: "BRANCH_MANAGER",
      type: "EXPIRED",
      severity: "CRITICAL",
      title: `Batch ${batch.batchNumber} quarantined`,
      message: `${batch.medicine.name} (${batch.availableQty} units) moved to expiry quarantine.`,
      entityType: "MedicineBatch",
      entityId: batch.id,
    });

    await createAuditLog({
      userId: req.user!.id,
      branchId: batch.branchId,
      action: "QUARANTINE_BATCH",
      entityType: "MedicineBatch",
      entityId: batch.id,
      newValues: { status: "QUARANTINED", reason },
    });

    return res.json({ batch: updated });
  } catch (err) {
    next(err);
  }
});

router.post("/:batchId/return-supplier", requirePermission("expiry:manage"), async (req, res, next) => {
  try {
    const { reason } = z.object({ reason: z.string().min(3).default("Expired / near-expiry return to supplier") }).parse(req.body);
    const batch = await prisma.medicineBatch.findUnique({ where: { id: String(req.params.batchId) } });
    if (!batch) return res.status(404).json({ error: "Batch not found" });
    if (!batch.supplierId) return res.status(400).json({ error: "No supplier linked to this batch" });
    if (batch.availableQty <= 0) return res.status(400).json({ error: "No available quantity to return" });

    const pr = await prisma.$transaction(async (tx) => {
      const qty = batch.availableQty;
      const credit = roundMoney(num(batch.purchasePrice) * qty);

      await tx.medicineBatch.update({
        where: { id: batch.id },
        data: { availableQty: 0, status: "DEPLETED" },
      });

      await tx.stockMovement.create({
        data: {
          branchId: batch.branchId,
          medicineId: batch.medicineId,
          batchId: batch.id,
          movementType: "PURCHASE_RETURN_OUT",
          quantityDelta: -qty,
          balanceAfter: 0,
          unitCost: batch.purchasePrice,
          referenceType: "EXPIRY_SUPPLIER_RETURN",
          referenceId: batch.id,
          reason,
          performedById: req.user!.id,
        },
      });

      const created = await tx.purchaseReturn.create({
        data: {
          returnNumber: `EPR-${Date.now().toString().slice(-6)}`,
          supplierId: batch.supplierId!,
          branchId: batch.branchId,
          totalCredit: credit,
          reason,
          status: "APPROVED",
          processedById: req.user!.id,
          items: {
            create: [
              {
                batchId: batch.id,
                quantity: qty,
                unitCost: batch.purchasePrice,
                lineCredit: credit,
              },
            ],
          },
        },
      });

      await tx.supplier.update({
        where: { id: batch.supplierId! },
        data: { currentBalance: { decrement: credit } },
      });

      await syncInventoryTotal(tx, batch.branchId, batch.medicineId);
      return created;
    });

    return res.status(201).json({ purchaseReturn: pr });
  } catch (err) {
    next(err);
  }
});

export default router;
