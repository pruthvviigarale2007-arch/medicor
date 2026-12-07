import { NotificationSeverity, NotificationType, Prisma, RoleCode } from "@prisma/client";
import { prisma } from "./prisma.js";

export async function createAuditLog(params: {
  userId?: string | null;
  branchId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  oldValues?: unknown;
  newValues?: unknown;
  ipAddress?: string;
  userAgent?: string;
}) {
  try {
    await prisma.auditLog.create({
      data: {
        userId: params.userId ?? null,
        branchId: params.branchId ?? null,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        oldValues: params.oldValues ? (params.oldValues as Prisma.InputJsonValue) : Prisma.JsonNull,
        newValues: params.newValues ? (params.newValues as Prisma.InputJsonValue) : Prisma.JsonNull,
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ?? null,
      },
    });
  } catch (err) {
    console.error("AuditLog write failed:", err);
  }
}

export async function emitNotification(params: {
  branchId?: string | null;
  targetRole?: RoleCode | null;
  targetUserId?: string | null;
  type: NotificationType;
  severity?: NotificationSeverity;
  title: string;
  message: string;
  entityType?: string;
  entityId?: string;
}) {
  try {
    await prisma.notification.create({
      data: {
        branchId: params.branchId ?? null,
        targetRole: params.targetRole ?? null,
        targetUserId: params.targetUserId ?? null,
        type: params.type,
        severity: params.severity ?? "INFO",
        title: params.title,
        message: params.message,
        entityType: params.entityType ?? null,
        entityId: params.entityId ?? null,
      },
    });
  } catch (err) {
    console.error("Notification write failed:", err);
  }
}
