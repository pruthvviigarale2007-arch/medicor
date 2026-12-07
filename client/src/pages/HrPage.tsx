import React, { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api";
import { formatDate, formatINR } from "../lib/format";
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui/Primitives";

interface EmployeeRow {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string;
  designation: string;
  department: string;
  baseSalary: number | null;
  shiftStart: string;
  shiftEnd: string;
  status: string;
  branch: { id: string; name: string; code: string };
}

export const HrPage: React.FC = () => {
  const { can, branches, activeBranchId } = useAuth();
  const [tab, setTab] = useState<"employees" | "attendance" | "leaves">("employees");
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [canSeeSalary, setCanSeeSalary] = useState(false);
  const [attendance, setAttendance] = useState<Array<{ id: string; status: string; employee: { fullName: string; employeeCode: string } }>>([]);
  const [leaves, setLeaves] = useState<Array<{ id: string; leaveType: string; startDate: string; endDate: string; reason: string; status: string; employee: { fullName: string } }>>([]);
  const [attDate, setAttDate] = useState(new Date().toISOString().slice(0, 10));

  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({
    branchId: activeBranchId || branches[0]?.id || "",
    fullName: "",
    email: "",
    phone: "",
    designation: "Pharmacist",
    department: "Dispensary",
    dateOfJoining: new Date().toISOString().slice(0, 10),
    baseSalary: "40000",
    shiftStart: "09:00",
    shiftEnd: "18:00",
  });

  const load = useCallback(async () => {
    const [eRes, aRes, lRes] = await Promise.all([
      apiRequest<{ employees: EmployeeRow[]; canSeeSalary: boolean }>("/hr/employees"),
      apiRequest<{ attendance: typeof attendance }>(`/hr/attendance?date=${attDate}`),
      apiRequest<{ leaves: typeof leaves }>("/hr/leaves"),
    ]);
    setEmployees(eRes.employees);
    setCanSeeSalary(eRes.canSeeSalary);
    setAttendance(aRes.attendance);
    setLeaves(lRes.leaves);
  }, [attDate]);

  useEffect(() => {
    load();
  }, [load, activeBranchId]);

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest("/hr/employees", {
      method: "POST",
      body: JSON.stringify({ ...form, branchId: form.branchId || activeBranchId || branches[0]?.id }),
    });
    setAddOpen(false);
    load();
  };

  const markAttendance = async (employeeId: string, status: string) => {
    await apiRequest("/hr/attendance", {
      method: "POST",
      body: JSON.stringify({ employeeId, date: attDate, status }),
    });
    load();
  };

  const updateLeave = async (id: string, status: "APPROVED" | "REJECTED") => {
    await apiRequest(`/hr/leaves/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
    load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div className="flex bg-white border border-slate-200 rounded-lg p-1 text-xs">
          {(["employees", "attendance", "leaves"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3.5 py-1.5 rounded-md font-medium transition-colors ${
                tab === t ? "bg-navy-900 text-white" : "text-slate-600 hover:text-navy-900"
              }`}
            >
              {t === "employees" ? "Employees & Shifts" : t === "attendance" ? "Attendance" : "Leave Management"}
            </button>
          ))}
        </div>

        {can("hr:manage") && (
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            Add Employee
          </Button>
        )}
      </div>

      {tab === "employees" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">ID</th>
                  <th className="px-4 py-3 font-medium">Employee</th>
                  <th className="px-4 py-3 font-medium">Branch</th>
                  <th className="px-4 py-3 font-medium">Role / Dept</th>
                  <th className="px-4 py-3 font-medium">Shift</th>
                  {canSeeSalary && <th className="px-4 py-3 font-medium text-right">Monthly Salary</th>}
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employees.map((e) => (
                  <tr key={e.id}>
                    <td className="px-4 py-3 font-mono">{e.employeeCode}</td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-navy-900">{e.fullName}</div>
                      <div className="text-[11px] text-slate-500">{e.email} • {e.phone}</div>
                    </td>
                    <td className="px-4 py-3 font-mono">{e.branch.code}</td>
                    <td className="px-4 py-3">{e.designation} ({e.department})</td>
                    <td className="px-4 py-3 font-mono">{e.shiftStart} – {e.shiftEnd}</td>
                    {canSeeSalary && (
                      <td className="px-4 py-3 text-right font-mono font-semibold">{formatINR(e.baseSalary)}</td>
                    )}
                    <td className="px-4 py-3"><Badge variant="success">{e.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "attendance" && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center gap-3">
            <Input label="Attendance Date" type="date" value={attDate} onChange={(e) => setAttDate(e.target.value)} />
          </div>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {employees.map((e) => {
              const rec = attendance.find((a) => a.employee.employeeCode === e.employeeCode);
              return (
                <div key={e.id} className="px-4 py-3 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-medium text-navy-900">{e.fullName} ({e.employeeCode})</div>
                    <div className="text-slate-500">{e.designation}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={rec?.status === "PRESENT" ? "success" : rec ? "warning" : "neutral"}>
                      {rec?.status || "Unmarked"}
                    </Badge>
                    {can("hr:manage") && (
                      <div className="space-x-1">
                        <Button size="sm" variant="outline" onClick={() => markAttendance(e.id, "PRESENT")}>Present</Button>
                        <Button size="sm" variant="ghost" onClick={() => markAttendance(e.id, "ABSENT")}>Absent</Button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {tab === "leaves" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Employee</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Dates</th>
                  <th className="px-4 py-3 font-medium">Reason</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leaves.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">No leave requests</td></tr>
                ) : (
                  leaves.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-3 font-medium">{l.employee.fullName}</td>
                      <td className="px-4 py-3">{l.leaveType}</td>
                      <td className="px-4 py-3">{formatDate(l.startDate)} – {formatDate(l.endDate)}</td>
                      <td className="px-4 py-3">{l.reason}</td>
                      <td className="px-4 py-3"><Badge variant={l.status === "APPROVED" ? "success" : "warning"}>{l.status}</Badge></td>
                      <td className="px-4 py-3 text-right space-x-1">
                        {can("hr:manage") && l.status === "PENDING" && (
                          <>
                            <Button size="sm" onClick={() => updateLeave(l.id, "APPROVED")}>Approve</Button>
                            <Button size="sm" variant="ghost" onClick={() => updateLeave(l.id, "REJECTED")}>Reject</Button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Register Employee" wide>
        <form onSubmit={handleCreateEmployee} className="grid sm:grid-cols-2 gap-4">
          <Select label="Branch" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Input label="Full Name" required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
          <Input label="Email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Input label="Phone" required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <Input label="Designation" required value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} />
          <Input label="Department" required value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} />
          <Input label="Date of Joining" type="date" required value={form.dateOfJoining} onChange={(e) => setForm({ ...form, dateOfJoining: e.target.value })} />
          <Input label="Monthly Salary (₹)" type="number" required value={form.baseSalary} onChange={(e) => setForm({ ...form, baseSalary: e.target.value })} />
          <Input label="Shift Start" value={form.shiftStart} onChange={(e) => setForm({ ...form, shiftStart: e.target.value })} />
          <Input label="Shift End" value={form.shiftEnd} onChange={(e) => setForm({ ...form, shiftEnd: e.target.value })} />
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button type="submit">Add Employee</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
