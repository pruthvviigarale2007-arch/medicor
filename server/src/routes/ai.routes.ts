import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { num, roundMoney } from "../lib/decimal.js";
import { authenticate, requirePermission } from "../middleware/auth.js";

const router = Router();
router.use(authenticate);

// Demand forecasting & smart reordering based on real historical sales velocity
router.get("/forecast", requirePermission("ai:view"), async (req, res, next) => {
  try {
    const branchFilter = req.activeBranchId ? { branchId: req.activeBranchId } : {};
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);

    const [saleItems, inventories] = await Promise.all([
      prisma.saleItem.findMany({
        where: {
          sale: { ...branchFilter, status: { not: "CANCELLED" }, saleDate: { gte: thirtyDaysAgo } },
        },
        select: { medicineId: true, quantity: true, returnedQty: true },
      }),
      prisma.inventory.findMany({
        where: branchFilter,
        include: {
          medicine: {
            select: {
              id: true,
              name: true,
              medicineCode: true,
              minReorderLevel: true,
              category: { select: { name: true } },
            },
          },
          branch: { select: { id: true, name: true, code: true } },
        },
      }),
    ]);

    const velocityMap = new Map<string, number>();
    for (const item of saleItems) {
      const net = Math.max(0, item.quantity - item.returnedQty);
      velocityMap.set(item.medicineId, (velocityMap.get(item.medicineId) || 0) + net);
    }

    const recommendations = inventories.map((inv) => {
      const sold30d = velocityMap.get(inv.medicineId) || 0;
      const dailyVelocity = Number((sold30d / 30).toFixed(2));
      const predicted30dDemand = Math.max(Math.ceil(dailyVelocity * 30 * 1.15), inv.reorderLevel);
      const leadTimeDays = 5;
      const safetyStock = Math.ceil(dailyVelocity * leadTimeDays);
      const suggestedReorderQty = Math.max(0, predicted30dDemand + safetyStock - inv.totalAvailableQty);
      const daysOfStockLeft = dailyVelocity > 0 ? Math.round(inv.totalAvailableQty / dailyVelocity) : 999;

      return {
        inventoryId: inv.id,
        branch: inv.branch.name,
        medicineId: inv.medicineId,
        medicineName: inv.medicine.name,
        medicineCode: inv.medicine.medicineCode,
        category: inv.medicine.category.name,
        currentStock: inv.totalAvailableQty,
        reorderLevel: inv.reorderLevel,
        soldLast30Days: sold30d,
        dailyVelocity,
        predictedNext30Days: predicted30dDemand,
        daysOfStockLeft,
        suggestedReorderQty,
        priority:
          inv.totalAvailableQty <= inv.reorderLevel || daysOfStockLeft <= 7
            ? "HIGH"
            : daysOfStockLeft <= 15
            ? "MEDIUM"
            : "LOW",
      };
    });

    recommendations.sort((a, b) => b.suggestedReorderQty - a.suggestedReorderQty);

    return res.json({
      forecasts: recommendations,
      disclaimer:
        "Forecasts use historical ERP sales velocity and safety-stock heuristics for procurement planning only. They do not provide clinical advice.",
    });
  } catch (err) {
    next(err);
  }
});

// Expiry risk analysis: compares remaining shelf life against current sell-through velocity
router.get("/expiry-risk", requirePermission("ai:view"), async (req, res, next) => {
  try {
    const branchFilter = req.activeBranchId ? { branchId: req.activeBranchId } : {};
    const now = new Date();
    const in120Days = new Date(now.getTime() + 120 * 86400000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400000);

    const [batches, saleItems] = await Promise.all([
      prisma.medicineBatch.findMany({
        where: {
          ...branchFilter,
          status: "ACTIVE",
          availableQty: { gt: 0 },
          expiryDate: { gt: now, lte: in120Days },
        },
        include: {
          medicine: { select: { name: true, medicineCode: true } },
          branch: { select: { name: true } },
        },
        orderBy: { expiryDate: "asc" },
      }),
      prisma.saleItem.findMany({
        where: { sale: { ...branchFilter, status: { not: "CANCELLED" }, saleDate: { gte: thirtyDaysAgo } } },
        select: { medicineId: true, quantity: true, returnedQty: true },
      }),
    ]);

    const velocityMap = new Map<string, number>();
    for (const s of saleItems) {
      velocityMap.set(s.medicineId, (velocityMap.get(s.medicineId) || 0) + Math.max(0, s.quantity - s.returnedQty));
    }

    const risks = batches.map((b) => {
      const daysLeft = Math.max(1, Math.ceil((b.expiryDate.getTime() - now.getTime()) / 86400000));
      const dailyRate = (velocityMap.get(b.medicineId) || 1) / 30;
      const expectedUnitsSoldBeforeExpiry = Math.floor(dailyRate * daysLeft);
      const projectedUnsoldUnits = Math.max(0, b.availableQty - expectedUnitsSoldBeforeExpiry);
      const projectedLossValue = roundMoney(projectedUnsoldUnits * num(b.purchasePrice));

      return {
        batchId: b.id,
        batchNumber: b.batchNumber,
        medicineName: b.medicine.name,
        branch: b.branch.name,
        expiryDate: b.expiryDate,
        daysToExpiry: daysLeft,
        availableQty: b.availableQty,
        projectedUnsoldUnits,
        projectedLossValue,
        riskLevel: projectedUnsoldUnits > b.availableQty * 0.5 || daysLeft <= 30 ? "CRITICAL" : "MODERATE",
        recommendedAction:
          projectedUnsoldUnits > 0
            ? "Prioritize FEFO dispatch, transfer to high-velocity branch, or initiate supplier credit return."
            : "Expected to clear before expiry at current sell-through pace.",
      };
    });

    return res.json({ risks });
  } catch (err) {
    next(err);
  }
});

// AI ERP Assistant (strictly grounded in real aggregated ERP database metrics; refuses clinical/prescribing queries)
router.post("/assistant", requirePermission("ai:assistant"), async (req, res, next) => {
  try {
    const { question } = z.object({ question: z.string().min(2).max(500) }).parse(req.body);
    const q = question.toLowerCase();

    // Guardrail: never diagnose patients or prescribe medicines
    if (
      q.includes("diagnos") ||
      q.includes("prescribe") ||
      q.includes("dosage for") ||
      q.includes("what medicine should i take") ||
      q.includes("symptom")
    ) {
      return res.json({
        answer:
          "Clinical Safety Boundary: MEDICORE ERP AI Assistant only analyzes operational, inventory, and financial ERP data. It cannot diagnose patients, recommend therapies, or prescribe medications. Please consult a licensed pharmacist or physician.",
        metrics: null,
      });
    }

    const branchFilter = req.activeBranchId ? { branchId: req.activeBranchId } : {};
    const now = new Date();
    const in30Days = new Date(now.getTime() + 30 * 86400000);

    const [salesAgg, lowInvs, expiringCount, supplierAgg, expensesAgg] = await Promise.all([
      prisma.sale.aggregate({
        where: { ...branchFilter, status: { not: "CANCELLED" } },
        _sum: { totalAmount: true },
        _count: true,
      }),
      prisma.inventory.findMany({
        where: branchFilter,
        include: { medicine: { select: { name: true } } },
      }),
      prisma.medicineBatch.count({
        where: { ...branchFilter, status: "ACTIVE", availableQty: { gt: 0 }, expiryDate: { lte: in30Days } },
      }),
      prisma.supplier.aggregate({ _sum: { currentBalance: true } }),
      prisma.expense.aggregate({ where: branchFilter, _sum: { amount: true } }),
    ]);

    const lowList = lowInvs.filter((i) => i.totalAvailableQty <= i.reorderLevel);

    let answer = "";
    if (q.includes("low") || q.includes("stock") || q.includes("reorder")) {
      const topLow = lowList.slice(0, 5).map((x) => `${x.medicine.name} (${x.totalAvailableQty} left)`).join(", ");
      answer = `There are currently ${lowList.length} SKU-branch records at or below reorder threshold. ${topLow ? `Priority items: ${topLow}.` : "All stock levels are healthy."}`;
    } else if (q.includes("expir")) {
      answer = `There are ${expiringCount} active batches expiring within the next 30 days across the selected scope. Check the Expiry Management or Expiry Risk tab to quarantine or process supplier returns.`;
    } else if (q.includes("supplier") || q.includes("payable") || q.includes("payment")) {
      answer = `Total outstanding supplier payables currently stand at ₹${num(supplierAgg._sum.currentBalance).toFixed(2)}.`;
    } else {
      answer = `ERP Snapshot: ${salesAgg._count} completed invoices totaling ₹${num(salesAgg._sum.totalAmount).toFixed(2)} in sales revenue, ₹${num(expensesAgg._sum.amount).toFixed(2)} in operating expenses, ${lowList.length} low-stock alerts, and ${expiringCount} batches expiring within 30 days.`;
    }

    return res.json({
      answer,
      metrics: {
        totalRevenue: roundMoney(num(salesAgg._sum.totalAmount)),
        orders: salesAgg._count,
        lowStockCount: lowList.length,
        expiringWithin30Days: expiringCount,
        supplierPayables: roundMoney(num(supplierAgg._sum.currentBalance)),
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
