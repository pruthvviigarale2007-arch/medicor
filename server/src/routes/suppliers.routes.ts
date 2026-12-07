import { Router } from "express";
import { PaymentMethod } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { createAuditLog } from "../lib/audit.js";
import { num, roundMoney } from "../lib/decimal.js";
import { authenticate, requirePermission, resolveTargetBranchId } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";

const router = Router();
router.use(authenticate);

router.get("/", requirePermission("suppliers:view"), async (req, res, next) => {
  try {
    const search = (req.query.search as string | undefined)?.trim();
    const suppliers = await prisma.supplier.findMany({
      where: {
        ...(req.user!.roles.includes("SUPPLIER") && req.user!.supplierId
          ? { id: req.user!.supplierId }
          : {}),
        ...(search
          ? {
              OR: [
                { companyName: { contains: search, mode: "insensitive" } },
                { contactPerson: { contains: search, mode: "insensitive" } },
                { supplierCode: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: { companyName: "asc" },
      include: {
        _count: { select: { purchaseOrders: true, payments: true } },
      },
    });
    return res.json({ suppliers });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", requirePermission("suppliers:view"), async (req, res, next) => {
  try {
    const supplier = await prisma.supplier.findUnique({
      where: { id: String(req.params.id) },
      include: {
        purchaseOrders: { orderBy: { orderDate: "desc" }, take: 20 },
        payments: { orderBy: { paymentDate: "desc" }, take: 20 },
        purchaseReturns: { orderBy: { createdAt: "desc" }, take: 10 },
      },
    });
    if (!supplier) return res.status(404).json({ error: "Supplier not found" });
    return res.json({ supplier });
  } catch (err) {
    next(err);
  }
});

const supplierSchema = z.object({
  companyName: z.string().min(2),
  contactPerson: z.string().min(2),
  phone: z.string().min(7),
  email: z.string().email(),
  address: z.string().min(4),
  city: z.string().min(2),
  state: z.string().min(2),
  gstin: z.string().min(10).max(20),
  drugLicenseNo: z.string().min(4),
  paymentTermsDays: z.coerce.number().int().min(0).default(30),
  openingBalance: z.coerce.number().min(0).default(0),
});

router.post("/", requirePermission("suppliers:manage"), validateBody(supplierSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof supplierSchema>;
    const supplier = await prisma.supplier.create({
      data: {
        ...data,
        supplierCode: `SUP-${Math.floor(1000 + Math.random() * 9000)}`,
        currentBalance: data.openingBalance,
      },
    });
    await createAuditLog({
      userId: req.user!.id,
      action: "CREATE_SUPPLIER",
      entityType: "Supplier",
      entityId: supplier.id,
      newValues: { companyName: supplier.companyName },
    });
    return res.status(201).json({ supplier });
  } catch (err) {
    next(err);
  }
});

router.put("/:id", requirePermission("suppliers:manage"), validateBody(supplierSchema.partial()), async (req, res, next) => {
  try {
    const updated = await prisma.supplier.update({
      where: { id: String(req.params.id) },
      data: req.body,
    });
    return res.json({ supplier: updated });
  } catch (err) {
    next(err);
  }
});

router.post("/:id/payments", requirePermission("suppliers:pay"), async (req, res, next) => {
  try {
    const { amount, method, purchaseOrderId, branchId: explicitBranch, transactionRef, notes } = z
      .object({
        amount: z.coerce.number().positive(),
        method: z.nativeEnum(PaymentMethod).default("BANK_TRANSFER"),
        purchaseOrderId: z.string().optional().nullable(),
        branchId: z.string().optional(),
        transactionRef: z.string().optional(),
        notes: z.string().optional(),
      })
      .parse(req.body);

    const branchId = resolveTargetBranchId(req, explicitBranch);
    if (!branchId) return res.status(400).json({ error: "Branch is required for payment" });

    const supplier = await prisma.supplier.findUnique({ where: { id: String(req.params.id) } });
    if (!supplier) return res.status(404).json({ error: "Supplier not found" });

    const result = await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          paymentNumber: `SPAY-${Date.now().toString().slice(-6)}`,
          direction: "OUTBOUND",
          referenceType: "SUPPLIER_PAYMENT",
          supplierId: supplier.id,
          purchaseOrderId: purchaseOrderId || null,
          branchId,
          method,
          amount,
          transactionRef,
          status: "COMPLETED",
          recordedById: req.user!.id,
          notes,
        },
      });

      const nextBalance = roundMoney(Math.max(0, num(supplier.currentBalance) - amount));
      await tx.supplier.update({
        where: { id: supplier.id },
        data: { currentBalance: nextBalance },
      });

      if (purchaseOrderId) {
        await tx.purchaseOrder.update({
          where: { id: purchaseOrderId },
          data: { paidAmount: { increment: amount } },
        });
      }

      return payment;
    });

    return res.status(201).json({ payment: result });
  } catch (err) {
    next(err);
  }
});

export default router;
