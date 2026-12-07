import React, { useEffect, useState } from "react";
import { CheckCheck } from "lucide-react";
import { apiRequest } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { Badge, Button, Card, CardHeader } from "../components/ui/Primitives";

interface NotifItem {
  id: string;
  type: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export const NotificationsPage: React.FC = () => {
  const [items, setItems] = useState<NotifItem[]>([]);

  const load = async () => {
    const res = await apiRequest<{ notifications: NotifItem[] }>("/notifications");
    setItems(res.notifications);
  };

  useEffect(() => {
    load();
  }, []);

  const markRead = async (id: string) => {
    await apiRequest(`/notifications/${id}/read`, { method: "PATCH" });
    load();
  };

  const markAllRead = async () => {
    await apiRequest("/notifications/read-all", { method: "PATCH" });
    load();
  };

  return (
    <Card>
      <CardHeader
        title="Notification Center"
        subtitle="Low stock, expiry warnings, procurement, and payment alerts"
        action={
          <Button size="sm" variant="outline" onClick={markAllRead}>
            <CheckCheck className="w-3.5 h-3.5" />
            Mark All Read
          </Button>
        }
      />
      <div className="divide-y divide-slate-100">
        {items.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">All caught up — no notifications</div>
        ) : (
          items.map((n) => (
            <div
              key={n.id}
              className={`px-5 py-4 flex items-start justify-between gap-4 ${
                n.isRead ? "bg-white" : "bg-teal-50/35"
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      n.severity === "CRITICAL" ? "danger" : n.severity === "WARNING" ? "warning" : "teal"
                    }
                  >
                    {n.type.replace(/_/g, " ")}
                  </Badge>
                  <span className="text-sm font-medium text-navy-900">{n.title}</span>
                </div>
                <p className="text-xs text-slate-600">{n.message}</p>
                <div className="text-[11px] text-slate-400">{formatDateTime(n.createdAt)}</div>
              </div>
              {!n.isRead && (
                <Button size="sm" variant="ghost" onClick={() => markRead(n.id)}>
                  Mark read
                </Button>
              )}
            </div>
          ))
        )}
      </div>
    </Card>
  );
};
