import React, { useCallback, useEffect, useState } from "react";
import { Download, FileText, Printer } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, downloadFile } from "../lib/api";
import { Button, Card, CardHeader, Input, Select } from "../components/ui/Primitives";

const REPORT_TYPES = [
  { id: "daily-sales", label: "Daily Sales Report" },
  { id: "monthly-sales", label: "Monthly Sales Report" },
  { id: "annual-sales", label: "Annual Sales Report" },
  { id: "purchases", label: "Purchase Orders Report" },
  { id: "stock", label: "Medicine Stock Report" },
  { id: "expiry", label: "Batch Expiry Report" },
  { id: "low-stock", label: "Low-Stock Report" },
  { id: "suppliers", label: "Supplier Ledger Report" },
  { id: "customers", label: "Customer Report" },
  { id: "employees", label: "Employee Report" },
  { id: "pnl", label: "Profit & Loss Report" },
  { id: "branch-performance", label: "Branch Performance Report" },
  { id: "tax", label: "GST Tax Report" },
  { id: "stock-movements", label: "Stock Movement Audit Report" },
];

export const ReportsPage: React.FC = () => {
  const { activeBranchId, can } = useAuth();
  const [reportType, setReportType] = useState("daily-sales");
  const [fromDate, setFromDate] = useState(
    new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1).toISOString().slice(0, 10)
  );
  const [toDate, setToDate] = useState(new Date().toISOString().slice(0, 10));
  const [search, setSearch] = useState("");
  const [report, setReport] = useState<{
    title: string;
    columns: string[];
    rows: Array<Record<string, string | number>>;
  } | null>(null);

  const load = useCallback(async () => {
    const res = await apiRequest<NonNullable<typeof report>>(
      `/reports/${reportType}?from=${fromDate}&to=${toDate}`
    );
    setReport(res);
  }, [reportType, fromDate, toDate]);

  useEffect(() => {
    load();
  }, [load, activeBranchId]);

  const filteredRows = (report?.rows || []).filter((r) =>
    !search
      ? true
      : Object.values(r).some((v) => String(v).toLowerCase().includes(search.toLowerCase()))
  );

  return (
    <div className="space-y-5">
      <Card className="p-4 no-print">
        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <Select label="Report Type" value={reportType} onChange={(e) => setReportType(e.target.value)}>
            {REPORT_TYPES.map((rt) => (
              <option key={rt.id} value={rt.id}>{rt.label}</option>
            ))}
          </Select>
          <Input label="From Date" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <Input label="To Date" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          <Input label="Filter rows" placeholder="Keyword..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="flex items-center gap-2">
            {can("reports:export") && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => downloadFile(`/reports/${reportType}/export?format=xlsx&from=${fromDate}&to=${toDate}`, `medicore-${reportType}.xlsx`)}
                >
                  <Download className="w-3.5 h-3.5" />
                  Excel
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => downloadFile(`/reports/${reportType}/export?format=pdf&from=${fromDate}&to=${toDate}`, `medicore-${reportType}.pdf`)}
                >
                  <FileText className="w-3.5 h-3.5" />
                  PDF
                </Button>
              </>
            )}
            <Button size="sm" variant="ghost" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title={report?.title || "Report"} subtitle={`${filteredRows.length} rows`} />
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                {report?.columns.map((c) => (
                  <th key={c} className="px-4 py-3 font-medium">{c}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr><td colSpan={report?.columns.length || 1} className="px-4 py-6 text-center text-slate-500">No records match the selected criteria</td></tr>
              ) : (
                filteredRows.map((row, idx) => (
                  <tr key={idx}>
                    {report?.columns.map((c) => (
                      <td key={c} className="px-4 py-2.5 tabular-nums">{String(row[c] ?? "")}</td>
                    ))}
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
