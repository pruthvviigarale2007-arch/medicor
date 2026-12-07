import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export const Card: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = "" }) => (
  <div className={`bg-white border border-slate-200/80 rounded-xl shadow-card ${className}`}>
    {children}
  </div>
);

export const CardHeader: React.FC<{
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}> = ({ title, subtitle, action }) => (
  <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-100">
    <div>
      <h3 className="text-[13px] font-semibold text-navy-900">{title}</h3>
      {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
    </div>
    {action}
  </div>
);

export const StatCard: React.FC<{
  label: string;
  value: string | number;
  meta?: string;
  tone?: "default" | "teal" | "warning" | "danger";
}> = ({ label, value, meta, tone = "default" }) => {
  const accentText =
    tone === "teal"
      ? "text-teal-700"
      : tone === "warning"
      ? "text-amber-700"
      : tone === "danger"
      ? "text-rose-700"
      : "text-navy-900";

  return (
    <Card className="px-5 py-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1.5 text-2xl font-medium tabular-nums tracking-tight ${accentText}`}>
        {value}
      </div>
      {meta && <div className="mt-1 text-xs text-slate-500 truncate">{meta}</div>}
    </Card>
  );
};

export const Badge: React.FC<{
  children: React.ReactNode;
  variant?: "neutral" | "teal" | "navy" | "warning" | "danger" | "success";
}> = ({ children, variant = "neutral" }) => {
  const styles: Record<string, string> = {
    neutral: "bg-slate-100 text-slate-700 border-slate-200/80",
    teal: "bg-teal-50 text-teal-700 border-teal-200/80",
    navy: "bg-navy-50 text-navy-900 border-navy-100",
    warning: "bg-amber-50 text-amber-800 border-amber-200/80",
    danger: "bg-rose-50 text-rose-700 border-rose-200/80",
    success: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border ${styles[variant]}`}
    >
      {children}
    </span>
  );
};

export const Button: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: "primary" | "secondary" | "outline" | "danger" | "ghost";
    size?: "sm" | "md";
  }
> = ({ variant = "primary", size = "md", className = "", children, ...rest }) => {
  const v: Record<string, string> = {
    primary:
      "bg-teal-600 text-white hover:bg-teal-700 border border-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]",
    secondary:
      "bg-navy-900 text-white hover:bg-navy-800 border border-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]",
    outline: "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50",
    danger: "bg-rose-600 text-white hover:bg-rose-700 border border-transparent",
    ghost: "bg-transparent text-slate-600 hover:bg-slate-100 border border-transparent",
  };
  const s = size === "sm" ? "h-8 px-3 text-xs" : "h-9 px-4 text-[13px]";

  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-[background-color,border-color,transform] duration-150 ease-enterprise active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none ${v[variant]} ${s} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
};

export const Input: React.FC<
  React.InputHTMLAttributes<HTMLInputElement> & { label?: string; error?: string }
> = ({ label, error, className = "", ...rest }) => (
  <label className="block">
    {label && <span className="block text-xs font-medium text-slate-700 mb-1.5">{label}</span>}
    <input
      className={`w-full h-9 rounded-lg border border-slate-200 bg-white px-3 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 transition-colors duration-150 ${className}`}
      {...rest}
    />
    {error && <span className="block text-xs text-rose-600 mt-1">{error}</span>}
  </label>
);

export const Select: React.FC<
  React.SelectHTMLAttributes<HTMLSelectElement> & { label?: string }
> = ({ label, className = "", children, ...rest }) => (
  <label className="block">
    {label && <span className="block text-xs font-medium text-slate-700 mb-1.5">{label}</span>}
    <select
      className={`w-full h-9 rounded-lg border border-slate-200 bg-white px-3 text-[13px] text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 transition-colors duration-150 ${className}`}
      {...rest}
    >
      {children}
    </select>
  </label>
);

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  wide?: boolean;
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, wide = false, children }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/40 backdrop-blur-[1px] p-4"
    >
      <div
        className={`bg-white rounded-2xl border border-slate-200 shadow-modal w-full ${
          wide ? "max-w-3xl" : "max-w-lg"
        } max-h-[90vh] flex flex-col overflow-hidden`}
      >
        <div className="flex items-start justify-between px-6 py-4 border-b border-slate-100 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-navy-900">{title}</h2>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body
  );
};
