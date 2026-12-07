import React, { useEffect, useState } from "react";
import { ShieldAlert, Undo2 } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api";
import { formatDate, formatINR } from "../lib/format";
import { Badge, Button, Card, StatCard } from "../components/ui/Primitives";

interface ExpiryBatch {
  id: string;
  batchNumber: string;
  expiryDate: string;
  availableQty: number;
  stockValue: number;
  daysToExpiry: number;
  status: string;
  medicine: { name: string; medicineCode: string };
  branch: { code: string };
  supplier?: { companyName: string } | null;
}

interface ExpirySummary {
  counts: { expired: number; within30: number; within60: number; within90: number; quarantined: number };
  lossSummary: { expiredLossValue: number; atRiskValue90: number };
  expired: ExpiryBatch[];
  within30: ExpiryBatch[];
  within60: ExpiryBatch[];
  within90: ExpiryBatch[];
  quarantined: ExpiryBatch[];
}

export const ExpiryPage: React.FC = () => {
  const { can, activeBranchId } = useAuth();
  const [data, setData] = useState<ExpirySummary | null>(null);
  const [bucket, setBucket] = useState<"expired" | "within30" | "within60" | "within90" | "quarantined">("expired");
  const [notice, setNotice] = useState("");

  const load = async () => {
    const res = await apiRequest<ExpirySummary>("/expiry/summary");
    setData(res);
  };

  useEffect(() => {
    load();
  }, [activeBranchId]);

  const quarantine = async (batchId: string) => {
    await apiRequest(`/expiry/${batchId}/quarantine`, {
      method: "POST",
      body: JSON.stringify({ reason: "Isolated via Expiry Control Center" }),
    });
    setNotice("Batch moved to quarantine and blocked from POS");
    load();
  };

  const returnToSupplier = async (batchId: string) => {
    await apiRequest(`/expiry/${batchId}/return-supplier`, {
      method: "POST",
      body: JSON.stringify({ reason: "Expiry / near-expiry vendor credit return" }),
    });
    setNotice("Supplier expiry credit return recorded");
    load();
  };

  if (!data) return <div className="text-xs text-slate-500">Loading expiry tracker...</div>;

  const list = data[bucket];

  return (
    <div className="space-y-5">
      {notice && <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5 text-xs text-teal-800">{notice}</div>}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard label="Expired Batches" value={data.counts.expired} meta="Blocked from POS" tone="danger" />
        <StatCard label="Expiring ≤ 30 Days" value={data.counts.within30} tone="warning" />
        <StatCard label="Expiring ≤ 60 Days" value={data.counts.within60} tone="warning" />
        <StatCard label="Expiring ≤ 90 Days" value={data.counts.within90} />
        <StatCard label="Expired / Quarantine Loss" value={formatINR(data.lossSummary.expiredLossValue)} meta={`90d at risk: ${formatINR(data.lossSummary.atRiskValue90)}`} tone="danger" />
      </div>

      <div className="flex flex-wrap bg-white border border-slate-200 rounded-lg p-1 text-xs w-fit">
        {(
          [
            ["expired", `Expired (${data.counts.expired})`],
            ["within30", `≤ 30 Days (${data.counts.within30})`],
            ["within60", `≤ 60 Days (${data.counts.within60})`],
            ["within90", `≤ 90 Days (${data.counts.within90})`],
            ["quarantined", `Quarantined (${data.counts.quarantined})`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setBucket(k)}
            className={`px-3.5 py-1.5 rounded-md font-medium transition-colors ${
              bucket === k ? "bg-navy-900 text-white" : "text-slate-600 hover:text-navy-900"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Batch #</th>
                <th className="px-4 py-3 font-medium">Medicine</th>
                <th className="px-4 py-3 font-medium">Branch</th>
                <th className="px-4 py-3 font-medium">Expiry Date</th>
                <th className="px-4 py-3 font-medium text-right">Qty</th>
                <th className="px-4 py-3 font-medium text-right">Cost Value</th>
                <th className="px-4 py-3 font-medium">Supplier</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-6 text-center text-slate-500">No batches in this expiry window</td></tr>
              ) : (
                list.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-3 font-mono font-medium">{b.batchNumber}</td>
                    <td className="px-4 py-3 font-medium text-navy-900">{b.medicine.name}</td>
                    <td className="px-4 py-3 font-mono">{b.branch.code}</td>
                    <td className="px-4 py-3">
                      <Badge variant={b.daysToExpiry <= 0 ? "danger" : "warning"}>
                        {formatDate(b.expiryDate)} ({b.daysToExpiry}d)
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right font-mono">{b.availableQty}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold">{formatINR(b.stockValue)}</td>
                    <td className="px-4 py-3">{b.supplier?.companyName || "—"}</td>
                    <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                      {can("expiry:manage") && b.status !== "QUARANTINED" && (
                        <Button size="sm" variant="outline" onClick={() => quarantine(b.id)}>
                          <ShieldAlert className="w-3.5 h-3.5" />
                          Quarantine
                        </Button>
                      )}
                      {can("expiry:manage") && b.supplier && (
                        <Button size="sm" variant="ghost" onClick={() => returnToSupplier(b.id)}>
                          <Undo2 className="w-3.5 h-3.5" />
                          Return to Supplier
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};
