import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { num, roundMoney } from "../lib/decimal.js";
import { authenticate, requirePermission } from "../middleware/auth.js";

const router = Router();

router.use(authenticate, requirePermission("dashboard:view"));

router.get("/summary", async (req, res, next) => {
  try {
    const branchFilter = req.activeBranchId ? { branchId: req.activeBranchId } : {};
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const [
      allSalesAgg,
      todaySalesAgg,
      monthSalesAgg,
      totalMedicines,
      inventories,
      batches,
      totalCustomers,
      totalSuppliers,
      pendingPurchases,
      outstandingSuppliers,
      expensesAgg,
      saleItemsForCogs,
    ] = await Promise.all([
      prisma.sale.aggregate({
        where: { ...branchFilter, status: { not: "CANCELLED" } },
        _sum: { totalAmount: true },
        _count: true,
      }),
      prisma.sale.aggregate({
        where: { ...branchFilter, status: { not: "CANCELLED" }, saleDate: { gte: startOfToday } },
        _sum: { totalAmount: true },
        _count: true,
      }),
      prisma.sale.aggregate({
        where: { ...branchFilter, status: { not: "CANCELLED" }, saleDate: { gte: startOfMonth } },
        _sum: { totalAmount: true },
        _count: true,
      }),
      prisma.medicine.count({ where: { deletedAt: null, status: "ACTIVE" } }),
      prisma.inventory.findMany({
        where: branchFilter,
        include: { medicine: { select: { minReorderLevel: true } } },
      }),
      prisma.medicineBatch.findMany({
        where: { ...branchFilter, availableQty: { gt: 0 } },
        select: {
          availableQty: true,
          purchasePrice: true,
          expiryDate: true,
          status: true,
        },
      }),
      prisma.customer.count(),
      prisma.supplier.count({ where: { status: "ACTIVE" } }),
      prisma.purchaseOrder.count({
        where: {
          ...branchFilter,
          status: { in: ["REQUESTED", "ORDERED", "PARTIALLY_RECEIVED"] },
        },
      }),
      prisma.supplier.aggregate({
        where: { currentBalance: { gt: 0 } },
        _sum: { currentBalance: true },
      }),
      prisma.expense.aggregate({
        where: branchFilter,
        _sum: { amount: true },
      }),
      prisma.saleItem.findMany({
        where: {
          sale: { ...branchFilter, status: { not: "CANCELLED" } },
        },
        select: { quantity: true, returnedQty: true, costPrice: true },
      }),
    ]);

    const lowStockMedicines = inventories.filter(
      (inv) => inv.totalAvailableQty <= (inv.reorderLevel || inv.medicine.minReorderLevel)
    ).length;

    let totalStockValue = 0;
    let nearExpiryMedicines = 0;
    let expiredStock = 0;

    for (const b of batches) {
      totalStockValue += b.availableQty * num(b.purchasePrice);
      if (b.expiryDate < now || b.status === "EXPIRED") {
        expiredStock += 1;
      } else if (b.expiryDate <= in30Days) {
        nearExpiryMedicines += 1;
      }
    }

    const totalRevenue = num(allSalesAgg._sum.totalAmount);
    const totalCogs = saleItemsForCogs.reduce(
      (acc, item) => acc + Math.max(0, item.quantity - item.returnedQty) * num(item.costPrice),
      0
    );
    const totalExpenses = num(expensesAgg._sum.amount);
    const grossProfit = roundMoney(totalRevenue - totalCogs);
    const netProfit = roundMoney(grossProfit - totalExpenses);

    return res.json({
      kpis: {
        totalRevenue: roundMoney(totalRevenue),
        todaySales: roundMoney(num(todaySalesAgg._sum.totalAmount)),
        todayOrders: todaySalesAgg._count,
        monthlySales: roundMoney(num(monthSalesAgg._sum.totalAmount)),
        monthlyOrders: monthSalesAgg._count,
        totalMedicines,
        totalStockValue: roundMoney(totalStockValue),
        lowStockMedicines,
        nearExpiryMedicines,
        expiredStock,
        totalCustomers,
        totalSuppliers,
        pendingPurchases,
        outstandingPayments: roundMoney(num(outstandingSuppliers._sum.currentBalance)),
        grossProfit,
        netProfit,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get("/charts", async (req, res, next) => {
  try {
    const branchFilter = req.activeBranchId ? { branchId: req.activeBranchId } : {};
    const now = new Date();
    const fourteenDaysAgo = new Date(now.getTime() - 13 * 24 * 60 * 60 * 1000);
    fourteenDaysAgo.setHours(0, 0, 0, 0);

    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [recentSales, monthlySales, monthlyPurchases, monthlyExpenses, saleItems, branches, stockMovements] =
      await Promise.all([
        prisma.sale.findMany({
          where: { ...branchFilter, status: { not: "CANCELLED" }, saleDate: { gte: fourteenDaysAgo } },
          select: { saleDate: true, totalAmount: true },
        }),
        prisma.sale.findMany({
          where: { ...branchFilter, status: { not: "CANCELLED" }, saleDate: { gte: sixMonthsAgo } },
          select: {
            saleDate: true,
            totalAmount: true,
            items: { select: { quantity: true, returnedQty: true, costPrice: true } },
          },
        }),
        prisma.purchaseOrder.findMany({
          where: { ...branchFilter, status: { not: "CANCELLED" }, orderDate: { gte: sixMonthsAgo } },
          select: { orderDate: true, totalAmount: true },
        }),
        prisma.expense.findMany({
          where: { ...branchFilter, expenseDate: { gte: sixMonthsAgo } },
          select: { expenseDate: true, amount: true },
        }),
        prisma.saleItem.findMany({
          where: { sale: { ...branchFilter, status: { not: "CANCELLED" } } },
          include: {
            medicine: { select: { id: true, name: true, category: { select: { name: true } } } },
          },
        }),
        prisma.branch.findMany({
          where: { status: "ACTIVE" },
          include: {
            sales: {
              where: { status: { not: "CANCELLED" } },
              select: { totalAmount: true },
            },
          },
        }),
        prisma.stockMovement.findMany({
          where: { ...branchFilter, createdAt: { gte: fourteenDaysAgo } },
          select: { createdAt: true, movementType: true, quantityDelta: true },
        }),
      ]);

    // Daily sales (last 14 days)
    const dailyMap = new Map<string, number>();
    for (let i = 0; i < 14; i++) {
      const d = new Date(fourteenDaysAgo.getTime() + i * 86400000);
      dailyMap.set(d.toISOString().slice(0, 10), 0);
    }
    for (const s of recentSales) {
      const key = s.saleDate.toISOString().slice(0, 10);
      dailyMap.set(key, roundMoney((dailyMap.get(key) || 0) + num(s.totalAmount)));
    }
    const dailySales = Array.from(dailyMap.entries()).map(([date, revenue]) => ({
      date: date.slice(5),
      revenue,
    }));

    // Monthly revenue, purchase & P&L (last 6 months)
    const monthBuckets = new Map<
      string,
      { month: string; revenue: number; purchases: number; cogs: number; expenses: number; profit: number }
    >();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const label = d.toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
      monthBuckets.set(key, { month: label, revenue: 0, purchases: 0, cogs: 0, expenses: 0, profit: 0 });
    }
    for (const s of monthlySales) {
      const key = `${s.saleDate.getFullYear()}-${String(s.saleDate.getMonth() + 1).padStart(2, "0")}`;
      const b = monthBuckets.get(key);
      if (b) {
        b.revenue = roundMoney(b.revenue + num(s.totalAmount));
        const cogs = s.items.reduce(
          (acc, it) => acc + Math.max(0, it.quantity - it.returnedQty) * num(it.costPrice),
          0
        );
        b.cogs = roundMoney(b.cogs + cogs);
      }
    }
    for (const p of monthlyPurchases) {
      const key = `${p.orderDate.getFullYear()}-${String(p.orderDate.getMonth() + 1).padStart(2, "0")}`;
      const b = monthBuckets.get(key);
      if (b) b.purchases = roundMoney(b.purchases + num(p.totalAmount));
    }
    for (const e of monthlyExpenses) {
      const key = `${e.expenseDate.getFullYear()}-${String(e.expenseDate.getMonth() + 1).padStart(2, "0")}`;
      const b = monthBuckets.get(key);
      if (b) b.expenses = roundMoney(b.expenses + num(e.amount));
    }
    const monthlyAnalytics = Array.from(monthBuckets.values()).map((b) => ({
      ...b,
      profit: roundMoney(b.revenue - b.cogs - b.expenses),
    }));

    // Top-selling medicines & Category-wise sales
    const medMap = new Map<string, { name: string; qty: number; revenue: number }>();
    const catMap = new Map<string, number>();
    for (const it of saleItems) {
      const netQty = Math.max(0, it.quantity - it.returnedQty);
      const rev = num(it.lineTotal);
      const curMed = medMap.get(it.medicineId) || { name: it.medicine.name, qty: 0, revenue: 0 };
      curMed.qty += netQty;
      curMed.revenue = roundMoney(curMed.revenue + rev);
      medMap.set(it.medicineId, curMed);

      const catName = it.medicine.category.name;
      catMap.set(catName, roundMoney((catMap.get(catName) || 0) + rev));
    }

    const topMedicines = Array.from(medMap.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 8);

    const categorySales = Array.from(catMap.entries())
      .map(([category, revenue]) => ({ category, revenue }))
      .sort((a, b) => b.revenue - a.revenue);

    const branchPerformance = branches.map((b) => ({
      branch: b.name,
      code: b.code,
      revenue: roundMoney(b.sales.reduce((acc, s) => acc + num(s.totalAmount), 0)),
      orders: b.sales.length,
    }));

    const movementSummaryMap = new Map<string, { type: string; units: number }>();
    for (const m of stockMovements) {
      const prev = movementSummaryMap.get(m.movementType) || { type: m.movementType, units: 0 };
      prev.units += Math.abs(m.quantityDelta);
      movementSummaryMap.set(m.movementType, prev);
    }

    return res.json({
      dailySales,
      monthlyAnalytics,
      topMedicines,
      categorySales,
      branchPerformance,
      stockMovementAnalysis: Array.from(movementSummaryMap.values()),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/alerts", async (req, res, next) => {
  try {
    const branchFilter = req.activeBranchId ? { branchId: req.activeBranchId } : {};
    const now = new Date();
    const in60Days = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);

    const [recentSales, recentPurchases, lowStockList, expiringBatches, pendingSuppliers, activityLogs] =
      await Promise.all([
        prisma.sale.findMany({
          where: branchFilter,
          orderBy: { saleDate: "desc" },
          take: 6,
          include: {
            customer: { select: { fullName: true } },
            branch: { select: { name: true, code: true } },
          },
        }),
        prisma.purchaseOrder.findMany({
          where: branchFilter,
          orderBy: { orderDate: "desc" },
          take: 6,
          include: {
            supplier: { select: { companyName: true } },
            branch: { select: { name: true, code: true } },
          },
        }),
        prisma.inventory.findMany({
          where: branchFilter,
          include: {
            medicine: { select: { id: true, name: true, medicineCode: true, minReorderLevel: true } },
            branch: { select: { name: true, code: true } },
          },
        }),
        prisma.medicineBatch.findMany({
          where: {
            ...branchFilter,
            availableQty: { gt: 0 },
            expiryDate: { lte: in60Days },
          },
          orderBy: { expiryDate: "asc" },
          take: 8,
          include: {
            medicine: { select: { name: true, medicineCode: true } },
            branch: { select: { name: true, code: true } },
          },
        }),
        prisma.supplier.findMany({
          where: { currentBalance: { gt: 0 } },
          orderBy: { currentBalance: "desc" },
          take: 6,
          select: { id: true, supplierCode: true, companyName: true, currentBalance: true, paymentTermsDays: true },
        }),
        prisma.auditLog.findMany({
          where: req.activeBranchId ? { branchId: req.activeBranchId } : {},
          orderBy: { createdAt: "desc" },
          take: 10,
          include: { user: { select: { fullName: true, email: true } } },
        }),
      ]);

    const lowStockNotifications = lowStockList
      .filter((inv) => inv.totalAvailableQty <= (inv.reorderLevel || inv.medicine.minReorderLevel))
      .slice(0, 8);

    return res.json({
      recentTransactions: recentSales,
      recentPurchases,
      lowStockNotifications,
      expiryAlerts: expiringBatches,
      pendingSupplierPayments: pendingSuppliers,
      activityLogs,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
