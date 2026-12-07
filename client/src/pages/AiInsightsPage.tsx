import React, { useEffect, useState } from "react";
import { Send } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api";
import { formatDate, formatINR } from "../lib/format";
import { Badge, Button, Card, CardHeader, Input } from "../components/ui/Primitives";

interface ForecastItem {
  inventoryId: string;
  branch: string;
  medicineName: string;
  medicineCode: string;
  currentStock: number;
  soldLast30Days: number;
  dailyVelocity: number;
  predictedNext30Days: number;
  daysOfStockLeft: number;
  suggestedReorderQty: number;
  priority: "HIGH" | "MEDIUM" | "LOW";
}

interface ExpiryRiskItem {
  batchId: string;
  batchNumber: string;
  medicineName: string;
  branch: string;
  expiryDate: string;
  daysToExpiry: number;
  availableQty: number;
  projectedUnsoldUnits: number;
  projectedLossValue: number;
  riskLevel: "CRITICAL" | "MODERATE";
  recommendedAction: string;
}

export const AiInsightsPage: React.FC = () => {
  const { activeBranchId, can } = useAuth();
  const [forecasts, setForecasts] = useState<ForecastItem[]>([]);
  const [risks, setRisks] = useState<ExpiryRiskItem[]>([]);
  const [disclaimer, setDisclaimer] = useState("");
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Array<{ role: "user" | "assistant"; text: string }>>([
    {
      role: "assistant",
      text: "Ask about low stock, expiring batches, revenue, or supplier payables. Clinical diagnosis and prescribing are disabled.",
    },
  ]);

  useEffect(() => {
    Promise.all([
      apiRequest<{ forecasts: ForecastItem[]; disclaimer: string }>("/ai/forecast"),
      apiRequest<{ risks: ExpiryRiskItem[] }>("/ai/expiry-risk"),
    ]).then(([f, r]) => {
      setForecasts(f.forecasts);
      setDisclaimer(f.disclaimer);
      setRisks(r.risks);
    });
  }, [activeBranchId]);

  const askAssistant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    const q = question.trim();
    setMessages((m) => [...m, { role: "user", text: q }]);
    setQuestion("");
    const res = await apiRequest<{ answer: string }>("/ai/assistant", {
      method: "POST",
      body: JSON.stringify({ question: q }),
    });
    setMessages((m) => [...m, { role: "assistant", text: res.answer }]);
  };

  return (
    <div className="space-y-6">
      {disclaimer && (
        <div className="rounded-xl bg-white border border-slate-200 px-4 py-2.5 text-xs text-slate-600">
          {disclaimer}
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Demand forecast & reorder schedule"
            subtitle="Based on 30-day dispensing velocity and 5-day supplier lead time"
          />
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Medicine</th>
                  <th className="px-4 py-2.5 font-medium">Branch</th>
                  <th className="px-4 py-2.5 font-medium text-right">Stock</th>
                  <th className="px-4 py-2.5 font-medium text-right">30d sold</th>
                  <th className="px-4 py-2.5 font-medium text-right">30d forecast</th>
                  <th className="px-4 py-2.5 font-medium text-right">Suggested order</th>
                  <th className="px-4 py-2.5 font-medium">Priority</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {forecasts.slice(0, 12).map((f) => (
                  <tr key={f.inventoryId}>
                    <td className="px-4 py-2.5 font-medium text-navy-900">{f.medicineName}</td>
                    <td className="px-4 py-2.5">{f.branch}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{f.currentStock}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{f.soldLast30Days}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{f.predictedNext30Days}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-teal-700 tabular-nums">
                      {f.suggestedReorderQty}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant={f.priority === "HIGH" ? "danger" : f.priority === "MEDIUM" ? "warning" : "neutral"}>
                        {f.priority}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {can("ai:assistant") && (
          <Card className="flex flex-col">
            <CardHeader title="Operations query" subtitle="Live PostgreSQL metrics" />
            <div className="p-4 flex-1 space-y-3 max-h-80 overflow-y-auto text-xs">
              {messages.map((m, i) => (
                <div
                  key={i}
                  className={`rounded-lg px-3 py-2 ${
                    m.role === "user"
                      ? "bg-navy-900 text-white ml-6"
                      : "bg-slate-100 text-slate-800 mr-4"
                  }`}
                >
                  {m.text}
                </div>
              ))}
            </div>
            <form onSubmit={askAssistant} className="p-3 border-t border-slate-100 flex gap-2">
              <div className="flex-1">
                <Input
                  placeholder="Query stock, expiry, or revenue"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                />
              </div>
              <Button type="submit" size="sm">
                <Send className="w-3.5 h-3.5" />
              </Button>
            </form>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader title="Shelf-life expiry risk" subtitle="Batches projected to remain unsold before expiry" />
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-medium">Batch</th>
                <th className="px-4 py-2.5 font-medium">Medicine</th>
                <th className="px-4 py-2.5 font-medium">Expiry</th>
                <th className="px-4 py-2.5 font-medium text-right">Stock</th>
                <th className="px-4 py-2.5 font-medium text-right">Projected unsold</th>
                <th className="px-4 py-2.5 font-medium text-right">At-risk cost</th>
                <th className="px-4 py-2.5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {risks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                    No batches at expiry risk in the next 120 days
                  </td>
                </tr>
              ) : (
                risks.map((r) => (
                  <tr key={r.batchId}>
                    <td className="px-4 py-2.5 font-mono">{r.batchNumber}</td>
                    <td className="px-4 py-2.5 font-medium text-navy-900">{r.medicineName}</td>
                    <td className="px-4 py-2.5">
                      {formatDate(r.expiryDate)} ({r.daysToExpiry}d)
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.availableQty}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-rose-700 tabular-nums">
                      {r.projectedUnsoldUnits}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {formatINR(r.projectedLossValue)}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{r.recommendedAction}</td>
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
