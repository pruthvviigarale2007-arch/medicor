import React, { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, ApiError } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { Badge, Button, Card, CardHeader, Input } from "../components/ui/Primitives";

interface SessionItem {
  id: string;
  userAgent: string;
  ipAddress: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  isCurrent: boolean;
}

export const ProfilePage: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const [fullName, setFullName] = useState(user?.fullName || "");
  const [phone, setPhone] = useState(user?.phone || "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const loadSessions = async () => {
    const res = await apiRequest<{ sessions: SessionItem[] }>("/auth/sessions");
    setSessions(res.sessions);
  };

  useEffect(() => {
    loadSessions();
  }, []);

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      await apiRequest("/auth/profile", {
        method: "PUT",
        body: JSON.stringify({ fullName, phone: phone || null }),
      });
      await refreshUser();
      setNotice("Profile details updated");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update profile");
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      await apiRequest("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setNotice("Password changed successfully");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to change password");
    }
  };

  const revokeSession = async (id: string) => {
    await apiRequest(`/auth/sessions/${id}`, { method: "DELETE" });
    loadSessions();
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-3 text-xs text-teal-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader title="Account Profile" subtitle="Manage your contact information and assigned roles" />
          <form onSubmit={handleProfileSave} className="p-5 space-y-4">
            <Input label="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            <Input label="Email" value={user?.email || ""} disabled className="bg-slate-50" />
            <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <div className="flex flex-wrap gap-1.5 pt-1">
              {user?.roles.map((r) => (
                <Badge key={r} variant="navy">
                  <ShieldCheck className="w-3 h-3 mr-1" />
                  {r.replace(/_/g, " ")}
                </Badge>
              ))}
            </div>
            <Button type="submit">Save Profile</Button>
          </form>
        </Card>

        <Card>
          <CardHeader title="Change Password" subtitle="Update your account password securely" />
          <form onSubmit={handlePasswordChange} className="p-5 space-y-4">
            <Input
              label="Current Password"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
            />
            <Input
              label="New Password (minimum 8 characters)"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
            />
            <Button type="submit" variant="secondary">
              Update Password
            </Button>
          </form>
        </Card>
      </div>

      <Card>
        <CardHeader title="Active & Recent Sessions" subtitle="Revoke unrecognized browser or device sessions" />
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Device / Agent</th>
                <th className="px-4 py-3 font-medium">IP Address</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-3 max-w-xs truncate">{s.userAgent}</td>
                  <td className="px-4 py-3 font-mono">{s.ipAddress}</td>
                  <td className="px-4 py-3">{formatDateTime(s.createdAt)}</td>
                  <td className="px-4 py-3">
                    {s.revokedAt ? (
                      <Badge variant="neutral">Revoked</Badge>
                    ) : s.isCurrent ? (
                      <Badge variant="teal">Current Session</Badge>
                    ) : (
                      <Badge variant="success">Active</Badge>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {!s.revokedAt && !s.isCurrent && (
                      <Button size="sm" variant="outline" onClick={() => revokeSession(s.id)}>
                        Revoke
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};
