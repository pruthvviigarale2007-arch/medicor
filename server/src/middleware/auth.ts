import { NextFunction, Request, Response } from "express";
import { RoleCode } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { verifyJwt } from "../lib/security.js";

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  branchId: string | null;
  roles: RoleCode[];
  permissions: Set<string>;
  sessionId: string;
  supplierId?: string | null;
  customerId?: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      activeBranchId?: string | null;
    }
  }
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    const cookieToken = req.cookies?.medicore_token as string | undefined;
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7)
      : cookieToken;

    if (!token) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const payload = verifyJwt(token);

    const session = await prisma.userSession.findUnique({
      where: { id: payload.sessionId },
    });

    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      return res.status(401).json({ error: "Session expired or revoked" });
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
        supplierProfile: { select: { id: true } },
        customerProfile: { select: { id: true } },
      },
    });

    if (!user || user.deletedAt || user.status !== "ACTIVE") {
      return res.status(401).json({ error: "Account inactive or unavailable" });
    }

    const roles: RoleCode[] = [];
    const permissions = new Set<string>();

    for (const ur of user.userRoles) {
      roles.push(ur.role.code);
      for (const rp of ur.role.rolePermissions) {
        permissions.add(rp.permission.code);
      }
    }

    if (!roles.includes("PHARMACY_ADMIN")) {
      return res.status(403).json({ error: "Only Admin access is enabled in this portal" });
    }

    req.user = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      branchId: user.branchId,
      roles,
      permissions,
      sessionId: session.id,
      supplierId: user.supplierProfile?.id ?? null,
      customerId: user.customerProfile?.id ?? null,
    };

    const requestedBranchId =
      (req.headers["x-branch-id"] as string | undefined) ||
      (req.query.branchId as string | undefined);

    req.activeBranchId =
      requestedBranchId && requestedBranchId !== "ALL" ? requestedBranchId : null;

    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired authentication token" });
  }
}

export function requirePermission(...required: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (req.user.roles.includes("PHARMACY_ADMIN")) {
      return next();
    }
    const hasAny = required.some((perm) => req.user!.permissions.has(perm));
    if (!hasAny) {
      return res.status(403).json({
        error: "Forbidden: insufficient permissions",
        required,
      });
    }
    next();
  };
}

export function requireRole(...allowedRoles: RoleCode[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    const ok = req.user.roles.some((r) => allowedRoles.includes(r));
    if (!ok) {
      return res.status(403).json({ error: "Forbidden: role access denied" });
    }
    next();
  };
}

export function resolveTargetBranchId(req: Request, explicitBranchId?: string | null): string | null {
  if (!req.user) return null;
  return explicitBranchId || req.activeBranchId || req.user.branchId || null;
}
