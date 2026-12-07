import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { ApiError } from "../lib/api";
import { Button, Input } from "../components/ui/Primitives";

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("admin@medicore.in");
  const [password, setPassword] = useState("Medicore@2026");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await login(email, password);
      navigate("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to sign in");
    } finally {
      setSubmitting(false);
    }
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
        </div>
      </div>

      <div className="text-center text-[11px] text-slate-400">
        Medicore Pharmacy Enterprises • Admin Console
      </div>
    </div>
  );
};
