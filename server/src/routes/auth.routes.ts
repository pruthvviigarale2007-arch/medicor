import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import {
  generateResetToken,
  generateTokenId,
  hashPassword,
  hashToken,
  signJwt,
  verifyPassword,
} from "../lib/security.js";
import { createAuditLog } from "../lib/audit.js";
import { authenticate } from "../middleware/auth.js";
import { authLimiter } from "../middleware/rateLimit.js";
import { validateBody } from "../middleware/validate.js";

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

router.post("/login", authLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const normalizedEmail = email.trim().toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        branch: true,
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });

    if (!user || user.deletedAt) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    if (user.status !== "ACTIVE") {
      return res.status(403).json({
        error: `Account is ${user.status.toLowerCase()}. Contact your administrator.`,
      });
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const roles = user.userRoles.map((ur) => ur.role.code);
    if (!roles.includes("PHARMACY_ADMIN")) {
      return res.status(403).json({ error: "Only Admin accounts can sign in to this portal" });
    }

    const tokenId = generateTokenId();
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000);

    const session = await prisma.userSession.create({
      data: {
        userId: user.id,
        tokenId,
        userAgent: req.headers["user-agent"] || "Unknown",
        ipAddress: req.ip || "Unknown",
        expiresAt,
      },
    });

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const token = signJwt({
      sub: user.id,
      sessionId: session.id,
      tokenId,
      email: user.email,
    });

    const permissions = Array.from(
      new Set(
        user.userRoles.flatMap((ur) =>
          ur.role.rolePermissions.map((rp) => rp.permission.code)
        )
      )
    );

    await createAuditLog({
      userId: user.id,
      branchId: user.branchId,
      action: "LOGIN",
      entityType: "UserSession",
      entityId: session.id,
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    res.cookie("medicore_token", token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 12 * 60 * 60 * 1000,
    });

    return res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        status: user.status,
        branchId: user.branchId,
        branch: user.branch,
        roles,
        permissions,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post("/logout", authenticate, async (req, res, next) => {
  try {
    await prisma.userSession.update({
      where: { id: req.user!.sessionId },
      data: { revokedAt: new Date() },
    });

    await createAuditLog({
      userId: req.user!.id,
      branchId: req.user!.branchId,
      action: "LOGOUT",
      entityType: "UserSession",
      entityId: req.user!.sessionId,
      ipAddress: req.ip,
    });

    res.clearCookie("medicore_token");
    return res.json({ message: "Logged out successfully" });
  } catch (err) {
    next(err);
  }
});

const forgotSchema = z.object({ email: z.string().email() });

router.post("/forgot-password", authLimiter, validateBody(forgotSchema), async (req, res, next) => {
  try {
    const email = (req.body.email as string).trim().toLowerCase();
    const user = await prisma.user.findUnique({ where: { email } });

    if (user && !user.deletedAt && user.status === "ACTIVE") {
      const { raw, hash } = generateResetToken();
      await prisma.user.update({
        where: { id: user.id },
        data: {
          resetTokenHash: hash,
          resetTokenExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
        },
      });
      await createAuditLog({
        userId: user.id,
        branchId: user.branchId,
        action: "PASSWORD_RESET_REQUESTED",
        entityType: "User",
        entityId: user.id,
      });

      // In production, send via email/SMS gateway. In local/dev, return preview token cleanly.
      return res.json({
        message: "If an account exists for that email, reset instructions have been issued.",
        devResetToken: process.env.NODE_ENV !== "production" ? raw : undefined,
      });
    }

    return res.json({
      message: "If an account exists for that email, reset instructions have been issued.",
    });
  } catch (err) {
    next(err);
  }
});

const resetSchema = z.object({
  token: z.string().min(10),
  newPassword: z.string().min(8),
});

router.post("/reset-password", authLimiter, validateBody(resetSchema), async (req, res, next) => {
  try {
    const { token, newPassword } = req.body as z.infer<typeof resetSchema>;
    const tokenHash = hashToken(token);

    const user = await prisma.user.findFirst({
      where: {
        resetTokenHash: tokenHash,
        resetTokenExpiresAt: { gt: new Date() },
        deletedAt: null,
      },
    });

    if (!user) {
      return res.status(400).json({ error: "Invalid or expired reset token" });
    }

    const passwordHash = await hashPassword(newPassword);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          resetTokenHash: null,
          resetTokenExpiresAt: null,
        },
      }),
      prisma.userSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await createAuditLog({
      userId: user.id,
      branchId: user.branchId,
      action: "PASSWORD_RESET_COMPLETED",
      entityType: "User",
      entityId: user.id,
    });

    return res.json({ message: "Password has been reset successfully. Please sign in." });
  } catch (err) {
    next(err);
  }
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(6),
  newPassword: z.string().min(8),
});

router.post("/change-password", authenticate, validateBody(changePasswordSchema), async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body as z.infer<typeof changePasswordSchema>;
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) return res.status(404).json({ error: "User not found" });

    const valid = await verifyPassword(currentPassword, user.passwordHash);
    if (!valid) {
      return res.status(400).json({ error: "Current password is incorrect" });
    }

    const passwordHash = await hashPassword(newPassword);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    await createAuditLog({
      userId: user.id,
      branchId: user.branchId,
      action: "PASSWORD_CHANGED",
      entityType: "User",
      entityId: user.id,
    });

    return res.json({ message: "Password updated successfully" });
  } catch (err) {
    next(err);
  }
});

router.get("/me", authenticate, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        avatarUrl: true,
        status: true,
        branchId: true,
        lastLoginAt: true,
        createdAt: true,
        branch: true,
      },
    });

    return res.json({
      user: {
        ...user,
        roles: req.user!.roles,
        permissions: Array.from(req.user!.permissions),
      },
      activeBranchId: req.activeBranchId ?? null,
    });
  } catch (err) {
    next(err);
  }
});

const profileSchema = z.object({
  fullName: z.string().min(2).max(120),
  phone: z.string().min(7).max(20).optional().nullable(),
});

router.put("/profile", authenticate, validateBody(profileSchema), async (req, res, next) => {
  try {
    const { fullName, phone } = req.body as z.infer<typeof profileSchema>;
    const updated = await prisma.user.update({
      where: { id: req.user!.id },
      data: { fullName, phone: phone ?? null },
      select: { id: true, email: true, fullName: true, phone: true, branchId: true },
    });
    return res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

router.get("/sessions", authenticate, async (req, res, next) => {
  try {
    const sessions = await prisma.userSession.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return res.json({
      sessions: sessions.map((s) => ({
        ...s,
        isCurrent: s.id === req.user!.sessionId,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.delete("/sessions/:id", authenticate, async (req, res, next) => {
  try {
    const session = await prisma.userSession.findFirst({
      where: { id: String(req.params.id), userId: req.user!.id },
    });
    if (!session) return res.status(404).json({ error: "Session not found" });

    await prisma.userSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    return res.json({ message: "Session revoked" });
  } catch (err) {
    next(err);
  }
});

export default router;
