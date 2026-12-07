import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { AppShell } from "./components/layout/AppShell";
import { ProtectedRoute } from "./components/layout/ProtectedRoute";
import { LoginPage } from "./pages/LoginPage";
import { ForgotResetPasswordPage } from "./pages/ForgotResetPasswordPage";
import { DashboardPage } from "./pages/DashboardPage";
import { MedicinesPage } from "./pages/MedicinesPage";
import { InventoryPage } from "./pages/InventoryPage";
import { PosPage } from "./pages/PosPage";
import { PurchasesPage } from "./pages/PurchasesPage";
import { SuppliersPage } from "./pages/SuppliersPage";
import { CustomersPage } from "./pages/CustomersPage";
import { ExpiryPage } from "./pages/ExpiryPage";
import { FinancePage } from "./pages/FinancePage";
import { HrPage } from "./pages/HrPage";
import { BranchesPage } from "./pages/BranchesPage";
import { ReportsPage } from "./pages/ReportsPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { AiInsightsPage } from "./pages/AiInsightsPage";
import { AdminSettingsPage } from "./pages/AdminSettingsPage";
import { ProfilePage } from "./pages/ProfilePage";

const AdminRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ProtectedRoute>
    <AppShell>{children}</AppShell>
  </ProtectedRoute>
);

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotResetPasswordPage />} />
          <Route path="/" element={<AdminRoute><DashboardPage /></AdminRoute>} />
          <Route path="/medicines" element={<AdminRoute><MedicinesPage /></AdminRoute>} />
          <Route path="/inventory" element={<AdminRoute><InventoryPage /></AdminRoute>} />
          <Route path="/pos" element={<AdminRoute><PosPage /></AdminRoute>} />
          <Route path="/purchases" element={<AdminRoute><PurchasesPage /></AdminRoute>} />
          <Route path="/suppliers" element={<AdminRoute><SuppliersPage /></AdminRoute>} />
          <Route path="/customers" element={<AdminRoute><CustomersPage /></AdminRoute>} />
          <Route path="/expiry" element={<AdminRoute><ExpiryPage /></AdminRoute>} />
          <Route path="/finance" element={<AdminRoute><FinancePage /></AdminRoute>} />
          <Route path="/hr" element={<AdminRoute><HrPage /></AdminRoute>} />
          <Route path="/branches" element={<AdminRoute><BranchesPage /></AdminRoute>} />
          <Route path="/reports" element={<AdminRoute><ReportsPage /></AdminRoute>} />
          <Route path="/notifications" element={<AdminRoute><NotificationsPage /></AdminRoute>} />
          <Route path="/ai" element={<AdminRoute><AiInsightsPage /></AdminRoute>} />
          <Route path="/admin" element={<AdminRoute><AdminSettingsPage /></AdminRoute>} />
          <Route path="/profile" element={<AdminRoute><ProfilePage /></AdminRoute>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
