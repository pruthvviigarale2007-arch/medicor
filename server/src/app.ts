import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import path from "path";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { authenticate } from "./middleware/auth.js";
import { apiLimiter } from "./middleware/rateLimit.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { idempotencyMiddleware } from "./middleware/idempotency.js";

import authRoutes from "./routes/auth.routes.js";
import dashboardRoutes from "./routes/dashboard.routes.js";
import medicinesRoutes from "./routes/medicines.routes.js";
import inventoryRoutes from "./routes/inventory.routes.js";
import posRoutes from "./routes/pos.routes.js";
import purchasesRoutes from "./routes/purchases.routes.js";
import suppliersRoutes from "./routes/suppliers.routes.js";
import customersRoutes from "./routes/customers.routes.js";
import expiryRoutes from "./routes/expiry.routes.js";
import financeRoutes from "./routes/finance.routes.js";
import hrRoutes from "./routes/hr.routes.js";
import branchesRoutes from "./routes/branches.routes.js";
import reportsRoutes from "./routes/reports.routes.js";
import notificationsRoutes from "./routes/notifications.routes.js";
import aiRoutes from "./routes/ai.routes.js";
import adminRoutes from "./routes/admin.routes.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  const allowedOrigins = env.corsOrigin.split(",").map((s) => s.trim()).filter(Boolean);

  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        const allowed = allowedOrigins.some((pattern) => {
          if (pattern === "*") return true;
          if (pattern.includes("*")) {
            const regex = new RegExp(
              "^" + pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$"
            );
            return regex.test(origin);
          }
          return pattern === origin;
        });
        cb(null, allowed);
      },
      credentials: true,
      allowedHeaders: ["Content-Type", "Authorization", "x-branch-id", "x-idempotency-key"],
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "2mb" }));
  app.use("/api", apiLimiter);
  app.use("/api", idempotencyMiddleware);
  app.use("/uploads", express.static(path.resolve(process.cwd(), "uploads")));

  app.get("/api/v1/health", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return res.json({ status: "ok", database: "connected", service: "MEDICORE ERP API" });
    } catch {
      return res.status(503).json({ status: "error", database: "disconnected" });
    }
  });

  // Global search across medicines, invoices, customers, suppliers
  app.get("/api/v1/search", authenticate, async (req, res, next) => {
    try {
      const q = ((req.query.q as string) || "").trim();
      if (q.length < 2) {
        return res.json({ medicines: [], sales: [], customers: [], suppliers: [] });
      }
      const [medicines, sales, customers, suppliers] = await Promise.all([
        prisma.medicine.findMany({
          where: {
            deletedAt: null,
            OR: [
              { name: { contains: q, mode: "insensitive" } },
              { genericName: { contains: q, mode: "insensitive" } },
              { medicineCode: { contains: q, mode: "insensitive" } },
            ],
          },
          take: 5,
          select: { id: true, name: true, genericName: true, medicineCode: true },
        }),
        prisma.sale.findMany({
          where: {
            ...(req.activeBranchId ? { branchId: req.activeBranchId } : {}),
            invoiceNumber: { contains: q, mode: "insensitive" },
          },
          take: 5,
          select: { id: true, invoiceNumber: true, totalAmount: true, saleDate: true },
        }),
        prisma.customer.findMany({
          where: {
            OR: [
              { fullName: { contains: q, mode: "insensitive" } },
              { phone: { contains: q, mode: "insensitive" } },
            ],
          },
          take: 5,
          select: { id: true, fullName: true, phone: true, customerCode: true },
        }),
        prisma.supplier.findMany({
          where: {
            OR: [
              { companyName: { contains: q, mode: "insensitive" } },
              { supplierCode: { contains: q, mode: "insensitive" } },
            ],
          },
          take: 5,
          select: { id: true, companyName: true, supplierCode: true },
        }),
      ]);

      return res.json({ medicines, sales, customers, suppliers });
    } catch (err) {
      next(err);
    }
  });

  app.use("/api/v1/auth", authRoutes);
  app.use("/api/v1/dashboard", dashboardRoutes);
  app.use("/api/v1/medicines", medicinesRoutes);
  app.use("/api/v1/inventory", inventoryRoutes);
  app.use("/api/v1/pos", posRoutes);
  app.use("/api/v1/purchases", purchasesRoutes);
  app.use("/api/v1/suppliers", suppliersRoutes);
  app.use("/api/v1/customers", customersRoutes);
  app.use("/api/v1/expiry", expiryRoutes);
  app.use("/api/v1/finance", financeRoutes);
  app.use("/api/v1/hr", hrRoutes);
  app.use("/api/v1/branches", branchesRoutes);
  app.use("/api/v1/reports", reportsRoutes);
  app.use("/api/v1/notifications", notificationsRoutes);
  app.use("/api/v1/ai", aiRoutes);
  app.use("/api/v1/admin", adminRoutes);

  app.use((_req, res) => {
    res.status(404).json({ error: "API route not found" });
  });

  app.use(errorHandler);
  return app;
}
