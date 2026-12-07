import { Router } from "express";
import * as XLSX from "xlsx";
import PDFDocument from "pdfkit";
import { prisma } from "../lib/prisma.js";
import { num, roundMoney } from "../lib/decimal.js";
import { authenticate, requirePermission } from "../middleware/auth.js";

const router = Router();
router.use(authenticate);

async function buildReportRows(
  type: string,
  branchId: string | null,
  from: Date,
  to: Date,
  categoryId?: string
): Promise<{ title: string; columns: string[]; rows: Array<Record<string, string | number>> }> {
  const branchWhere = branchId ? { branchId } : {};

  switch (type) {
    case "daily-sales":
    case "monthly-sales":
    case "annual-sales": {
      const sales = await prisma.sale.findMany({
        where: { ...branchWhere, status: { not: "CANCELLED" }, saleDate: { gte: from, lte: to } },
        include: { branch: { select: { name: true } }, customer: { select: { fullName: true } } },
        orderBy: { saleDate: "desc" },
      });
      return {
        title: `${type.replace("-", " ").toUpperCase()} REPORT`,
        columns: ["Invoice", "Date", "Branch", "Customer", "Method", "Taxable", "GST", "Total"],
        rows: sales.map((s) => ({
          Invoice: s.invoiceNumber,
          Date: s.saleDate.toISOString().slice(0, 10),
          Branch: s.branch.name,
          Customer: s.customer?.fullName || "Walk-in",
          Method: s.paymentMethod,
          Taxable: num(s.taxableAmount),
          GST: roundMoney(num(s.cgstAmount) + num(s.sgstAmount) + num(s.igstAmount)),
          Total: num(s.totalAmount),
        })),
      };
    }

    case "purchases": {
      const pos = await prisma.purchaseOrder.findMany({
        where: { ...branchWhere, orderDate: { gte: from, lte: to } },
        include: { supplier: { select: { companyName: true } }, branch: { select: { name: true } } },
        orderBy: { orderDate: "desc" },
      });
      return {
        title: "PURCHASE ORDERS REPORT",
        columns: ["PO Number", "Date", "Branch", "Supplier", "Status", "Subtotal", "Tax", "Total", "Paid"],
        rows: pos.map((p) => ({
          "PO Number": p.poNumber,
          Date: p.orderDate.toISOString().slice(0, 10),
          Branch: p.branch.name,
          Supplier: p.supplier.companyName,
          Status: p.status,
          Subtotal: num(p.subtotal),
          Tax: num(p.taxAmount),
          Total: num(p.totalAmount),
          Paid: num(p.paidAmount),
        })),
      };
    }

    case "stock":
    case "low-stock": {
      const invs = await prisma.inventory.findMany({
        where: {
          ...branchWhere,
          ...(categoryId ? { medicine: { categoryId } } : {}),
        },
        include: {
          branch: { select: { name: true } },
          medicine: { include: { category: { select: { name: true } } } },
        },
      });
      const filtered = type === "low-stock" ? invs.filter((i) => i.totalAvailableQty <= i.reorderLevel) : invs;
      return {
        title: type === "low-stock" ? "LOW STOCK REPORT" : "MEDICINE STOCK REPORT",
        columns: ["Code", "Medicine", "Category", "Branch", "Available Qty", "Reorder Level", "Status"],
        rows: filtered.map((i) => ({
          Code: i.medicine.medicineCode,
          Medicine: i.medicine.name,
          Category: i.medicine.category.name,
          Branch: i.branch.name,
          "Available Qty": i.totalAvailableQty,
          "Reorder Level": i.reorderLevel,
          Status: i.totalAvailableQty <= i.reorderLevel ? "LOW" : "OPTIMAL",
        })),
      };
    }

    case "expiry": {
      const batches = await prisma.medicineBatch.findMany({
        where: { ...branchWhere, availableQty: { gt: 0 } },
        include: { medicine: { select: { name: true } }, branch: { select: { name: true } } },
        orderBy: { expiryDate: "asc" },
      });
      return {
        title: "BATCH EXPIRY REPORT",
        columns: ["Batch", "Medicine", "Branch", "Expiry Date", "Qty", "Purchase Value", "Status"],
        rows: batches.map((b) => ({
          Batch: b.batchNumber,
          Medicine: b.medicine.name,
          Branch: b.branch.name,
          "Expiry Date": b.expiryDate.toISOString().slice(0, 10),
          Qty: b.availableQty,
          "Purchase Value": roundMoney(b.availableQty * num(b.purchasePrice)),
          Status: b.expiryDate <= new Date() ? "EXPIRED" : b.status,
        })),
      };
    }

    case "suppliers": {
      const sups = await prisma.supplier.findMany({ orderBy: { companyName: "asc" } });
      return {
        title: "SUPPLIER LEDGER REPORT",
        columns: ["Code", "Company", "Contact", "Phone", "GSTIN", "Terms (Days)", "Outstanding"],
        rows: sups.map((s) => ({
          Code: s.supplierCode,
          Company: s.companyName,
          Contact: s.contactPerson,
          Phone: s.phone,
          GSTIN: s.gstin,
          "Terms (Days)": s.paymentTermsDays,
          Outstanding: num(s.currentBalance),
        })),
      };
    }

    case "customers": {
      const custs = await prisma.customer.findMany({
        include: { _count: { select: { sales: true } } },
        orderBy: { fullName: "asc" },
      });
      return {
        title: "CUSTOMER REPORT",
        columns: ["Code", "Name", "Phone", "Purchases", "Loyalty Points", "Credit Balance"],
        rows: custs.map((c) => ({
          Code: c.customerCode,
          Name: c.fullName,
          Phone: c.phone,
          Purchases: c._count.sales,
          "Loyalty Points": c.loyaltyPoints,
          "Credit Balance": num(c.outstandingBalance),
        })),
      };
    }

    case "employees": {
      const emps = await prisma.employee.findMany({
        where: branchWhere,
        include: { branch: { select: { name: true } } },
      });
      return {
        title: "EMPLOYEE REPORT",
        columns: ["Code", "Name", "Branch", "Designation", "Department", "Shift", "Status"],
        rows: emps.map((e) => ({
          Code: e.employeeCode,
          Name: e.fullName,
          Branch: e.branch.name,
          Designation: e.designation,
          Department: e.department,
          Shift: `${e.shiftStart}-${e.shiftEnd}`,
          Status: e.status,
        })),
      };
    }

    case "tax": {
      const sales = await prisma.sale.findMany({
        where: { ...branchWhere, status: { not: "CANCELLED" }, saleDate: { gte: from, lte: to } },
      });
      return {
        title: "GST TAX REPORT",
        columns: ["Invoice", "Date", "Taxable", "CGST", "SGST", "IGST", "Invoice Total"],
        rows: sales.map((s) => ({
          Invoice: s.invoiceNumber,
          Date: s.saleDate.toISOString().slice(0, 10),
          Taxable: num(s.taxableAmount),
          CGST: num(s.cgstAmount),
          SGST: num(s.sgstAmount),
          IGST: num(s.igstAmount),
          "Invoice Total": num(s.totalAmount),
        })),
      };
    }

    case "stock-movements": {
      const moves = await prisma.stockMovement.findMany({
        where: { ...branchWhere, createdAt: { gte: from, lte: to } },
        include: {
          medicine: { select: { name: true } },
          batch: { select: { batchNumber: true } },
          branch: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 200,
      });
      return {
        title: "STOCK MOVEMENT AUDIT REPORT",
        columns: ["Date", "Branch", "Medicine", "Batch", "Type", "Delta", "Balance After", "Reason"],
        rows: moves.map((m) => ({
          Date: m.createdAt.toISOString().slice(0, 10),
          Branch: m.branch.name,
          Medicine: m.medicine.name,
          Batch: m.batch?.batchNumber || "-",
          Type: m.movementType,
          Delta: m.quantityDelta,
          "Balance After": m.balanceAfter,
          Reason: m.reason || "",
        })),
      };
    }

    case "pnl":
    case "branch-performance":
    default: {
      const branches = await prisma.branch.findMany({
        where: branchId ? { id: branchId } : {},
        include: {
          sales: {
            where: { status: { not: "CANCELLED" }, saleDate: { gte: from, lte: to } },
            include: { items: true },
          },
          expenses: { where: { expenseDate: { gte: from, lte: to } } },
        },
      });
      return {
        title: type === "pnl" ? "PROFIT & LOSS SUMMARY" : "BRANCH PERFORMANCE REPORT",
        columns: ["Branch", "Code", "Orders", "Taxable Revenue", "COGS", "Gross Profit", "Expenses", "Net Profit"],
        rows: branches.map((b) => {
          const rev = roundMoney(b.sales.reduce((s, x) => s + num(x.taxableAmount), 0));
          const cogs = roundMoney(
            b.sales.reduce(
              (s, x) => s + x.items.reduce((is, it) => is + (it.quantity - it.returnedQty) * num(it.costPrice), 0),
              0
            )
          );
          const gp = roundMoney(rev - cogs);
          const exp = roundMoney(b.expenses.reduce((s, e) => s + num(e.amount), 0));
          return {
            Branch: b.name,
            Code: b.code,
            Orders: b.sales.length,
            "Taxable Revenue": rev,
            COGS: cogs,
            "Gross Profit": gp,
            Expenses: exp,
            "Net Profit": roundMoney(gp - exp),
          };
        }),
      };
    }
  }
}

router.get("/:type", requirePermission("reports:view"), async (req, res, next) => {
  try {
    const from = req.query.from ? new Date(String(req.query.from)) : new Date(new Date().getFullYear(), new Date().getMonth() - 3, 1);
    const to = req.query.to ? new Date(String(req.query.to)) : new Date();
    to.setHours(23, 59, 59, 999);
    const categoryId = req.query.categoryId as string | undefined;

    const report = await buildReportRows(String(req.params.type), req.activeBranchId ?? null, from, to, categoryId);
    return res.json(report);
  } catch (err) {
    next(err);
  }
});

router.get("/:type/export", requirePermission("reports:export"), async (req, res, next) => {
  try {
    const format = (req.query.format as string) || "xlsx";
    const from = req.query.from ? new Date(String(req.query.from)) : new Date(new Date().getFullYear(), new Date().getMonth() - 3, 1);
    const to = req.query.to ? new Date(String(req.query.to)) : new Date();
    to.setHours(23, 59, 59, 999);
    const categoryId = req.query.categoryId as string | undefined;

    const report = await buildReportRows(String(req.params.type), req.activeBranchId ?? null, from, to, categoryId);

    if (format === "pdf") {
      const doc = new PDFDocument({ margin: 36, size: "A4", layout: "landscape" });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="medicore-${req.params.type}.pdf"`);
      doc.pipe(res);

      doc.fontSize(15).fillColor("#0F2544").text(`MEDICORE ERP — ${report.title}`);
      doc.fontSize(9).fillColor("#64748B").text(`Generated: ${new Date().toISOString().slice(0, 16)}`);
      doc.moveDown();

      doc.fontSize(8).fillColor("#0F2544").text(report.columns.join("  |  "));
      doc.moveTo(36, doc.y + 2).lineTo(800, doc.y + 2).stroke("#CBD5E1");
      doc.moveDown(0.5);

      for (const row of report.rows.slice(0, 120)) {
        doc.fillColor("#1E293B").text(report.columns.map((c) => String(row[c] ?? "")).join("  |  "));
      }
      doc.end();
      return;
    }

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(report.rows);
    XLSX.utils.book_append_sheet(wb, ws, "Report");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="medicore-${req.params.type}.xlsx"`);
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
});

export default router;
