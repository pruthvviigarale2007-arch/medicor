import { Router } from "express";
import { PurchaseOrderStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { createAuditLog, emitNotification } from "../lib/audit.js";
import { num, roundMoney } from "../lib/decimal.js";
import { authenticate, requirePermission, resolveTargetBranchId } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { syncInventoryTotal } from "./inventory.routes.js";

const router = Router();
router.use(authenticate);

router.get("/", requirePermission("purchases:view"), async (req, res, next) => {
  try {
    const status = req.query.status as PurchaseOrderStatus | undefined;
    const where: Record<string, unknown> = {
      ...(req.activeBranchId ? { branchId: req.activeBranchId } : {}),
      ...(status ? { status } : {}),
      ...(req.user!.roles.includes("SUPPLIER") && req.user!.supplierId
        ? { supplierId: req.user!.supplierId }
        : {}),
    };

    const purchases = await prisma.purchaseOrder.findMany({
      where,
      orderBy: { orderDate: "desc" },
      include: {
        branch: { select: { id: true, name: true, code: true } },
        supplier: { select: { id: true, companyName: true, supplierCode: true } },
        createdBy: { select: { fullName: true } },
        items: {
          include: {
            medicine: { select: { id: true, name: true, medicineCode: true } },
          },
        },
        goodsReceipts: {
          select: { id: true, grnNumber: true, receivedDate: true, supplierInvoiceNo: true, totalAmount: true },
        },
      },
    });
    return res.json({ purchases });
  } catch (err) {
    next(err);
  }
});

const createPoSchema = z.object({
  branchId: z.string().optional(),
  supplierId: z.string().min(1),
  expectedDate: z.string().optional(),
  discountAmount: z.coerce.number().min(0).default(0),
  notes: z.string().optional(),
  submitAsOrdered: z.boolean().default(true),
  items: z
    .array(
      z.object({
        medicineId: z.string().min(1),
        orderedQty: z.coerce.number().int().positive(),
        unitCost: z.coerce.number().positive(),
        mrp: z.coerce.number().positive(),
        sellingPrice: z.coerce.number().positive(),
        gstRate: z.coerce.number().min(0).max(28).optional(),
      })
    )
    .min(1),
});

router.post("/", requirePermission("purchases:create"), validateBody(createPoSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof createPoSchema>;
    const branchId = resolveTargetBranchId(req, data.branchId);
    if (!branchId) return res.status(400).json({ error: "Branch is required for Purchase Order" });

    let subtotal = 0;
    let taxAmount = 0;
    const itemRows = [];

    for (const item of data.items) {
      const med = await prisma.medicine.findUnique({ where: { id: item.medicineId } });
      if (!med) return res.status(404).json({ error: "Medicine not found" });
      const gstRate = item.gstRate ?? num(med.gstRate);
      const lineBase = roundMoney(item.orderedQty * item.unitCost);
      const lineTax = roundMoney((lineBase * gstRate) / 100);
      const lineTotal = roundMoney(lineBase + lineTax);

      subtotal = roundMoney(subtotal + lineBase);
      taxAmount = roundMoney(taxAmount + lineTax);

      itemRows.push({
        medicineId: med.id,
        orderedQty: item.orderedQty,
        unitCost: item.unitCost,
        mrp: item.mrp,
        sellingPrice: item.sellingPrice,
        gstRate,
        taxAmount: lineTax,
        lineTotal,
      });
    }

    const totalAmount = roundMoney(subtotal + taxAmount - data.discountAmount);
    const poNumber = `PO-${Date.now().toString().slice(-6)}`;

    const po = await prisma.purchaseOrder.create({
      data: {
        poNumber,
        branchId,
        supplierId: data.supplierId,
        status: data.submitAsOrdered ? "ORDERED" : "REQUESTED",
        expectedDate: data.expectedDate ? new Date(data.expectedDate) : null,
        subtotal,
        taxAmount,
        discountAmount: data.discountAmount,
        totalAmount,
        notes: data.notes,
        createdById: req.user!.id,
        items: { create: itemRows },
      },
      include: { supplier: true, branch: true, items: { include: { medicine: true } } },
    });

    await emitNotification({
      branchId,
      targetRole: "INVENTORY_MANAGER",
      type: "NEW_PURCHASE",
      severity: "INFO",
      title: `Purchase Order ${po.poNumber}`,
      message: `PO ${po.poNumber} created for ${po.supplier.companyName} (₹${totalAmount.toFixed(2)}).`,
      entityType: "PurchaseOrder",
      entityId: po.id,
    });

    return res.status(201).json({ purchaseOrder: po });
  } catch (err) {
    next(err);
  }
});

router.patch("/:id/status", requirePermission("purchases:approve"), async (req, res, next) => {
  try {
    const { status } = z
      .object({ status: z.enum(["ORDERED", "CANCELLED"]) })
      .parse(req.body);
    const po = await prisma.purchaseOrder.update({
      where: { id: String(req.params.id) },
      data: { status, approvedById: req.user!.id },
    });
    return res.json({ purchaseOrder: po });
  } catch (err) {
    next(err);
  }
});

// Goods Received Note (GRN) -> ONLY place where purchase stock enters inventory!
const receivePoSchema = z.object({
  supplierInvoiceNo: z.string().min(2),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        purchaseItemId: z.string().min(1),
        receivedQty: z.coerce.number().int().positive(),
        batchNumber: z.string().min(2),
        manufacturingDate: z.string().min(4),
        expiryDate: z.string().min(4),
        storageLocation: z.string().trim().optional(),
      })
    )
    .min(1),
});

router.post("/:id/receive", requirePermission("purchases:receive"), validateBody(receivePoSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof receivePoSchema>;
    const po = await prisma.purchaseOrder.findUnique({
      where: { id: String(req.params.id) },
      include: { items: true },
    });
    if (!po) return res.status(404).json({ error: "Purchase order not found" });
    if (po.status === "CANCELLED" || po.status === "RECEIVED") {
      return res.status(400).json({ error: `Cannot receive goods for ${po.status} order` });
    }

    const result = await prisma.$transaction(async (tx) => {
      let receiptTotal = 0;
      const grnItems = [];
      const affectedMeds = new Set<string>();

      for (const rec of data.items) {
        const poItem = po.items.find((i) => i.id === rec.purchaseItemId);
        if (!poItem) throw new Error("Invalid purchase item reference");
        const remainingToReceive = poItem.orderedQty - poItem.receivedQty;
        if (rec.receivedQty > remainingToReceive) {
          throw new Error(`Received quantity (${rec.receivedQty}) exceeds pending (${remainingToReceive})`);
        }
        const exp = new Date(rec.expiryDate);
        if (exp <= new Date()) {
          throw new Error(`Cannot accept expired batch ${rec.batchNumber}`);
        }

        const existingBatch = await tx.medicineBatch.findUnique({
          where: {
            medicineId_branchId_batchNumber: {
              medicineId: poItem.medicineId,
              branchId: po.branchId,
              batchNumber: rec.batchNumber,
            },
          },
        });

        let batchId: string;
        let balanceAfter: number;
        if (existingBatch) {
          balanceAfter = existingBatch.availableQty + rec.receivedQty;
          await tx.medicineBatch.update({
            where: { id: existingBatch.id },
            data: { availableQty: balanceAfter, status: "ACTIVE" },
          });
          batchId = existingBatch.id;
        } else {
          const med = await tx.medicine.findUnique({
            where: { id: poItem.medicineId },
            select: { rackLocation: true },
          });
          const batch = await tx.medicineBatch.create({
            data: {
              batchNumber: rec.batchNumber,
              medicineId: poItem.medicineId,
              branchId: po.branchId,
              supplierId: po.supplierId,
              manufacturingDate: new Date(rec.manufacturingDate),
              expiryDate: exp,
              purchasePrice: poItem.unitCost,
              mrp: poItem.mrp,
              sellingPrice: poItem.sellingPrice,
              gstRate: poItem.gstRate,
              initialQty: rec.receivedQty,
              availableQty: rec.receivedQty,
              storageLocation: rec.storageLocation || med?.rackLocation || "Rack A-01",
              status: "ACTIVE",
            },
          });
          batchId = batch.id;
          balanceAfter = rec.receivedQty;
        }

        await tx.purchaseItem.update({
          where: { id: poItem.id },
          data: {
            receivedQty: { increment: rec.receivedQty },
            batchNumber: rec.batchNumber,
            manufacturingDate: new Date(rec.manufacturingDate),
            expiryDate: exp,
          },
        });

        await tx.stockMovement.create({
          data: {
            branchId: po.branchId,
            medicineId: poItem.medicineId,
            batchId,
            movementType: "PURCHASE_IN",
            quantityDelta: rec.receivedQty,
            balanceAfter,
            unitCost: poItem.unitCost,
            referenceType: "GOODS_RECEIPT",
            referenceId: po.poNumber,
            reason: `GRN for PO ${po.poNumber} (Supplier Inv: ${data.supplierInvoiceNo})`,
            performedById: req.user!.id,
          },
        });

        const base = roundMoney(num(poItem.unitCost) * rec.receivedQty);
        const lineTotal = roundMoney(base + (base * num(poItem.gstRate)) / 100);
        receiptTotal = roundMoney(receiptTotal + lineTotal);

        grnItems.push({
          medicineId: poItem.medicineId,
          batchId,
          receivedQty: rec.receivedQty,
          unitCost: poItem.unitCost,
          gstRate: poItem.gstRate,
          lineTotal,
        });

        affectedMeds.add(poItem.medicineId);
      }

      const grnNumber = `GRN-${Date.now().toString().slice(-6)}`;
      const grn = await tx.goodsReceipt.create({
        data: {
          grnNumber,
          purchaseOrderId: po.id,
          branchId: po.branchId,
          supplierId: po.supplierId,
          supplierInvoiceNo: data.supplierInvoiceNo,
          totalAmount: receiptTotal,
          notes: data.notes,
          verifiedById: req.user!.id,
          items: { create: grnItems },
        },
        include: { items: true },
      });

      const refreshedItems = await tx.purchaseItem.findMany({ where: { purchaseOrderId: po.id } });
      const fullyReceived = refreshedItems.every((i) => i.receivedQty >= i.orderedQty);

      await tx.purchaseOrder.update({
        where: { id: po.id },
        data: { status: fullyReceived ? "RECEIVED" : "PARTIALLY_RECEIVED" },
      });

      // Increase supplier payable balance upon verified Goods Receipt
      await tx.supplier.update({
        where: { id: po.supplierId },
        data: { currentBalance: { increment: receiptTotal } },
      });

      for (const medId of affectedMeds) {
        await syncInventoryTotal(tx, po.branchId, medId);
      }

      return grn;
    });

    await createAuditLog({
      userId: req.user!.id,
      branchId: po.branchId,
      action: "RECEIVE_GOODS",
      entityType: "GoodsReceipt",
      entityId: result.id,
      newValues: { grnNumber: result.grnNumber, totalAmount: num(result.totalAmount) },
    });

    return res.status(201).json({ goodsReceipt: result });
  } catch (err) {
    next(err);
  }
});

router.get("/returns", requirePermission("purchases:view"), async (req, res, next) => {
  try {
    const returns = await prisma.purchaseReturn.findMany({
      where: req.activeBranchId ? { branchId: req.activeBranchId } : {},
      orderBy: { createdAt: "desc" },
      include: {
        supplier: { select: { companyName: true } },
        purchaseOrder: { select: { poNumber: true } },
        items: {
          include: { batch: { include: { medicine: { select: { name: true } } } } },
        },
      },
    });
    return res.json({ returns });
  } catch (err) {
    next(err);
  }
});

router.post("/:id/return", requirePermission("purchases:return"), async (req, res, next) => {
  try {
    const { reason, items } = z
      .object({
        reason: z.string().min(3),
        items: z
          .array(z.object({ batchId: z.string().min(1), quantity: z.coerce.number().int().positive() }))
          .min(1),
      })
      .parse(req.body);

    const po = await prisma.purchaseOrder.findUnique({ where: { id: String(req.params.id) } });
    if (!po) return res.status(404).json({ error: "Purchase order not found" });

    const pr = await prisma.$transaction(async (tx) => {
      let totalCredit = 0;
      const prItems = [];
      const affectedMeds = new Set<string>();

      for (const line of items) {
        const batch = await tx.medicineBatch.findUnique({ where: { id: line.batchId } });
        if (!batch || batch.availableQty < line.quantity) {
          throw new Error("Insufficient batch quantity for purchase return");
        }
        const nextQty = batch.availableQty - line.quantity;
        await tx.medicineBatch.update({
          where: { id: batch.id },
          data: { availableQty: nextQty, status: nextQty === 0 ? "DEPLETED" : batch.status },
        });
        const lineCredit = roundMoney(num(batch.purchasePrice) * line.quantity);
        totalCredit = roundMoney(totalCredit + lineCredit);

        await tx.stockMovement.create({
          data: {
            branchId: batch.branchId,
            medicineId: batch.medicineId,
            batchId: batch.id,
            movementType: "PURCHASE_RETURN_OUT",
            quantityDelta: -line.quantity,
            balanceAfter: nextQty,
            unitCost: batch.purchasePrice,
            referenceType: "PURCHASE_RETURN",
            referenceId: po.id,
            reason,
            performedById: req.user!.id,
          },
        });

        prItems.push({
          batchId: batch.id,
          quantity: line.quantity,
          unitCost: batch.purchasePrice,
          lineCredit,
        });
        affectedMeds.add(batch.medicineId);
      }

      const created = await tx.purchaseReturn.create({
        data: {
          returnNumber: `PRN-${Date.now().toString().slice(-6)}`,
          purchaseOrderId: po.id,
          supplierId: po.supplierId,
          branchId: po.branchId,
          totalCredit,
          reason,
          status: "APPROVED",
          processedById: req.user!.id,
          items: { create: prItems },
        },
        include: { items: true },
      });

      await tx.supplier.update({
        where: { id: po.supplierId },
        data: { currentBalance: { decrement: totalCredit } },
      });

      for (const medId of affectedMeds) {
        await syncInventoryTotal(tx, po.branchId, medId);
      }
      return created;
    });

    return res.status(201).json({ purchaseReturn: pr });
  } catch (err) {
    next(err);
  }
});

export default router;
