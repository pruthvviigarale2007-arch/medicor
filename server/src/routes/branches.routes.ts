import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { createAuditLog } from "../lib/audit.js";
import { num, roundMoney } from "../lib/decimal.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";

const router = Router();
router.use(authenticate);

router.get("/", async (req, res, next) => {
  try {
    const isCrossBranch =
      req.user!.roles.includes("SUPER_ADMIN") ||
      req.user!.roles.includes("PHARMACY_ADMIN") ||
      req.user!.roles.includes("ACCOUNTANT");

    const branches = await prisma.branch.findMany({
      where: isCrossBranch ? {} : req.user!.branchId ? { id: req.user!.branchId } : {},
      orderBy: [{ isHeadquarters: "desc" }, { name: "asc" }],
      include: {
        manager: { select: { id: true, fullName: true, email: true } },
        _count: { select: { employees: true, sales: true, inventories: true } },
      },
    });
    return res.json({ branches });
  } catch (err) {
    next(err);
  }
});

router.get("/comparison", requirePermission("branches:view"), async (_req, res, next) => {
  try {
    const branches = await prisma.branch.findMany({
      include: {
        manager: { select: { fullName: true } },
        sales: { where: { status: { not: "CANCELLED" } }, select: { totalAmount: true } },
        expenses: { select: { amount: true } },
        batches: {
          where: { availableQty: { gt: 0 }, status: "ACTIVE" },
          select: { availableQty: true, purchasePrice: true },
        },
        _count: { select: { employees: true } },
      },
    });

    const comparison = branches.map((b) => {
      const revenue = roundMoney(b.sales.reduce((s, x) => s + num(x.totalAmount), 0));
      const expenses = roundMoney(b.expenses.reduce((s, x) => s + num(x.amount), 0));
      const stockValue = roundMoney(b.batches.reduce((s, x) => s + x.availableQty * num(x.purchasePrice), 0));
      return {
        id: b.id,
        code: b.code,
        name: b.name,
        city: b.city,
        status: b.status,
        manager: b.manager?.fullName || "Unassigned",
        employees: b._count.employees,
        orders: b.sales.length,
        revenue,
        expenses,
        stockValue,
      };
    });

    return res.json({ comparison });
  } catch (err) {
    next(err);
  }
});

const branchSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2),
  address: z.string().min(4),
  city: z.string().min(2),
  state: z.string().min(2),
  pincode: z.string().min(4),
  phone: z.string().min(7),
  email: z.string().email(),
  gstin: z.string().min(10),
  drugLicenseNo: z.string().min(4),
  isHeadquarters: z.boolean().default(false),
  managerId: z.string().optional().nullable(),
});

router.post("/", requirePermission("branches:manage"), validateBody(branchSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof branchSchema>;
    const branch = await prisma.branch.create({
      data: { ...data, managerId: data.managerId || null },
    });
    await createAuditLog({
      userId: req.user!.id,
      branchId: branch.id,
      action: "CREATE_BRANCH",
      entityType: "Branch",
      entityId: branch.id,
      newValues: { code: branch.code, name: branch.name },
    });
    return res.status(201).json({ branch });
  } catch (err) {
    next(err);
  }
});

router.put("/:id", requirePermission("branches:manage"), validateBody(branchSchema.partial()), async (req, res, next) => {
  try {
    const branch = await prisma.branch.update({
      where: { id: String(req.params.id) },
      data: req.body,
    });
    return res.json({ branch });
  } catch (err) {
    next(err);
  }
});

router.patch("/:id/status", requirePermission("branches:manage"), async (req, res, next) => {
  try {
    const { status } = z.object({ status: z.enum(["ACTIVE", "INACTIVE"]) }).parse(req.body);
    const branch = await prisma.branch.update({
      where: { id: String(req.params.id) },
      data: { status },
    });
    return res.json({ branch });
  } catch (err) {
    next(err);
  }
});

export default router;
