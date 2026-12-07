import { Router } from "express";
import { PaymentMethod, PaymentStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import PDFDocument from "pdfkit";
import { prisma } from "../lib/prisma.js";
import { createAuditLog, emitNotification } from "../lib/audit.js";
import { computeGstSplit, num, roundMoney } from "../lib/decimal.js";
import { buildMedicineSearchWhere, matchesNormalizedQuery } from "../lib/medicineSearch.js";
import { authenticate, requirePermission, resolveTargetBranchId } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { syncInventoryTotal } from "./inventory.routes.js";

const router = Router();
router.use(authenticate);

// Fast POS search by medicine name, generic name, rack location, medicine code, or barcode with FEFO active batches
router.get("/search", requirePermission("pos:sell"), async (req, res, next) => {
  try {
    const q = ((req.query.q as string) || "").trim();
    const rack = ((req.query.rack as string) || "").trim();
    const branchId = resolveTargetBranchId(req, req.query.branchId as string | undefined);
    if (!branchId) return res.status(400).json({ error: "Select a specific branch for POS billing" });

    const now = new Date();
    const baseWhere: Prisma.MedicineWhereInput = {
      deletedAt: null,
      status: "ACTIVE",
      ...(rack ? { rackLocation: { equals: rack, mode: "insensitive" } } : {}),
    };
    const searchWhere = q ? buildMedicineSearchWhere(q) : undefined;
    const includeConfig = {
      category: { select: { name: true } },
      batches: {
        where: {
          branchId,
          status: "ACTIVE" as const,
          availableQty: { gt: 0 },
          expiryDate: { gt: now }, // FEFO: automatically exclude expired, quarantined, recalled
        },
        orderBy: { expiryDate: "asc" as const },
      },
    };

    let [medicines, distinctRacks] = await Promise.all([
      prisma.medicine.findMany({
        where: searchWhere ? { ...baseWhere, ...searchWhere } : baseWhere,
        orderBy: { name: "asc" },
        take: 40,
        include: includeConfig,
      }),
      prisma.medicine.findMany({
        where: { deletedAt: null, status: "ACTIVE" },
        distinct: ["rackLocation"],
        select: { rackLocation: true },
        orderBy: { rackLocation: "asc" },
      }),
    ]);

    // Fallback punctuation/space-stripped match (e.g. "pand" -> "Pan-D", "racka01" -> "Rack A-01")
    if (q && medicines.length === 0) {
      const candidates = await prisma.medicine.findMany({
        where: baseWhere,
        orderBy: { name: "asc" },
        take: 250,
        include: includeConfig,
      });
      medicines = candidates
        .filter((m) =>
          matchesNormalizedQuery(
            [m.name, m.genericName, m.brandName, m.strength, m.medicineCode, m.rackLocation, m.barcode],
            q
          )
        )
        .slice(0, 40);
    }

    const items = medicines.map((m) => ({
      id: m.id,
      medicineCode: m.medicineCode,
      name: m.name,
      genericName: m.genericName,
      brandName: m.brandName,
      strength: m.strength,
      packSize: m.packSize,
      hsnCode: m.hsnCode,
      gstRate: num(m.gstRate),
      barcode: m.barcode,
      rackLocation: m.rackLocation,
      prescriptionType: m.prescriptionType,
      category: m.category.name,
      totalAvailable: m.batches.reduce((sum, b) => sum + b.availableQty, 0),
      batches: m.batches.map((b) => ({
        id: b.id,
        batchNumber: b.batchNumber,
        expiryDate: b.expiryDate,
        mrp: num(b.mrp),
        sellingPrice: num(b.sellingPrice),
        availableQty: b.availableQty,
        storageLocation: b.storageLocation,
      })),
    }));

    return res.json({
      items,
      racks: distinctRacks.map((r) => r.rackLocation).filter(Boolean),
      branchId,
    });
  } catch (err) {
    next(err);
  }
});

// Cash register endpoints
router.get("/register/current", requirePermission("pos:sell"), async (req, res, next) => {
  try {
    const branchId = resolveTargetBranchId(req, req.query.branchId as string | undefined);
    if (!branchId) return res.json({ register: null });

    const register = await prisma.cashRegister.findFirst({
      where: { branchId, status: "OPEN" },
      include: { openedBy: { select: { fullName: true } } },
      orderBy: { openedAt: "desc" },
    });
    return res.json({ register });
  } catch (err) {
    next(err);
  }
});

router.post("/register/open", requirePermission("pos:register"), async (req, res, next) => {
  try {
    const { branchId: explicitBranch, openingCash, notes } = z
      .object({
        branchId: z.string().optional(),
        openingCash: z.coerce.number().min(0),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const branchId = resolveTargetBranchId(req, explicitBranch);
    if (!branchId) return res.status(400).json({ error: "Branch is required" });

    const existing = await prisma.cashRegister.findFirst({
      where: { branchId, status: "OPEN" },
    });
    if (existing) {
      return res.status(400).json({ error: "A cash register is already open for this branch" });
    }

    const register = await prisma.cashRegister.create({
      data: {
        branchId,
        openedById: req.user!.id,
        openingCash,
        expectedClosing: openingCash,
        notes,
      },
    });
    return res.status(201).json({ register });
  } catch (err) {
    next(err);
  }
});

router.post("/register/close", requirePermission("pos:register"), async (req, res, next) => {
  try {
    const { registerId, actualClosing, notes } = z
      .object({
        registerId: z.string().min(1),
        actualClosing: z.coerce.number().min(0),
        notes: z.string().optional(),
      })
      .parse(req.body);

    const reg = await prisma.cashRegister.findUnique({ where: { id: registerId } });
    if (!reg || reg.status !== "OPEN") {
      return res.status(404).json({ error: "Open register not found" });
    }

    const expected = roundMoney(
      num(reg.openingCash) + num(reg.cashSales) - num(reg.cashRefunds) - num(reg.cashExpenses)
    );
    const variance = roundMoney(actualClosing - expected);

    const closed = await prisma.cashRegister.update({
      where: { id: reg.id },
      data: {
        status: "CLOSED",
        closedById: req.user!.id,
        closedAt: new Date(),
        expectedClosing: expected,
        actualClosing,
        variance,
        notes: notes || reg.notes,
      },
    });
    return res.json({ register: closed });
  } catch (err) {
    next(err);
  }
});

// Transactional POS Sale creation
const createSaleSchema = z.object({
  branchId: z.string().optional(),
  customerId: z.string().optional().nullable(),
  prescriptionId: z.string().optional().nullable(),
  discountPercent: z.coerce.number().min(0).max(50).default(0),
  paymentMethod: z.nativeEnum(PaymentMethod).default("CASH"),
  payments: z
    .array(
      z.object({
        method: z.nativeEnum(PaymentMethod),
        amount: z.coerce.number().positive(),
        transactionRef: z.string().optional(),
      })
    )
    .optional(),
  isInterState: z.boolean().default(false),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        medicineId: z.string().min(1),
        batchId: z.string().optional(), // Optional: if omitted, FEFO automatically picks earliest valid batch(es)
        quantity: z.coerce.number().int().positive(),
      })
    )
    .min(1),
});

router.post("/sales", requirePermission("pos:sell"), validateBody(createSaleSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof createSaleSchema>;
    const branchId = resolveTargetBranchId(req, data.branchId);
    if (!branchId) return res.status(400).json({ error: "Branch is required for POS checkout" });

    if (data.discountPercent > 0 && !req.user!.permissions.has("pos:discount") && !req.user!.roles.includes("SUPER_ADMIN")) {
      return res.status(403).json({ error: "You are not authorized to apply discounts" });
    }

    const now = new Date();
    const sale = await prisma.$transaction(async (tx) => {
      let subtotal = 0;
      let totalDiscount = 0;
      let totalTaxable = 0;
      let totalCgst = 0;
      let totalSgst = 0;
      let totalIgst = 0;
      const saleItemsData: Array<{
        medicineId: string;
        batchId: string;
        quantity: number;
        mrp: number;
        unitPrice: number;
        costPrice: number;
        discountPercent: number;
        discountAmount: number;
        gstRate: number;
        taxAmount: number;
        lineTotal: number;
      }> = [];

      const affectedMedicineIds = new Set<string>();
      let requiresPrescription = false;

      for (const reqItem of data.items) {
        const medicine = await tx.medicine.findUnique({ where: { id: reqItem.medicineId } });
        if (!medicine || medicine.deletedAt || medicine.status !== "ACTIVE") {
          throw new Error("Medicine not found or inactive");
        }
        if (medicine.prescriptionType !== "OTC") {
          requiresPrescription = true;
        }

        if (reqItem.batchId) {
          const batch = await tx.medicineBatch.findUnique({ where: { id: reqItem.batchId } });
          if (!batch || batch.branchId !== branchId || batch.medicineId !== medicine.id) {
            throw new Error(`Invalid batch selected for ${medicine.name}`);
          }
          if (batch.status !== "ACTIVE" || batch.expiryDate <= now) {
            throw new Error(`Blocked: Batch ${batch.batchNumber} of ${medicine.name} is expired or restricted`);
          }
          if (batch.availableQty < reqItem.quantity) {
            throw new Error(`Insufficient stock in batch ${batch.batchNumber} (available: ${batch.availableQty})`);
          }

          const allocations = [{ batch, qty: reqItem.quantity }];
          for (const alloc of allocations) {
            const nextQty = alloc.batch.availableQty - alloc.qty;
            await tx.medicineBatch.update({
              where: { id: alloc.batch.id },
              data: { availableQty: nextQty, status: nextQty === 0 ? "DEPLETED" : "ACTIVE" },
            });

            const unitPrice = num(alloc.batch.sellingPrice);
            const lineGross = roundMoney(unitPrice * alloc.qty);
            const lineDisc = roundMoney((lineGross * data.discountPercent) / 100);
            const afterDisc = roundMoney(lineGross - lineDisc);
            // Selling price is treated as GST-exclusive base or inclusive? Standard pharmacy ERP: taxable = afterDisc / (1 + gst/100) for MRP-inclusive, OR compute GST on taxable. Let's extract GST cleanly when sellingPrice <= MRP so Grand Total matches transparent GST breakdown!
            const gstRate = num(medicine.gstRate);
            const taxable = roundMoney(afterDisc / (1 + gstRate / 100));
            const gst = computeGstSplit(taxable, gstRate, data.isInterState);
            const lineTotal = roundMoney(taxable + gst.totalTax);

            subtotal = roundMoney(subtotal + lineGross);
            totalDiscount = roundMoney(totalDiscount + lineDisc);
            totalTaxable = roundMoney(totalTaxable + taxable);
            totalCgst = roundMoney(totalCgst + gst.cgst);
            totalSgst = roundMoney(totalSgst + gst.sgst);
            totalIgst = roundMoney(totalIgst + gst.igst);

            saleItemsData.push({
              medicineId: medicine.id,
              batchId: alloc.batch.id,
              quantity: alloc.qty,
              mrp: num(alloc.batch.mrp),
              unitPrice,
              costPrice: num(alloc.batch.purchasePrice),
              discountPercent: data.discountPercent,
              discountAmount: lineDisc,
              gstRate,
              taxAmount: gst.totalTax,
              lineTotal,
            });
          }
        } else {
          // Automatic FEFO allocation across active non-expired batches
          const candidateBatches = await tx.medicineBatch.findMany({
            where: {
              branchId,
              medicineId: medicine.id,
              status: "ACTIVE",
              availableQty: { gt: 0 },
              expiryDate: { gt: now },
            },
            orderBy: { expiryDate: "asc" },
          });

          const totalAvail = candidateBatches.reduce((s, b) => s + b.availableQty, 0);
          if (totalAvail < reqItem.quantity) {
            throw new Error(`Insufficient non-expired stock for ${medicine.name} (available: ${totalAvail})`);
          }

          let remaining = reqItem.quantity;
          for (const batch of candidateBatches) {
            if (remaining <= 0) break;
            const take = Math.min(batch.availableQty, remaining);
            const nextQty = batch.availableQty - take;
            await tx.medicineBatch.update({
              where: { id: batch.id },
              data: { availableQty: nextQty, status: nextQty === 0 ? "DEPLETED" : "ACTIVE" },
            });

            const unitPrice = num(batch.sellingPrice);
            const lineGross = roundMoney(unitPrice * take);
            const lineDisc = roundMoney((lineGross * data.discountPercent) / 100);
            const afterDisc = roundMoney(lineGross - lineDisc);
            const gstRate = num(medicine.gstRate);
            const taxable = roundMoney(afterDisc / (1 + gstRate / 100));
            const gst = computeGstSplit(taxable, gstRate, data.isInterState);
            const lineTotal = roundMoney(taxable + gst.totalTax);

            subtotal = roundMoney(subtotal + lineGross);
            totalDiscount = roundMoney(totalDiscount + lineDisc);
            totalTaxable = roundMoney(totalTaxable + taxable);
            totalCgst = roundMoney(totalCgst + gst.cgst);
            totalSgst = roundMoney(totalSgst + gst.sgst);
            totalIgst = roundMoney(totalIgst + gst.igst);

            saleItemsData.push({
              medicineId: medicine.id,
              batchId: batch.id,
              quantity: take,
              mrp: num(batch.mrp),
              unitPrice,
              costPrice: num(batch.purchasePrice),
              discountPercent: data.discountPercent,
              discountAmount: lineDisc,
              gstRate,
              taxAmount: gst.totalTax,
              lineTotal,
            });

            remaining -= take;
          }
        }

        affectedMedicineIds.add(medicine.id);
      }

      if (
        requiresPrescription &&
        !req.user!.permissions.has("pos:dispense_rx") &&
        !req.user!.roles.includes("SUPER_ADMIN")
      ) {
        throw new Error("Restricted prescription medicines require a Pharmacist or authorized role");
      }

      if (requiresPrescription && !data.prescriptionId && !data.customerId) {
        throw new Error("Schedule H/H1/X medicines require customer & prescription linkage");
      }

      const grandTotal = roundMoney(totalTaxable + totalCgst + totalSgst + totalIgst);
      const paymentLines =
        data.payments && data.payments.length > 0
          ? data.payments
          : [{ method: data.paymentMethod, amount: grandTotal }];

      const totalPaid = roundMoney(paymentLines.reduce((s, p) => s + p.amount, 0));
      const changeAmount = totalPaid > grandTotal ? roundMoney(totalPaid - grandTotal) : 0;
      const effectivePaid = Math.min(totalPaid, grandTotal);

      let paymentStatus: PaymentStatus = "PAID";
      if (data.paymentMethod === "CREDIT" || effectivePaid === 0) {
        paymentStatus = "CREDIT";
      } else if (effectivePaid < grandTotal) {
        paymentStatus = "PARTIAL";
      }

      const invoiceNumber = `INV-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;

      const createdSale = await tx.sale.create({
        data: {
          invoiceNumber,
          branchId,
          customerId: data.customerId || null,
          cashierId: req.user!.id,
          pharmacistId: req.user!.roles.includes("PHARMACIST") ? req.user!.id : null,
          prescriptionId: data.prescriptionId || null,
          subtotal,
          discountAmount: totalDiscount,
          taxableAmount: totalTaxable,
          cgstAmount: totalCgst,
          sgstAmount: totalSgst,
          igstAmount: totalIgst,
          totalAmount: grandTotal,
          paidAmount: effectivePaid,
          changeAmount,
          paymentStatus,
          paymentMethod: paymentLines.length > 1 ? "SPLIT" : paymentLines[0].method,
          notes: data.notes,
          items: { create: saleItemsData },
        },
        include: {
          branch: true,
          customer: true,
          cashier: { select: { fullName: true } },
          items: {
            include: {
              medicine: { select: { name: true, genericName: true, hsnCode: true } },
              batch: { select: { batchNumber: true, expiryDate: true } },
            },
          },
        },
      });

      // Record stock movements
      for (const si of createdSale.items) {
        const batchAfter = await tx.medicineBatch.findUnique({
          where: { id: si.batchId },
          select: { availableQty: true },
        });
        await tx.stockMovement.create({
          data: {
            branchId,
            medicineId: si.medicineId,
            batchId: si.batchId,
            movementType: "SALE_OUT",
            quantityDelta: -si.quantity,
            balanceAfter: batchAfter?.availableQty || 0,
            unitCost: si.costPrice,
            referenceType: "SALE",
            referenceId: createdSale.id,
            reason: `POS Invoice ${invoiceNumber}`,
            performedById: req.user!.id,
          },
        });
      }

      for (const medId of affectedMedicineIds) {
        await syncInventoryTotal(tx, branchId, medId);
      }

      // Record payments & update open cash register if cash used
      let cashIn = 0;
      for (const pl of paymentLines) {
        if (pl.method === "CREDIT") continue;
        const payNum = `PAY-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
        await tx.payment.create({
          data: {
            paymentNumber: payNum,
            direction: "INBOUND",
            referenceType: "SALE",
            saleId: createdSale.id,
            customerId: data.customerId || null,
            branchId,
            method: pl.method,
            amount: Math.min(pl.amount, grandTotal),
            transactionRef: pl.transactionRef || null,
            status: "COMPLETED",
            recordedById: req.user!.id,
          },
        });
        if (pl.method === "CASH") {
          cashIn = roundMoney(cashIn + Math.min(pl.amount, grandTotal) - changeAmount);
        }
      }

      if (cashIn > 0) {
        const openReg = await tx.cashRegister.findFirst({
          where: { branchId, status: "OPEN" },
        });
        if (openReg) {
          const nextCashSales = roundMoney(num(openReg.cashSales) + cashIn);
          const nextExpected = roundMoney(
            num(openReg.openingCash) + nextCashSales - num(openReg.cashRefunds) - num(openReg.cashExpenses)
          );
          await tx.cashRegister.update({
            where: { id: openReg.id },
            data: { cashSales: nextCashSales, expectedClosing: nextExpected },
          });
        }
      }

      // Customer balance / loyalty points
      if (data.customerId) {
        const balanceDue = roundMoney(grandTotal - effectivePaid);
        const pointsEarned = Math.floor(grandTotal / 100);
        await tx.customer.update({
          where: { id: data.customerId },
          data: {
            loyaltyPoints: { increment: pointsEarned },
            ...(balanceDue > 0 ? { outstandingBalance: { increment: balanceDue } } : {}),
          },
        });
      }

      return createdSale;
    });

    await createAuditLog({
      userId: req.user!.id,
      branchId,
      action: "POS_SALE",
      entityType: "Sale",
      entityId: sale.id,
      newValues: { invoiceNumber: sale.invoiceNumber, totalAmount: num(sale.totalAmount) },
    });

    await emitNotification({
      branchId,
      targetRole: "BRANCH_MANAGER",
      type: "NEW_SALE",
      severity: "INFO",
      title: `Sale ${sale.invoiceNumber}`,
      message: `Invoice ${sale.invoiceNumber} completed for ₹${num(sale.totalAmount).toFixed(2)}.`,
      entityType: "Sale",
      entityId: sale.id,
    });

    return res.status(201).json({ sale });
  } catch (err) {
    if (err instanceof Error && (err.message.includes("Blocked") || err.message.includes("Insufficient") || err.message.includes("Restricted") || err.message.includes("Schedule"))) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  }
});

router.get("/sales", requirePermission("pos:sell"), async (req, res, next) => {
  try {
    const q = (req.query.q as string | undefined)?.trim();
    const where: Prisma.SaleWhereInput = {
      ...(req.activeBranchId ? { branchId: req.activeBranchId } : {}),
      ...(q
        ? {
            OR: [
              { invoiceNumber: { contains: q, mode: "insensitive" } },
              { customer: { fullName: { contains: q, mode: "insensitive" } } },
              { customer: { phone: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    };

    const sales = await prisma.sale.findMany({
      where,
      orderBy: { saleDate: "desc" },
      take: 100,
      include: {
        branch: { select: { name: true, code: true, gstin: true } },
        customer: { select: { id: true, fullName: true, phone: true } },
        cashier: { select: { fullName: true } },
        items: {
          include: {
            medicine: { select: { name: true, hsnCode: true } },
            batch: { select: { batchNumber: true, expiryDate: true } },
          },
        },
      },
    });
    return res.json({ sales });
  } catch (err) {
    next(err);
  }
});

router.get("/sales/:id", requirePermission("pos:sell"), async (req, res, next) => {
  try {
    const sale = await prisma.sale.findUnique({
      where: { id: String(req.params.id) },
      include: {
        branch: true,
        customer: true,
        cashier: { select: { fullName: true } },
        prescription: true,
        payments: true,
        items: {
          include: {
            medicine: true,
            batch: true,
          },
        },
      },
    });
    if (!sale) return res.status(404).json({ error: "Invoice not found" });
    return res.json({ sale });
  } catch (err) {
    next(err);
  }
});

router.get("/sales/:id/pdf", requirePermission("pos:sell"), async (req, res, next) => {
  try {
    const sale = await prisma.sale.findUnique({
      where: { id: String(req.params.id) },
      include: {
        branch: true,
        customer: true,
        cashier: { select: { fullName: true } },
        items: {
          include: {
            medicine: { select: { name: true, hsnCode: true } },
            batch: { select: { batchNumber: true, expiryDate: true } },
          },
        },
      },
    });
    if (!sale) return res.status(404).json({ error: "Invoice not found" });

    const doc = new PDFDocument({ margin: 40, size: "A4" });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${sale.invoiceNumber}.pdf"`);
    doc.pipe(res);

    doc.fontSize(18).fillColor("#0F2544").text("MEDICORE ERP — TAX INVOICE", { align: "left" });
    doc.fontSize(10).fillColor("#475569").text(`${sale.branch.name} (${sale.branch.code})`);
    doc.text(`${sale.branch.address}, ${sale.branch.city}, ${sale.branch.state} - ${sale.branch.pincode}`);
    doc.text(`GSTIN: ${sale.branch.gstin} | DL No: ${sale.branch.drugLicenseNo} | Ph: ${sale.branch.phone}`);
    doc.moveDown();

    doc.fontSize(10).fillColor("#0F172A");
    doc.text(`Invoice No: ${sale.invoiceNumber}      Date: ${sale.saleDate.toISOString().slice(0, 10)}`);
    doc.text(`Customer: ${sale.customer?.fullName || "Walk-in Customer"} ${sale.customer?.phone ? `(${sale.customer.phone})` : ""}`);
    doc.text(`Cashier: ${sale.cashier.fullName}      Payment: ${sale.paymentMethod}`);
    doc.moveDown();

    doc.fontSize(9).fillColor("#0F2544").text("Item | Batch | Exp | Qty | MRP | Price | GST% | Total");
    doc.moveTo(40, doc.y + 2).lineTo(550, doc.y + 2).stroke("#CBD5E1");
    doc.moveDown(0.5);

    for (const item of sale.items) {
      const exp = item.batch.expiryDate.toISOString().slice(0, 7);
      doc
        .fillColor("#1E293B")
        .text(
          `${item.medicine.name} | ${item.batch.batchNumber} | ${exp} | ${item.quantity} | ₹${num(item.mrp).toFixed(2)} | ₹${num(item.unitPrice).toFixed(2)} | ${num(item.gstRate)}% | ₹${num(item.lineTotal).toFixed(2)}`
        );
    }

    doc.moveDown();
    doc.moveTo(40, doc.y).lineTo(550, doc.y).stroke("#CBD5E1");
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor("#0F172A");
    doc.text(`Subtotal: ₹${num(sale.subtotal).toFixed(2)}`, { align: "right" });
    doc.text(`Discount: -₹${num(sale.discountAmount).toFixed(2)}`, { align: "right" });
    doc.text(`CGST: ₹${num(sale.cgstAmount).toFixed(2)} | SGST: ₹${num(sale.sgstAmount).toFixed(2)}`, { align: "right" });
    doc.fontSize(12).fillColor("#0D9488").text(`Grand Total: ₹${num(sale.totalAmount).toFixed(2)}`, { align: "right" });
    doc.end();
  } catch (err) {
    next(err);
  }
});

// Sales return & refund
const salesReturnSchema = z.object({
  reason: z.string().min(3),
  refundMethod: z.nativeEnum(PaymentMethod).default("CASH"),
  restock: z.boolean().default(true),
  items: z
    .array(
      z.object({
        saleItemId: z.string().min(1),
        quantity: z.coerce.number().int().positive(),
      })
    )
    .min(1),
});

router.post("/sales/:id/return", requirePermission("pos:return"), validateBody(salesReturnSchema), async (req, res, next) => {
  try {
    const { reason, refundMethod, restock, items } = req.body as z.infer<typeof salesReturnSchema>;
    const sale = await prisma.sale.findUnique({
      where: { id: String(req.params.id) },
      include: { items: true },
    });
    if (!sale) return res.status(404).json({ error: "Sale not found" });

    const salesReturn = await prisma.$transaction(async (tx) => {
      let totalRefund = 0;
      let taxRefund = 0;
      const returnItems = [];
      const affectedMeds = new Set<string>();

      for (const reqItem of items) {
        const si = sale.items.find((x) => x.id === reqItem.saleItemId);
        if (!si) throw new Error("Invalid sale item");
        const returnable = si.quantity - si.returnedQty;
        if (reqItem.quantity > returnable) {
          throw new Error(`Cannot return ${reqItem.quantity}; only ${returnable} returnable`);
        }

        const unitRefund = roundMoney(num(si.lineTotal) / si.quantity);
        const lineRefund = roundMoney(unitRefund * reqItem.quantity);
        const lineTaxRefund = roundMoney((num(si.taxAmount) / si.quantity) * reqItem.quantity);

        totalRefund = roundMoney(totalRefund + lineRefund);
        taxRefund = roundMoney(taxRefund + lineTaxRefund);

        await tx.saleItem.update({
          where: { id: si.id },
          data: { returnedQty: { increment: reqItem.quantity } },
        });

        if (restock) {
          const batch = await tx.medicineBatch.findUnique({ where: { id: si.batchId } });
          if (batch && batch.expiryDate > new Date()) {
            const nextQty = batch.availableQty + reqItem.quantity;
            await tx.medicineBatch.update({
              where: { id: batch.id },
              data: { availableQty: nextQty, status: "ACTIVE" },
            });
            await tx.stockMovement.create({
              data: {
                branchId: sale.branchId,
                medicineId: si.medicineId,
                batchId: si.batchId,
                movementType: "SALES_RETURN_IN",
                quantityDelta: reqItem.quantity,
                balanceAfter: nextQty,
                unitCost: si.costPrice,
                referenceType: "SALES_RETURN",
                referenceId: sale.id,
                reason,
                performedById: req.user!.id,
              },
            });
            affectedMeds.add(si.medicineId);
          }
        }

        returnItems.push({
          batchId: si.batchId,
          quantity: reqItem.quantity,
          unitRefund,
          lineRefund,
        });
      }

      const returnNumber = `SRN-${Date.now().toString().slice(-6)}`;
      const sr = await tx.salesReturn.create({
        data: {
          returnNumber,
          saleId: sale.id,
          branchId: sale.branchId,
          customerId: sale.customerId,
          totalRefund,
          taxRefund,
          refundMethod,
          reason,
          restocked: restock,
          processedById: req.user!.id,
          items: { create: returnItems },
        },
        include: { items: true },
      });

      const updatedSaleItems = await tx.saleItem.findMany({ where: { saleId: sale.id } });
      const allReturned = updatedSaleItems.every((x) => x.returnedQty >= x.quantity);
      await tx.sale.update({
        where: { id: sale.id },
        data: { status: allReturned ? "RETURNED" : "PARTIAL_RETURN" },
      });

      await tx.payment.create({
        data: {
          paymentNumber: `REF-${Date.now().toString().slice(-6)}`,
          direction: "OUTBOUND",
          referenceType: "REFUND",
          saleId: sale.id,
          customerId: sale.customerId,
          branchId: sale.branchId,
          method: refundMethod,
          amount: totalRefund,
          status: "COMPLETED",
          recordedById: req.user!.id,
          notes: `Sales return ${returnNumber}: ${reason}`,
        },
      });

      if (refundMethod === "CASH") {
        const openReg = await tx.cashRegister.findFirst({
          where: { branchId: sale.branchId, status: "OPEN" },
        });
        if (openReg) {
          const nextCashRefunds = roundMoney(num(openReg.cashRefunds) + totalRefund);
          const nextExpected = roundMoney(
            num(openReg.openingCash) + num(openReg.cashSales) - nextCashRefunds - num(openReg.cashExpenses)
          );
          await tx.cashRegister.update({
            where: { id: openReg.id },
            data: { cashRefunds: nextCashRefunds, expectedClosing: nextExpected },
          });
        }
      }

      for (const medId of affectedMeds) {
        await syncInventoryTotal(tx, sale.branchId, medId);
      }

      return sr;
    });

    return res.status(201).json({ salesReturn });
  } catch (err) {
    next(err);
  }
});

router.get("/returns", requirePermission("pos:sell"), async (req, res, next) => {
  try {
    const returns = await prisma.salesReturn.findMany({
      where: req.activeBranchId ? { branchId: req.activeBranchId } : {},
      orderBy: { createdAt: "desc" },
      include: {
        sale: { select: { invoiceNumber: true } },
        customer: { select: { fullName: true } },
        processedBy: { select: { fullName: true } },
        items: {
          include: {
            batch: { include: { medicine: { select: { name: true } } } },
          },
        },
      },
    });
    return res.json({ returns });
  } catch (err) {
    next(err);
  }
});

export default router;
