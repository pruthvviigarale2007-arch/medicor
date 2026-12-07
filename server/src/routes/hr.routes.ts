import { Router } from "express";
import { AttendanceStatus, LeaveStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authenticate, requirePermission, resolveTargetBranchId } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";

const router = Router();
router.use(authenticate);

router.get("/employees", requirePermission("hr:view"), async (req, res, next) => {
  try {
    const canSeeSalary =
      req.user!.roles.includes("SUPER_ADMIN") ||
      req.user!.permissions.has("hr:salary_view");

    const employees = await prisma.employee.findMany({
      where: req.activeBranchId ? { branchId: req.activeBranchId } : {},
      orderBy: { fullName: "asc" },
      include: {
        branch: { select: { id: true, name: true, code: true } },
        user: { select: { id: true, email: true, status: true } },
      },
    });

    const sanitized = employees.map((e) => ({
      ...e,
      baseSalary: canSeeSalary ? Number(e.baseSalary) : null,
    }));

    return res.json({ employees: sanitized, canSeeSalary });
  } catch (err) {
    next(err);
  }
});

const employeeSchema = z.object({
  branchId: z.string().optional(),
  fullName: z.string().min(2),
  email: z.string().email(),
  phone: z.string().min(7),
  designation: z.string().min(2),
  department: z.string().min(2),
  dateOfJoining: z.string().min(4),
  baseSalary: z.coerce.number().min(0),
  shiftStart: z.string().default("09:00"),
  shiftEnd: z.string().default("18:00"),
});

router.post("/employees", requirePermission("hr:manage"), validateBody(employeeSchema), async (req, res, next) => {
  try {
    const data = req.body as z.infer<typeof employeeSchema>;
    const branchId = resolveTargetBranchId(req, data.branchId);
    if (!branchId) return res.status(400).json({ error: "Branch is required" });

    const employee = await prisma.employee.create({
      data: {
        employeeCode: `EMP-${Math.floor(1000 + Math.random() * 9000)}`,
        branchId,
        fullName: data.fullName,
        email: data.email,
        phone: data.phone,
        designation: data.designation,
        department: data.department,
        dateOfJoining: new Date(data.dateOfJoining),
        baseSalary: data.baseSalary,
        shiftStart: data.shiftStart,
        shiftEnd: data.shiftEnd,
      },
      include: { branch: { select: { id: true, name: true, code: true } } },
    });
    return res.status(201).json({ employee });
  } catch (err) {
    next(err);
  }
});

router.put("/employees/:id", requirePermission("hr:manage"), validateBody(employeeSchema.partial()), async (req, res, next) => {
  try {
    const data = req.body as Partial<z.infer<typeof employeeSchema>>;
    const updated = await prisma.employee.update({
      where: { id: String(req.params.id) },
      data: {
        ...data,
        dateOfJoining: data.dateOfJoining ? new Date(data.dateOfJoining) : undefined,
      },
    });
    return res.json({ employee: updated });
  } catch (err) {
    next(err);
  }
});

router.get("/attendance", requirePermission("hr:view"), async (req, res, next) => {
  try {
    const dateStr = (req.query.date as string | undefined) || new Date().toISOString().slice(0, 10);
    const targetDate = new Date(dateStr);

    const records = await prisma.attendance.findMany({
      where: {
        ...(req.activeBranchId ? { branchId: req.activeBranchId } : {}),
        date: targetDate,
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true, designation: true } },
        branch: { select: { name: true, code: true } },
      },
    });
    return res.json({ attendance: records, date: dateStr });
  } catch (err) {
    next(err);
  }
});

router.post("/attendance", requirePermission("hr:manage"), async (req, res, next) => {
  try {
    const { employeeId, date, status, notes } = z
      .object({
        employeeId: z.string().min(1),
        date: z.string().min(4),
        status: z.nativeEnum(AttendanceStatus),
        notes: z.string().optional(),
      })
      .parse(req.body);

    const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
    if (!emp) return res.status(404).json({ error: "Employee not found" });

    const d = new Date(date);
    const rec = await prisma.attendance.upsert({
      where: { employeeId_date: { employeeId, date: d } },
      update: { status, notes: notes || null, checkIn: status === "PRESENT" ? new Date() : null },
      create: {
        employeeId,
        branchId: emp.branchId,
        date: d,
        status,
        notes: notes || null,
        checkIn: status === "PRESENT" ? new Date() : null,
      },
    });
    return res.json({ attendance: rec });
  } catch (err) {
    next(err);
  }
});

router.get("/leaves", requirePermission("hr:view"), async (req, res, next) => {
  try {
    const leaves = await prisma.leaveRequest.findMany({
      where: req.activeBranchId ? { employee: { branchId: req.activeBranchId } } : {},
      orderBy: { createdAt: "desc" },
      include: {
        employee: { select: { fullName: true, employeeCode: true, branch: { select: { name: true } } } },
        reviewedBy: { select: { fullName: true } },
      },
    });
    return res.json({ leaves });
  } catch (err) {
    next(err);
  }
});

router.post("/leaves", requirePermission("hr:view"), async (req, res, next) => {
  try {
    const data = z
      .object({
        employeeId: z.string().min(1),
        leaveType: z.string().min(2),
        startDate: z.string().min(4),
        endDate: z.string().min(4),
        reason: z.string().min(3),
      })
      .parse(req.body);

    const leave = await prisma.leaveRequest.create({
      data: {
        employeeId: data.employeeId,
        leaveType: data.leaveType,
        startDate: new Date(data.startDate),
        endDate: new Date(data.endDate),
        reason: data.reason,
      },
    });
    return res.status(201).json({ leave });
  } catch (err) {
    next(err);
  }
});

router.patch("/leaves/:id", requirePermission("hr:manage"), async (req, res, next) => {
  try {
    const { status } = z.object({ status: z.nativeEnum(LeaveStatus) }).parse(req.body);
    const updated = await prisma.leaveRequest.update({
      where: { id: String(req.params.id) },
      data: { status, reviewedById: req.user!.id },
    });
    return res.json({ leave: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
