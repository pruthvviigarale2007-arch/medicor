import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiRequest, ApiError, setActiveBranchHeader } from "../lib/api";
import { initOfflineSyncListeners } from "../lib/syncEngine";

export interface BranchSummary {
  id: string;
  code: string;
  name: string;
  city: string;
  state: string;
  gstin: string;
  drugLicenseNo: string;
  isHeadquarters: boolean;
  status: "ACTIVE" | "INACTIVE";
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  phone?: string | null;
  status: string;
  branchId: string | null;
  branch?: BranchSummary | null;
  roles: string[];
  permissions: string[];
}

interface AuthContextValue {
  user: AuthUser | null;
  branches: BranchSummary[];
  activeBranchId: string | null;
  setActiveBranchId: (id: string | null) => void;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  can: (perm: string) => boolean;
  hasRole: (...roles: string[]) => boolean;
  isCrossBranch: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [branches, setBranches] = useState<BranchSummary[]>([]);
  const [activeBranchId, setActiveBranchState] = useState<string | null>(
    localStorage.getItem("medicore_branch_id")
  );
  const [loading, setLoading] = useState(true);

  const loadBranches = useCallback(async () => {
    try {
      const res = await apiRequest<{ branches: BranchSummary[] }>("/branches");
      setBranches(res.branches);
    } catch {
      setBranches([]);
    }
  }, []);

  const refreshUser = useCallback(async () => {
    const token = localStorage.getItem("medicore_token");
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const res = await apiRequest<{ user: AuthUser; activeBranchId: string | null }>("/auth/me");
      setUser(res.user);
      localStorage.setItem("medicore_cached_user", JSON.stringify(res.user));
      await loadBranches();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        localStorage.removeItem("medicore_token");
        localStorage.removeItem("medicore_cached_user");
        setUser(null);
      } else {
        // Keep cached user when offline on first load
        const cached = localStorage.getItem("medicore_cached_user");
        if (cached) {
          try {
            setUser(JSON.parse(cached) as AuthUser);
          } catch {
            setUser(null);
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, [loadBranches]);

  useEffect(() => {
    initOfflineSyncListeners();
    refreshUser();
  }, [refreshUser]);

  const setActiveBranchId = useCallback((id: string | null) => {
    setActiveBranchHeader(id);
    setActiveBranchState(id);
  }, []);

  const login = async (email: string, password: string) => {
    const res = await apiRequest<{ token: string; user: AuthUser }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    localStorage.setItem("medicore_token", res.token);
    localStorage.setItem("medicore_cached_user", JSON.stringify(res.user));
    setActiveBranchId(null);
    setUser(res.user);
    await loadBranches();
  };

  const logout = async () => {
    try {
      await apiRequest("/auth/logout", { method: "POST" });
    } catch {
      // ignore if already expired
    }
    localStorage.removeItem("medicore_token");
    localStorage.removeItem("medicore_cached_user");
    setActiveBranchId(null);
    setUser(null);
  };

  const can = useCallback(
    (perm: string) => {
      if (!user) return false;
      if (user.roles.includes("PHARMACY_ADMIN")) return true;
      return user.permissions.includes(perm);
    },
    [user]
  );

  const hasRole = useCallback(
    (...roles: string[]) => {
      if (!user) return false;
      return user.roles.some((r) => roles.includes(r));
    },
    [user]
  );

  const isCrossBranch = Boolean(user && user.roles.includes("PHARMACY_ADMIN"));

  return (
    <AuthContext.Provider
      value={{
        user,
        branches,
        activeBranchId,
        setActiveBranchId,
        loading,
        login,
        logout,
        refreshUser,
        can,
        hasRole,
        isCrossBranch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
