import { Router } from "express";
import { PaymentMethod } from "@prisma/client";
import { z } from "zod";
import * as XLSX from "xlsx";
import PDFDocument from "pdfkit";
import { prisma } from "../lib/prisma.js";
import { createAuditLog } from "../lib/audit.js";
import { num, roundMoney } from "../lib/decimal.js";
import { authenticate, requirePermission, resolveTargetBranchId } from "../middleware/auth.js";
import { uploadPrescription } from "../middleware/upload.js";
import { validateBody } from "../middleware/validate.js";

const router = Router();
router.use(authenticate);

router.get("/export", requirePermission("customers:view"), async (req, res, next) => {
  try {
    const customers = await prisma.customer.findMany({
      where:
        req.user!.roles.includes("CUSTOMER") && req.user!.customerId
          ? { id: req.user!.customerId }
          : {},
      include: { _count: { select: { sales: true, prescriptions: true } } },
      orderBy: { fullName: "asc" },
    });

    const rows = customers.map((c) => ({
      "Customer Code": c.customerCode,
      "Full Name": c.fullName,
      Phone: c.phone,
      Email: c.email || "",
      Address: c.address || "",
      GSTIN: c.gstin || "",
      "Total Orders": c._count.sales,
      Prescriptions: c._count.prescriptions,
      "Loyalty Points": c.loyaltyPoints,
      "Credit Limit": num(c.creditLimit),
      "Outstanding Balance": num(c.outstandingBalance),
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, "Customers");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader("Content-Disposition", 'attachment; filename="medicore-customers.xlsx"');
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
});

router.get("/", requirePermission("customers:view"), async (req, res, next) => {
  try {
    const search = (req.query.search as string | undefined)?.trim();
    const filter = (req.query.filter as string | undefined) || "all";
    const sortBy = (req.query.sortBy as string | undefined) || "recent";
    const canSeeMedical =
      req.user!.roles.includes("SUPER_ADMIN") ||
      req.user!.permissions.has("customers:medical_view");

    const orderBy =
      sortBy === "name"
        ? { fullName: "asc" as const }
        : sortBy === "loyalty"
        ? { loyaltyPoints: "desc" as const }
        : sortBy === "balance"
        ? { outstandingBalance: "desc" as const }
        : { createdAt: "desc" as const };

    const customers = await prisma.customer.findMany({
      where: {
        ...(req.user!.roles.includes("CUSTOMER") && req.user!.customerId
          ? { id: req.user!.customerId }
          : {}),
        ...(filter === "credit" ? { outstandingBalance: { gt: 0 } } : {}),
        ...(filter === "prescriptions" ? { prescriptions: { some: {} } } : {}),
        ...(search
          ? {
              OR: [
                { fullName: { contains: search, mode: "insensitive" } },
                { phone: { contains: search, mode: "insensitive" } },
                { customerCode: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy,
      include: {
        _count: { select: { sales: true, prescriptions: true, salesReturns: true } },
      },
    });

    const sanitized = customers.map((c) => ({
      ...c,
      medicalNotes: canSeeMedical ? c.medicalNotes : undefined,
      dateOfBirth: canSeeMedical ? c.dateOfBirth : undefined,
    }));

    return res.json({ customers: sanitized });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", requirePermission("customers:view"), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (
      req.user!.roles.includes("CUSTOMER") &&
      req.user!.customerId &&
      req.user!.customerId !== id
    ) {
      return res.status(403).json({ error: "Forbidden: cannot view another customer profile" });
    }

    const canSeeMedical =
      req.user!.roles.includes("SUPER_ADMIN") ||
      req.user!.permissions.has("customers:medical_view");

    const customer = await prisma.customer.findUnique({
      where: { id },
      include: {
        sales: {
          orderBy: { saleDate: "desc" },
          take: 50,
          include: {
            branch: { select: { name: true, code: true } },
            items: {
              include: {
                medicine: { select: { name: true } },
                batch: { select: { batchNumber: true } },
              },
            },
          },
        },
        prescriptions: canSeeMedical
          ? {
              orderBy: { issuedDate: "desc" },
              include: { verifiedBy: { select: { fullName: true } } },
            }
          : false,
        salesReturns: {
          orderBy: { createdAt: "desc" },
          include: { sale: { select: { invoiceNumber: true } } },
        },
        payments: {
          orderBy: { paymentDate: "desc" },
          take: 25,
        },
      },
    });
    if (!customer) return res.status(404).json({ error: "Customer not found" });

    const totalSpent = roundMoney(
      customer.sales
        .filter((s) => s.status !== "CANCELLED")
        .reduce((sum, s) => sum + num(s.totalAmount), 0)
    );

    return res.json({
      customer: {
        ...customer,
        totalSpent,
        medicalNotes: canSeeMedical ? customer.medicalNotes : undefined,
        dateOfBirth: canSeeMedical ? customer.dateOfBirth : undefined,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get("/:id/invoices/:saleId/pdf", requirePermission("customers:view"), async (req, res, next) => {
  try {
    const customerId = String(req.params.id);
    const saleId = String(req.params.saleId);
    if (
      req.user!.roles.includes("CUSTOMER") &&
      req.user!.customerId &&
      req.user!.customerId !== customerId
    ) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const sale = await prisma.sale.findFirst({
      where: { id: saleId, customerId },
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
    if (!sale) return res.status(404).json({ error: "Customer invoice not found" });

    const doc = new PDFDocument({ margin: 40, size: "A4" });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${sale.invoiceNumber}.pdf"`);
    doc.pipe(res);

    doc.fontSize(18).fillColor("#0F223D").text("MEDICORE ERP — TAX INVOICE");
    doc.fontSize(10).fillColor("#475569").text(`${sale.branch.name} (${sale.branch.code})`);
    doc.text(`${sale.branch.address}, ${sale.branch.city}, ${sale.branch.state} - ${sale.branch.pincode}`);
    doc.text(`GSTIN: ${sale.branch.gstin} | DL No: ${sale.branch.drugLicenseNo}`);
    doc.moveDown();

    doc.fontSize(10).fillColor("#0F172A");
    doc.text(`Invoice No: ${sale.invoiceNumber}      Date: ${sale.saleDate.toISOString().slice(0, 10)}`);
    doc.text(`Customer: ${sale.customer?.fullName || "Walk-in"} (${sale.customer?.phone || ""})`);
    doc.moveDown();

    doc.fontSize(9).fillColor("#0F223D").text("Item | Batch | Exp | Qty | MRP | Price | GST% | Total");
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
    doc.fontSize(10).fillColor("#0F172A");
    doc.text(`CGST: ₹${num(sale.cgstAmount).toFixed(2)} | SGST: ₹${num(sale.sgstAmount).toFixed(2)}`, { align: "right" });
    doc.fontSize(12).fillColor("#0D9488").text(`Grand Total: ₹${num(sale.totalAmount).toFixed(2)}`, { align: "right" });
    doc.end();
  } catch (err) {
    next(err);
  }
});

const customerSchema = z.object({
  fullName: z.string().trim().min(1),
  phone: z.string().trim().min(3),
  email: z.string().email().optional().or(z.literal("")),
  address: z.string().optional(),
  dateOfBirth: z.string().optional().nullable(),
  gstin: z.string().optional().nullable(),
  creditLimit: z.coerce.number().min(0).default(0),
  medicalNotes: z.string().optional().nullable(),
});

router.post("/", requirePermission("customers:manage"), validateBody(customerSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof customerSchema>;
    const customer = await prisma.customer.create({
      data: {
        customerCode: `CUST-${Math.floor(10000 + Math.random() * 90000)}`,
        fullName: data.fullName,
        phone: data.phone,
        email: data.email || null,
        address: data.address || null,
        dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null,
        gstin: data.gstin || null,
        creditLimit: data.creditLimit,
        medicalNotes: data.medicalNotes || null,
      },
    });
    await createAuditLog({
      userId: req.user!.id,
      action: "CREATE_CUSTOMER",
      entityType: "Customer",
      entityId: customer.id,
      newValues: { fullName: customer.fullName },
    });
    return res.status(201).json({ customer });
  } catch (err) {
    next(err);
  }
});

router.put("/:id", requirePermission("customers:manage"), validateBody(customerSchema.partial()), async (req, res, next) => {
  try {
    const data = req.body as Partial<z.infer<typeof customerSchema>>;
    const updated = await prisma.customer.update({
      where: { id: String(req.params.id) },
      data: {
        ...data,
        email: data.email === "" ? null : data.email,
        dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : data.dateOfBirth === "" ? null : undefined,
      },
    });
    await createAuditLog({
      userId: req.user!.id,
      action: "UPDATE_CUSTOMER",
      entityType: "Customer",
      entityId: updated.id,
      newValues: { fullName: updated.fullName },
    });
    return res.json({ customer: updated });
  } catch (err) {
    next(err);
  }
});

router.post("/:id/loyalty", requirePermission("customers:manage"), async (req, res, next) => {
  try {
    const { delta, reason } = z
      .object({
        delta: z.coerce.number().int().refine((n) => n !== 0),
        reason: z.string().min(2),
      })
      .parse(req.body);

    const customer = await prisma.customer.findUnique({ where: { id: String(req.params.id) } });
    if (!customer) return res.status(404).json({ error: "Customer not found" });

    const nextPoints = Math.max(0, customer.loyaltyPoints + delta);
    const updated = await prisma.customer.update({
      where: { id: customer.id },
      data: { loyaltyPoints: nextPoints },
    });

    await createAuditLog({
      userId: req.user!.id,
      action: "ADJUST_LOYALTY_POINTS",
      entityType: "Customer",
      entityId: customer.id,
      oldValues: { loyaltyPoints: customer.loyaltyPoints },
      newValues: { loyaltyPoints: nextPoints, reason },
    });

    return res.json({ customer: updated });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/:id/prescriptions",
  requirePermission("customers:medical_view"),
  uploadPrescription.single("file"),
  async (req, res, next) => {
    try {
      const customerId = String(req.params.id);
      if (
        req.user!.roles.includes("CUSTOMER") &&
        req.user!.customerId &&
        req.user!.customerId !== customerId
      ) {
        return res.status(403).json({ error: "Forbidden" });
      }

      const { doctorName, doctorRegNo, patientAge, notes, branchId: explicitBranch } = z
        .object({
          doctorName: z.string().min(2),
          doctorRegNo: z.string().optional(),
          patientAge: z.coerce.number().int().min(0).max(120).optional(),
          notes: z.string().optional(),
          branchId: z.string().optional(),
        })
        .parse(req.body);

      const branchId = resolveTargetBranchId(req, explicitBranch);
      if (!branchId) return res.status(400).json({ error: "Branch is required" });

      const rx = await prisma.prescription.create({
        data: {
          prescriptionNo: `RX-${Date.now().toString().slice(-6)}`,
          customerId,
          branchId,
          doctorName,
          doctorRegNo: doctorRegNo || null,
          patientAge: patientAge ?? null,
          fileUrl: req.file ? `/uploads/${req.file.filename}` : null,
          fileName: req.file?.originalname || null,
          verifiedById: req.user!.id,
          notes: notes || null,
        },
      });
      return res.status(201).json({ prescription: rx });
    } catch (err) {
      next(err);
    }
  }
);

router.post("/:id/payments", requirePermission("finance:manage"), async (req, res, next) => {
  try {
    const { amount, method, branchId: explicitBranch, transactionRef } = z
      .object({
        amount: z.coerce.number().positive(),
        method: z.nativeEnum(PaymentMethod).default("UPI"),
        branchId: z.string().optional(),
        transactionRef: z.string().optional(),
      })
      .parse(req.body);

    const branchId = resolveTargetBranchId(req, explicitBranch);
    if (!branchId) return res.status(400).json({ error: "Branch is required" });

    const customer = await prisma.customer.findUnique({ where: { id: String(req.params.id) } });
    if (!customer) return res.status(404).json({ error: "Customer not found" });

    const payment = await prisma.$transaction(async (tx) => {
      const p = await tx.payment.create({
        data: {
          paymentNumber: `CPAY-${Date.now().toString().slice(-6)}`,
          direction: "INBOUND",
          referenceType: "CUSTOMER_PAYMENT",
          customerId: customer.id,
          branchId,
          method,
          amount,
          transactionRef,
          status: "COMPLETED",
          recordedById: req.user!.id,
        },
      });

      const nextBal = roundMoney(Math.max(0, num(customer.outstandingBalance) - amount));
      await tx.customer.update({
        where: { id: customer.id },
        data: { outstandingBalance: nextBal },
      });
      return p;
    });

    return res.status(201).json({ payment });
  } catch (err) {
    next(err);
  }
});

export default router;
