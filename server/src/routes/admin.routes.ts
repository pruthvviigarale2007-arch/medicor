import { Router } from "express";
import { AccountStatus, RoleCode } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { createAuditLog } from "../lib/audit.js";
import { hashPassword } from "../lib/security.js";
import { authenticate, requirePermission } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";

const router = Router();
router.use(authenticate);

router.get("/users", requirePermission("admin:users"), async (_req, res, next) => {
  try {
    const users = await prisma.user.findMany({
      where: {
        deletedAt: null,
        userRoles: { some: { role: { code: "PHARMACY_ADMIN" } } },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        status: true,
        branchId: true,
        lastLoginAt: true,
        createdAt: true,
        branch: { select: { id: true, name: true, code: true } },
        userRoles: { include: { role: { select: { id: true, code: true, name: true } } } },
      },
    });
    return res.json({ users });
  } catch (err) {
    next(err);
  }
});

const createUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  fullName: z.string().min(2),
  phone: z.string().optional(),
  branchId: z.string().optional().nullable(),
  roleCode: z.nativeEnum(RoleCode).default("PHARMACY_ADMIN"),
});

router.post("/users", requirePermission("admin:users"), validateBody(createUserSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof createUserSchema>;
    const role = await prisma.role.findUnique({ where: { code: "PHARMACY_ADMIN" } });
    if (!role) return res.status(404).json({ error: "Admin role not found" });

    const passwordHash = await hashPassword(data.password);
    const user = await prisma.user.create({
      data: {
        email: data.email.trim().toLowerCase(),
        passwordHash,
        fullName: data.fullName,
        phone: data.phone || null,
        branchId: data.branchId || null,
        userRoles: {
          create: {
            roleId: role.id,
            branchId: data.branchId || null,
          },
        },
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        status: true,
        branchId: true,
        userRoles: { include: { role: true } },
      },
    });

    await createAuditLog({
      userId: req.user!.id,
      action: "CREATE_USER",
      entityType: "User",
      entityId: user.id,
      newValues: { email: user.email, role: "PHARMACY_ADMIN" },
    });

    return res.status(201).json({ user });
  } catch (err) {
    next(err);
  }
});

router.put("/users/:id", requirePermission("admin:users"), async (req, res, next) => {
  try {
    const data = z
      .object({
        fullName: z.string().min(2).optional(),
        phone: z.string().optional().nullable(),
        branchId: z.string().optional().nullable(),
        roleCode: z.nativeEnum(RoleCode).optional(),
        status: z.nativeEnum(AccountStatus).optional(),
      })
      .parse(req.body);

    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id: String(req.params.id) },
        data: {
          fullName: data.fullName,
          phone: data.phone,
          branchId: data.branchId,
          status: data.status,
        },
      });

      if (data.roleCode) {
        const role = await tx.role.findUnique({ where: { code: data.roleCode } });
        if (role) {
          await tx.userRole.deleteMany({ where: { userId: u.id } });
          await tx.userRole.create({
            data: { userId: u.id, roleId: role.id, branchId: u.branchId },
          });
        }
      }
      return u;
    });

    return res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

router.patch("/users/:id/status", requirePermission("admin:users"), async (req, res, next) => {
  try {
    const { status } = z.object({ status: z.nativeEnum(AccountStatus) }).parse(req.body);
    const updated = await prisma.user.update({
      where: { id: String(req.params.id) },
      data: { status },
      select: { id: true, email: true, status: true },
    });
    return res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

router.get("/roles", requirePermission("admin:roles"), async (_req, res, next) => {
  try {
    const [roles, permissions] = await Promise.all([
      prisma.role.findMany({
        where: { code: "PHARMACY_ADMIN" },
        include: { rolePermissions: { include: { permission: true } } },
        orderBy: { name: "asc" },
      }),
      prisma.permission.findMany({ orderBy: [{ module: "asc" }, { code: "asc" }] }),
    ]);
    return res.json({ roles, permissions });
  } catch (err) {
    next(err);
  }
});

router.put("/roles/:id/permissions", requirePermission("admin:roles"), async (req, res, next) => {
  try {
    const { permissionIds } = z.object({ permissionIds: z.array(z.string()) }).parse(req.body);

    await prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: String(req.params.id) } });
      if (permissionIds.length > 0) {
        await tx.rolePermission.createMany({
          data: permissionIds.map((permissionId) => ({ roleId: String(req.params.id), permissionId })),
        });
      }
    });

    await createAuditLog({
      userId: req.user!.id,
      action: "UPDATE_ROLE_PERMISSIONS",
      entityType: "Role",
      entityId: String(req.params.id),
      newValues: { permissionCount: permissionIds.length },
    });

    return res.json({ message: "Role permissions updated" });
  } catch (err) {
    next(err);
  }
});

router.get("/settings", requirePermission("admin:settings"), async (_req, res, next) => {
  try {
    const settings = await prisma.systemSetting.findMany({ orderBy: { key: "asc" } });
    return res.json({ settings });
  } catch (err) {
    next(err);
  }
});

router.put("/settings", requirePermission("admin:settings"), async (req, res, next) => {
  try {
    const { items } = z
      .object({
        items: z.array(z.object({ key: z.string(), value: z.string(), category: z.string().optional() })),
      })
      .parse(req.body);

    for (const item of items) {
      await prisma.systemSetting.upsert({
        where: { key: item.key },
        update: { value: item.value, updatedById: req.user!.id },
        create: {
          key: item.key,
          value: item.value,
          category: item.category || "GENERAL",
          updatedById: req.user!.id,
        },
      });
    }
    return res.json({ message: "Settings saved" });
  } catch (err) {
    next(err);
  }
});

router.get("/audit-logs", requirePermission("admin:audit"), async (req, res, next) => {
  try {
    const logs = await prisma.auditLog.findMany({
      where: req.activeBranchId ? { branchId: req.activeBranchId } : {},
      orderBy: { createdAt: "desc" },
      take: 150,
      include: {
        user: { select: { fullName: true, email: true } },
        branch: { select: { name: true, code: true } },
      },
    });
    return res.json({ logs });
  } catch (err) {
    next(err);
  }
});

router.get("/backup", requirePermission("admin:backup"), async (req, res, next) => {
  try {
    const [branches, medicines, batches, suppliers, customers, sales, purchaseOrders, expenses] =
      await Promise.all([
        prisma.branch.findMany(),
        prisma.medicine.findMany(),
        prisma.medicineBatch.findMany(),
        prisma.supplier.findMany(),
        prisma.customer.findMany(),
        prisma.sale.findMany({ include: { items: true } }),
        prisma.purchaseOrder.findMany({ include: { items: true } }),
        prisma.expense.findMany(),
      ]);

    await createAuditLog({
      userId: req.user!.id,
      action: "EXPORT_DATABASE_BACKUP",
      entityType: "System",
      entityId: "backup",
    });

    const snapshot = {
      exportedAt: new Date().toISOString(),
      system: "MEDICORE ERP",
      counts: {
        branches: branches.length,
        medicines: medicines.length,
        batches: batches.length,
        suppliers: suppliers.length,
        customers: customers.length,
        sales: sales.length,
        purchaseOrders: purchaseOrders.length,
        expenses: expenses.length,
      },
      data: { branches, medicines, batches, suppliers, customers, sales, purchaseOrders, expenses },
    };

    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename="medicore-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    return res.send(JSON.stringify(snapshot, null, 2));
  } catch (err) {
    next(err);
  }
});

export default router;
