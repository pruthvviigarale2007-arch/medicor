import { Router } from "express";
import { PaymentMethod } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { num, roundMoney } from "../lib/decimal.js";
import { authenticate, requirePermission, resolveTargetBranchId } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";

const router = Router();
router.use(authenticate);

router.get("/overview", requirePermission("finance:view"), async (req, res, next) => {
  try {
    const branchFilter = req.activeBranchId ? { branchId: req.activeBranchId } : {};
    const fromDate = req.query.from ? new Date(String(req.query.from)) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const toDate = req.query.to ? new Date(String(req.query.to)) : new Date();
    toDate.setHours(23, 59, 59, 999);

    const [sales, saleItems, purchases, expenses, payments, suppliers, customers, damageMovements] =
      await Promise.all([
        prisma.sale.findMany({
          where: { ...branchFilter, status: { not: "CANCELLED" }, saleDate: { gte: fromDate, lte: toDate } },
          select: {
            totalAmount: true,
            taxableAmount: true,
            cgstAmount: true,
            sgstAmount: true,
            igstAmount: true,
            discountAmount: true,
            paidAmount: true,
          },
        }),
        prisma.saleItem.findMany({
          where: { sale: { ...branchFilter, status: { not: "CANCELLED" }, saleDate: { gte: fromDate, lte: toDate } } },
          select: { quantity: true, returnedQty: true, costPrice: true },
        }),
        prisma.purchaseOrder.aggregate({
          where: { ...branchFilter, status: { not: "CANCELLED" }, orderDate: { gte: fromDate, lte: toDate } },
          _sum: { totalAmount: true, taxAmount: true, paidAmount: true },
        }),
        prisma.expense.findMany({
          where: { ...branchFilter, expenseDate: { gte: fromDate, lte: toDate } },
        }),
        prisma.payment.findMany({
          where: { ...branchFilter, paymentDate: { gte: fromDate, lte: toDate } },
          select: { direction: true, amount: true, method: true },
        }),
        prisma.supplier.aggregate({ _sum: { currentBalance: true } }),
        prisma.customer.aggregate({ _sum: { outstandingBalance: true } }),
        prisma.stockMovement.findMany({
          where: {
            ...branchFilter,
            movementType: { in: ["DAMAGE_WRITE_OFF", "EXPIRED_QUARANTINE"] },
            createdAt: { gte: fromDate, lte: toDate },
          },
          select: { quantityDelta: true, unitCost: true },
        }),
      ]);

    const grossSalesRevenue = roundMoney(sales.reduce((s, x) => s + num(x.totalAmount), 0));
    const netTaxableRevenue = roundMoney(sales.reduce((s, x) => s + num(x.taxableAmount), 0));
    const totalDiscounts = roundMoney(sales.reduce((s, x) => s + num(x.discountAmount), 0));
    const outputGst = roundMoney(
      sales.reduce((s, x) => s + num(x.cgstAmount) + num(x.sgstAmount) + num(x.igstAmount), 0)
    );
    const cogs = roundMoney(
      saleItems.reduce((s, it) => s + Math.max(0, it.quantity - it.returnedQty) * num(it.costPrice), 0)
    );
    const operatingExpenses = roundMoney(expenses.reduce((s, e) => s + num(e.amount), 0));
    const writeOffLoss = roundMoney(
      damageMovements.reduce((s, m) => s + Math.abs(m.quantityDelta) * num(m.unitCost), 0)
    );

    // Strictly distinguish Revenue vs Gross Profit vs Net Profit
    const grossProfit = roundMoney(netTaxableRevenue - cogs);
    const grossMarginPercent = netTaxableRevenue > 0 ? roundMoney((grossProfit / netTaxableRevenue) * 100) : 0;
    const netProfit = roundMoney(grossProfit - operatingExpenses - writeOffLoss);
    const netMarginPercent = netTaxableRevenue > 0 ? roundMoney((netProfit / netTaxableRevenue) * 100) : 0;

    const cashInflow = roundMoney(
      payments.filter((p) => p.direction === "INBOUND").reduce((s, p) => s + num(p.amount), 0)
    );
    const cashOutflow = roundMoney(
      payments.filter((p) => p.direction === "OUTBOUND").reduce((s, p) => s + num(p.amount), 0)
    );

    return res.json({
      pnl: {
        grossSalesRevenue,
        netTaxableRevenue,
        totalDiscounts,
        outputGst,
        cogs,
        grossProfit,
        grossMarginPercent,
        operatingExpenses,
        writeOffLoss,
        netProfit,
        netMarginPercent,
      },
      purchases: {
        totalPurchaseExpenditure: roundMoney(num(purchases._sum.totalAmount)),
        inputGstCredit: roundMoney(num(purchases._sum.taxAmount)),
        netGstPayable: roundMoney(outputGst - num(purchases._sum.taxAmount)),
      },
      balances: {
        supplierOutstanding: roundMoney(num(suppliers._sum.currentBalance)),
        customerOutstanding: roundMoney(num(customers._sum.outstandingBalance)),
      },
      cashFlow: {
        inflow: cashInflow,
        outflow: cashOutflow,
        netCashFlow: roundMoney(cashInflow - cashOutflow),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get("/expenses", requirePermission("finance:view"), async (req, res, next) => {
  try {
    const expenses = await prisma.expense.findMany({
      where: req.activeBranchId ? { branchId: req.activeBranchId } : {},
      orderBy: { expenseDate: "desc" },
      include: {
        branch: { select: { name: true, code: true } },
        recordedBy: { select: { fullName: true } },
      },
    });
    return res.json({ expenses });
  } catch (err) {
    next(err);
  }
});

const expenseSchema = z.object({
  branchId: z.string().optional(),
  category: z.string().min(2),
  description: z.string().min(3),
  amount: z.coerce.number().positive(),
  taxAmount: z.coerce.number().min(0).default(0),
  paymentMethod: z.nativeEnum(PaymentMethod).default("BANK_TRANSFER"),
  expenseDate: z.string().optional(),
  vendorName: z.string().optional(),
  receiptRef: z.string().optional(),
});

router.post("/expenses", requirePermission("finance:manage"), validateBody(expenseSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof expenseSchema>;
    const branchId = resolveTargetBranchId(req, data.branchId);
    if (!branchId) return res.status(400).json({ error: "Branch is required" });

    const expense = await prisma.$transaction(async (tx) => {
      const exp = await tx.expense.create({
        data: {
          expenseNumber: `EXP-${Date.now().toString().slice(-6)}`,
          branchId,
          category: data.category,
          description: data.description,
          amount: data.amount,
          taxAmount: data.taxAmount,
          paymentMethod: data.paymentMethod,
          expenseDate: data.expenseDate ? new Date(data.expenseDate) : new Date(),
          vendorName: data.vendorName || null,
          receiptRef: data.receiptRef || null,
          recordedById: req.user!.id,
        },
      });

      await tx.payment.create({
        data: {
          paymentNumber: `EPAY-${Date.now().toString().slice(-6)}`,
          direction: "OUTBOUND",
          referenceType: "EXPENSE",
          branchId,
          method: data.paymentMethod,
          amount: data.amount,
          status: "COMPLETED",
          recordedById: req.user!.id,
          notes: `${data.category}: ${data.description}`,
        },
      });

      if (data.paymentMethod === "CASH") {
        const openReg = await tx.cashRegister.findFirst({ where: { branchId, status: "OPEN" } });
        if (openReg) {
          const nextCashExp = roundMoney(num(openReg.cashExpenses) + data.amount);
          const nextExpected = roundMoney(
            num(openReg.openingCash) + num(openReg.cashSales) - num(openReg.cashRefunds) - nextCashExp
          );
          await tx.cashRegister.update({
            where: { id: openReg.id },
            data: { cashExpenses: nextCashExp, expectedClosing: nextExpected },
          });
        }
      }

      return exp;
    });

    return res.status(201).json({ expense });
  } catch (err) {
    next(err);
  }
});

router.get("/payments", requirePermission("finance:view"), async (req, res, next) => {
  try {
    const payments = await prisma.payment.findMany({
      where: req.activeBranchId ? { branchId: req.activeBranchId } : {},
      orderBy: { paymentDate: "desc" },
      take: 150,
      include: {
        branch: { select: { name: true, code: true } },
        supplier: { select: { companyName: true } },
        customer: { select: { fullName: true } },
        recordedBy: { select: { fullName: true } },
      },
    });
    return res.json({ payments });
  } catch (err) {
    next(err);
  }
});

router.get("/cash-registers", requirePermission("finance:view"), async (req, res, next) => {
  try {
    const registers = await prisma.cashRegister.findMany({
      where: req.activeBranchId ? { branchId: req.activeBranchId } : {},
      orderBy: { openedAt: "desc" },
      take: 50,
      include: {
        branch: { select: { name: true, code: true } },
        openedBy: { select: { fullName: true } },
        closedBy: { select: { fullName: true } },
      },
    });
    return res.json({ registers });
  } catch (err) {
    next(err);
  }
});

export default router;
