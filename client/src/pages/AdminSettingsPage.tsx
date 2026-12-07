import React, { useEffect, useState } from "react";
import { Download, Plus } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, downloadFile } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { Badge, Button, Card, CardHeader, Input, Modal, Select } from "../components/ui/Primitives";

interface UserRow {
  id: string;
  email: string;
  fullName: string;
  status: string;
  lastLoginAt?: string | null;
  branch?: { id: string; name: string; code: string } | null;
}

export const AdminSettingsPage: React.FC = () => {
  const { branches } = useAuth();
  const [tab, setTab] = useState<"users" | "settings" | "audit">("users");
  const [users, setUsers] = useState<UserRow[]>([]);
  const [settings, setSettings] = useState<Array<{ key: string; value: string; category: string }>>([]);
  const [logs, setLogs] = useState<Array<{ id: string; action: string; entityType: string; createdAt: string; user?: { fullName: string } | null }>>([]);

  const [addOpen, setAddOpen] = useState(false);
  const [userForm, setUserForm] = useState({
    fullName: "",
    email: "",
    password: "Medicore@2026",
    branchId: branches[0]?.id || "",
  });
  const [notice, setNotice] = useState("");

  const load = async () => {
    const [uRes, sRes, aRes] = await Promise.all([
      apiRequest<{ users: UserRow[] }>("/admin/users"),
      apiRequest<{ settings: typeof settings }>("/admin/settings"),
      apiRequest<{ logs: typeof logs }>("/admin/audit-logs"),
    ]);
    setUsers(uRes.users);
    setSettings(sRes.settings);
    setLogs(aRes.logs);
  };

  useEffect(() => {
    load();
  }, []);

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest("/admin/users", {
      method: "POST",
      body: JSON.stringify({ ...userForm, roleCode: "PHARMACY_ADMIN", branchId: userForm.branchId || null }),
    });
    setNotice("Admin account created");
    setAddOpen(false);
    load();
  };

  const toggleUserStatus = async (u: UserRow) => {
    const next = u.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    await apiRequest(`/admin/users/${u.id}/status`, { method: "PATCH", body: JSON.stringify({ status: next }) });
    load();
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest("/admin/settings", { method: "PUT", body: JSON.stringify({ items: settings }) });
    setNotice("System settings updated");
  };

  return (
    <div className="space-y-5">
      {notice && <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5 text-xs text-teal-800">{notice}</div>}

      <div className="flex flex-wrap justify-between items-center gap-3">
        <div className="flex bg-white border border-slate-200 rounded-lg p-1 text-xs">
          {(["users", "settings", "audit"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3.5 py-1.5 rounded-md font-medium transition-colors ${
                tab === t ? "bg-navy-900 text-white" : "text-slate-600 hover:text-navy-900"
              }`}
            >
              {t === "users" ? "Admin Users" : t === "settings" ? "System Settings" : "Audit Logs"}
            </button>
          ))}
        </div>

        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => downloadFile("/admin/backup", "medicore-backup.json")}>
            <Download className="w-3.5 h-3.5" />
            Export backup
          </Button>
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            Add admin
          </Button>
        </div>
      </div>

      {tab === "users" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Administrator</th>
                  <th className="px-4 py-3 font-medium">Access</th>
                  <th className="px-4 py-3 font-medium">Branch</th>
                  <th className="px-4 py-3 font-medium">Last Login</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-navy-900">{u.fullName}</div>
                      <div className="text-[11px] text-slate-500">{u.email}</div>
                    </td>
                    <td className="px-4 py-3"><Badge variant="navy">Admin</Badge></td>
                    <td className="px-4 py-3 font-mono">{u.branch?.code || "ALL"}</td>
                    <td className="px-4 py-3 text-slate-500">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "Never"}</td>
                    <td className="px-4 py-3"><Badge variant={u.status === "ACTIVE" ? "success" : "neutral"}>{u.status}</Badge></td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="ghost" onClick={() => toggleUserStatus(u)}>
                        {u.status === "ACTIVE" ? "Deactivate" : "Activate"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "settings" && (
        <Card>
          <CardHeader title="System Configuration" />
          <form onSubmit={saveSettings} className="p-5 space-y-4">
            {settings.map((s, idx) => (
              <Input
                key={s.key}
                label={`${s.key} (${s.category})`}
                value={s.value}
                onChange={(e) => {
                  const next = [...settings];
                  next[idx] = { ...s, value: e.target.value };
                  setSettings(next);
                }}
              />
            ))}
            <Button type="submit">Save settings</Button>
          </form>
        </Card>
      )}

      {tab === "audit" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium">Entity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2.5 text-slate-500">{formatDateTime(l.createdAt)}</td>
                    <td className="px-4 py-2.5">{l.user?.fullName || "System"}</td>
                    <td className="px-4 py-2.5 font-mono">{l.action}</td>
                    <td className="px-4 py-2.5">{l.entityType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Create Admin User">
        <form onSubmit={createUser} className="space-y-4">
          <Input label="Full Name" required value={userForm.fullName} onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })} />
          <Input label="Email" type="email" required value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} />
          <Input label="Initial Password" type="password" required value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} />
          <Select label="Default Branch" value={userForm.branchId} onChange={(e) => setUserForm({ ...userForm, branchId: e.target.value })}>
            <option value="">All Branches</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button type="submit">Create Admin</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
