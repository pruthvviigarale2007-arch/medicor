import React, { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { apiRequest, ApiError } from "../lib/api";
import { Button, Input } from "../components/ui/Primitives";

export const ForgotResetPasswordPage: React.FC = () => {
  const [step, setStep] = useState<"request" | "reset">("request");
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      const res = await apiRequest<{ message: string; devResetToken?: string }>(
        "/auth/forgot-password",
        { method: "POST", body: JSON.stringify({ email }) }
      );
      setMessage(res.message);
      if (res.devResetToken) {
        setToken(res.devResetToken);
        setStep("reset");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to request reset");
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      const res = await apiRequest<{ message: string }>("/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token, newPassword }),
      });
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Reset failed");
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F6F8FA] p-6">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-card p-8">
        <Link to="/login" className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-navy-900 mb-5">
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to sign in
        </Link>

        <h1 className="text-lg font-semibold text-navy-900">
          {step === "request" ? "Reset account password" : "Set new password"}
        </h1>

        {message && (
          <div className="mt-4 rounded-lg bg-teal-50 border border-teal-200 px-3.5 py-2.5 text-xs text-teal-800">
            {message}
          </div>
        )}
        {error && (
          <div className="mt-4 rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
            {error}
          </div>
        )}

        {step === "request" ? (
          <form onSubmit={handleRequest} className="mt-5 space-y-4">
            <Input
              label="Registered Email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Button type="submit" className="w-full">
              Send reset token
            </Button>
            <button
              type="button"
              onClick={() => setStep("reset")}
              className="w-full text-xs text-slate-500 hover:text-teal-600"
            >
              Already have a reset token
            </button>
          </form>
        ) : (
          <form onSubmit={handleReset} className="mt-5 space-y-4">
            <Input
              label="Reset Token"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <Input
              label="New Password (min 8 chars)"
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <Button type="submit" className="w-full">
              Update password
            </Button>
          </form>
        )}
      </div>
    </div>
  );
};
