import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { authenticate, requirePermission } from "../middleware/auth.js";

const router = Router();
router.use(authenticate);

router.get("/", requirePermission("notifications:view"), async (req, res, next) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: {
        OR: [
          { targetUserId: req.user!.id },
          {
            AND: [
              { targetUserId: null },
              req.activeBranchId
                ? { OR: [{ branchId: req.activeBranchId }, { branchId: null }] }
                : {},
            ],
          },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 60,
    });

    const unreadCount = notifications.filter((n) => !n.isRead).length;
    return res.json({ notifications, unreadCount });
  } catch (err) {
    next(err);
  }
});

router.patch("/:id/read", requirePermission("notifications:manage"), async (req, res, next) => {
  try {
    const updated = await prisma.notification.update({
      where: { id: String(req.params.id) },
      data: { isRead: true, readAt: new Date() },
    });
    return res.json({ notification: updated });
  } catch (err) {
    next(err);
  }
});

router.patch("/read-all", requirePermission("notifications:manage"), async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: {
        isRead: false,
        ...(req.activeBranchId ? { branchId: req.activeBranchId } : {}),
      },
      data: { isRead: true, readAt: new Date() },
    });
    return res.json({ message: "All notifications marked as read" });
  } catch (err) {
    next(err);
  }
});

export default router;
