import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ApiError, getApiBase, setApiBase } from "../lib/api";
import { Button, Input } from "../components/ui/Primitives";

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("admin@medicore.in");
  const [password, setPassword] = useState("Medicore@2026");
  const [apiUrl, setApiUrl] = useState(getApiBase() === "/api/v1" ? "" : getApiBase());
  const [showApiConfig, setShowApiConfig] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    setSubmitting(true);
    try {
      if (apiUrl.trim()) {
        setApiBase(apiUrl);
      }
      await login(email, password);
      navigate("/");
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Unable to sign in";
      setError(msg);
      if (err instanceof ApiError && err.status === 405) {
        setShowApiConfig(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveApiUrl = () => {
    setApiBase(apiUrl);
    setError("");
    setNotice(apiUrl.trim() ? `API URL saved: ${getApiBase()}` : "Reset to default /api/v1");
  };

  return (
    <div className="min-h-screen flex flex-col justify-between bg-[#F4F6F9] px-4 py-8">
      <div className="max-w-sm w-full mx-auto flex items-center justify-between text-xs text-slate-500">
        <div className="flex items-center gap-2">
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="20" height="20" rx="5" fill="#0F223D" />
            <path d="M12 7v10M7 12h10" stroke="#14B8A6" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
          <span className="font-semibold text-navy-900 text-sm">Medicore</span>
        </div>
        <span className="font-mono text-[11px]">Admin Portal</span>
      </div>

      <div className="w-full max-w-sm mx-auto my-auto py-8">
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-card p-7">
          <h1 className="text-lg font-semibold text-navy-900">Admin sign in</h1>
          <p className="text-xs text-slate-500 mt-1">
            Sign in with your administrator credentials
          </p>

          {notice && (
            <div className="mt-4 rounded-lg bg-teal-50 border border-teal-200 px-3 py-2 text-xs text-teal-800">
              {notice}
            </div>
          )}

          {error && (
            <div className="mt-4 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <Input
              label="Admin Email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="admin@medicore.in"
            />

            <Input
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              placeholder="Password"
            />

            <div className="flex justify-end">
              <Link to="/forgot-password" className="text-xs text-teal-700 hover:underline">
                Forgot password
              </Link>
            </div>

            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Signing in..." : "Sign in"}
            </Button>
          </form>

          <div className="mt-5 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowApiConfig((s) => !s)}
              className="w-full flex items-center justify-between text-xs text-slate-500 hover:text-navy-900"
            >
              <span>API Server URL</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                  showApiConfig ? "rotate-180" : ""
                }`}
              />
            </button>

            {showApiConfig && (
              <div className="mt-3 space-y-2.5">
                <Input
                  label="Backend or Cloudflare Tunnel URL"
                  value={apiUrl}
                  onChange={(e) => setApiUrl(e.target.value)}
                  placeholder="https://your-tunnel.trycloudflare.com"
                />
                <Button type="button" size="sm" variant="outline" onClick={handleSaveApiUrl} className="w-full">
                  Save API URL
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="text-center text-[11px] text-slate-400">
        Medicore Pharmacy Enterprises • Admin Console
      </div>
    </div>
  );
};
