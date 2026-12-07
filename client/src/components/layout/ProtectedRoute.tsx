import React from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";

export const ProtectedRoute: React.FC<{
  permission?: string;
  children: React.ReactNode;
}> = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F6F9]">
        <div className="text-sm font-medium text-slate-500">Loading Medicore Admin...</div>
      </div>
    );
  }

  if (!user || !user.roles.includes("PHARMACY_ADMIN")) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
};
