import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CreditCard,
  LayoutDashboard,
  LogOut,
  LucideIcon,
  Menu,
  Package,
  Pill,
  RefreshCw,
  Search,
  Settings,
  ShoppingCart,
  TrendingUp,
  Truck,
  User,
  Users,
  UsersRound,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { apiRequest } from "../../lib/api";
import { formatDateTime, formatINR } from "../../lib/format";
import { useOfflineSync } from "../../lib/syncEngine";
import { Badge, Button, Modal } from "../ui/Primitives";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  permission?: string;
  section: string;
}

const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Overview", icon: LayoutDashboard, permission: "dashboard:view", section: "Dispensary" },
  { to: "/pos", label: "POS & Billing", icon: ShoppingCart, permission: "pos:sell", section: "Dispensary" },
  { to: "/medicines", label: "Medicines", icon: Pill, permission: "medicines:view", section: "Inventory" },
  { to: "/inventory", label: "Batch Stock", icon: Package, permission: "inventory:view", section: "Inventory" },
  { to: "/expiry", label: "Expiry Control", icon: AlertTriangle, permission: "expiry:view", section: "Inventory" },
  { to: "/purchases", label: "Purchases & GRN", icon: ClipboardList, permission: "purchases:view", section: "Procurement" },
  { to: "/suppliers", label: "Suppliers", icon: Truck, permission: "suppliers:view", section: "Procurement" },
  { to: "/customers", label: "Customers & Rx", icon: Users, permission: "customers:view", section: "Operations" },
  { to: "/finance", label: "Accounts & GST", icon: CreditCard, permission: "finance:view", section: "Operations" },
  { to: "/hr", label: "Staff & Shifts", icon: UsersRound, permission: "hr:view", section: "Operations" },
  { to: "/branches", label: "Branches", icon: Building2, permission: "branches:view", section: "Governance" },
  { to: "/reports", label: "Reports", icon: BarChart3, permission: "reports:view", section: "Governance" },
  { to: "/ai", label: "Demand & Reorder", icon: TrendingUp, permission: "ai:view", section: "Governance" },
  { to: "/notifications", label: "Notifications", icon: Bell, permission: "notifications:view", section: "System" },
  { to: "/admin", label: "Admin Settings", icon: Settings, permission: "admin:users", section: "System" },
];

const ROUTE_TITLES: Record<string, string> = {
  "/": "Executive Overview",
  "/pos": "Point of Sale",
  "/medicines": "Medicine Catalogue",
  "/inventory": "Batch Inventory",
  "/expiry": "Expiry Control",
  "/purchases": "Purchases & Goods Receiving",
  "/suppliers": "Suppliers",
  "/customers": "Customers & Prescriptions",
  "/finance": "Accounts & GST",
  "/hr": "Staff & Shifts",
  "/branches": "Branch Governance",
  "/reports": "Operational Reports",
  "/ai": "Demand & Reorder Planning",
  "/notifications": "Notification Center",
  "/admin": "Users, Roles & Settings",
  "/profile": "Profile & Sessions",
};

const MedicoreMark: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" fill="none" aria-hidden="true">
    <rect x="2" y="2" width="20" height="20" rx="5" fill="#0D9488" />
    <path d="M12 7v10M7 12h10" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, branches, activeBranchId, setActiveBranchId, can, isCrossBranch, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncBanner, setSyncBanner] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [recentNotifs, setRecentNotifs] = useState<Array<{ id: string; title: string; message: string; isRead: boolean }>>([]);
  const { isOnline, isSyncing, queue, pendingCount, failedCount, syncNow, retryItem, discardItem } =
    useOfflineSync();

  const searchRef = useRef<HTMLInputElement>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [searchResults, setSearchResults] = useState<{
    medicines: Array<{ id: string; name: string; medicineCode: string }>;
    sales: Array<{ id: string; invoiceNumber: string; totalAmount: number }>;
    customers: Array<{ id: string; fullName: string; phone: string }>;
    suppliers: Array<{ id: string; companyName: string; supplierCode: string }>;
  } | null>(null);

  const visibleItems = NAV_ITEMS.filter((i) => !i.permission || can(i.permission));
  const sections = Array.from(new Set(visibleItems.map((i) => i.section)));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    let active = true;
    async function fetchNotifs() {
      try {
        const res = await apiRequest<{
          notifications: Array<{ id: string; title: string; message: string; isRead: boolean }>;
          unreadCount: number;
        }>("/notifications");
        if (active) {
          setUnreadCount(res.unreadCount);
          setRecentNotifs(res.notifications.slice(0, 6));
        }
      } catch {
        // role lacks notification permission
      }
    }
    fetchNotifs();
    const timer = setInterval(fetchNotifs, 30000);
    const onSynced = (e: Event) => {
      const detail = (e as CustomEvent<{ synced: number; failed: number }>).detail;
      if (detail?.synced > 0) {
        setSyncBanner(`Synced ${detail.synced} offline ${detail.synced === 1 ? "change" : "changes"} to PostgreSQL.`);
        fetchNotifs();
        setTimeout(() => setSyncBanner(null), 5000);
      }
    };
    window.addEventListener("medicore:synced", onSynced);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("medicore:synced", onSynced);
    };
  }, [activeBranchId, location.pathname]);

  useEffect(() => {
    const q = searchTerm.trim();
    if (q.length < 2) {
      setSearchResults(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await apiRequest<NonNullable<typeof searchResults>>(`/search?q=${encodeURIComponent(q)}`);
        setSearchResults(res);
      } catch {
        setSearchResults(null);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [searchTerm]);

  const currentTitle = ROUTE_TITLES[location.pathname] || "Medicore ERP";

  return (
    <div className="min-h-screen flex bg-[#F4F6F9] text-slate-900">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-navy-950/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`no-print fixed lg:sticky top-0 left-0 z-40 h-screen bg-navy-900 text-slate-300 flex flex-col border-r border-navy-950 transition-[width,transform] duration-200 ease-enterprise ${
          collapsed ? "w-[68px]" : "w-[244px]"
        } ${mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-white/[0.08]">
          <Link to="/" className="flex items-center gap-2.5 overflow-hidden">
            <MedicoreMark />
            {!collapsed && (
              <span className="text-[15px] font-semibold tracking-tight text-white">Medicore</span>
            )}
          </Link>
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="hidden lg:flex p-1 rounded text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setMobileOpen(false)}
            className="lg:hidden p-1 rounded text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {sections.map((section) => (
            <div key={section}>
              {!collapsed && (
                <div className="px-2.5 mb-1.5 text-[11px] font-medium text-slate-400/90">
                  {section}
                </div>
              )}
              <div className="space-y-0.5">
                {visibleItems
                  .filter((item) => item.section === section)
                  .map((item) => {
                    const active = location.pathname === item.to;
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        onClick={() => setMobileOpen(false)}
                        title={collapsed ? item.label : undefined}
                        className={`relative flex items-center gap-2.5 px-2.5 h-8 rounded-md text-[13px] transition-colors duration-150 ${
                          active
                            ? "bg-white/[0.10] text-white font-medium"
                            : "text-slate-300/90 hover:text-white hover:bg-white/[0.05]"
                        }`}
                      >
                        {active && (
                          <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-teal-500" />
                        )}
                        <span className="w-5 flex items-center justify-center shrink-0">
                          <Icon className="w-4 h-4" strokeWidth={1.6} />
                        </span>
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </Link>
                    );
                  })}
              </div>
            </div>
          ))}
        </nav>

        {!collapsed && user && (
          <div className="px-4 py-3 border-t border-white/[0.08] text-xs">
            <div className="font-medium text-slate-100 truncate">{user.fullName}</div>
            <div className="text-[11px] text-slate-400 truncate mt-0.5">Administrator</div>
          </div>
        )}
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print sticky top-0 z-30 h-14 bg-white border-b border-slate-200/80 px-4 lg:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="text-slate-400 hidden sm:inline">Medicore</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-medium text-navy-900 truncate">{currentTitle}</span>
            </div>
          </div>

          {/* Global Search */}
          <div className="relative hidden md:block w-72 lg:w-96">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={searchRef}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search medicines, invoices"
              className="w-full h-8 pl-8 pr-16 rounded-lg border border-slate-200 bg-slate-50/70 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-600 focus:outline-none transition-colors"
            />
            <kbd className="hidden lg:inline-flex items-center px-1.5 py-0.5 rounded border border-slate-200 bg-white text-[10px] font-mono text-slate-400 absolute right-2 top-1/2 -translate-y-1/2">
              Ctrl K
            </kbd>

            {searchResults && (
              <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-modal p-2 z-50 max-h-80 overflow-y-auto text-xs">
                {searchResults.medicines.length === 0 &&
                searchResults.sales.length === 0 &&
                searchResults.customers.length === 0 &&
                searchResults.suppliers.length === 0 ? (
                  <div className="p-3 text-slate-500 text-center">No matching records</div>
                ) : (
                  <div className="space-y-1">
                    {searchResults.medicines.map((m) => (
                      <button
                        key={m.id}
                        onClick={() => {
                          setSearchTerm("");
                          setSearchResults(null);
                          navigate("/medicines");
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-slate-50 flex justify-between"
                      >
                        <span className="font-medium text-navy-900">{m.name}</span>
                        <span className="text-slate-400 font-mono">{m.medicineCode}</span>
                      </button>
                    ))}
                    {searchResults.sales.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => {
                          setSearchTerm("");
                          setSearchResults(null);
                          navigate("/pos");
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-slate-50 flex justify-between"
                      >
                        <span className="font-medium text-teal-700 font-mono">{s.invoiceNumber}</span>
                        <span className="tabular-nums text-slate-600">{formatINR(s.totalAmount)}</span>
                      </button>
                    ))}
                    {searchResults.customers.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => {
                          setSearchTerm("");
                          setSearchResults(null);
                          navigate("/customers");
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-slate-50 flex justify-between"
                      >
                        <span>{c.fullName}</span>
                        <span className="text-slate-400 font-mono">{c.phone}</span>
                      </button>
                    ))}
                    {searchResults.suppliers.map((sup) => (
                      <button
                        key={sup.id}
                        onClick={() => {
                          setSearchTerm("");
                          setSearchResults(null);
                          navigate("/suppliers");
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-slate-50 flex justify-between"
                      >
                        <span>{sup.companyName}</span>
                        <span className="text-slate-400 font-mono">{sup.supplierCode}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Offline / Sync Queue Status Pill */}
            <button
              onClick={() => setSyncModalOpen(true)}
              className={`h-8 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                !isOnline
                  ? "bg-amber-50 border-amber-200 text-amber-800"
                  : failedCount > 0
                  ? "bg-rose-50 border-rose-200 text-rose-700"
                  : isSyncing || pendingCount > 0
                  ? "bg-teal-50 border-teal-200 text-teal-800"
                  : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
              title="Connectivity & offline sync queue"
            >
              {isSyncing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-teal-700" />
              ) : isOnline ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-700" />
              )}
              <span className="hidden sm:inline">
                {isSyncing
                  ? `Syncing (${pendingCount})`
                  : !isOnline
                  ? `Offline${pendingCount > 0 ? ` (${pendingCount})` : ""}`
                  : pendingCount > 0
                  ? `Queue (${pendingCount})`
                  : "Online"}
              </span>
              {pendingCount > 0 && (
                <span className="sm:hidden font-mono text-[11px]">{pendingCount}</span>
              )}
            </button>

            {branches.length > 0 && (
              <div className="hidden sm:flex items-center">
                {isCrossBranch ? (
                  <select
                    value={activeBranchId || "ALL"}
                    onChange={(e) => setActiveBranchId(e.target.value === "ALL" ? null : e.target.value)}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-navy-900 focus:border-teal-600 focus:outline-none"
                  >
                    <option value="ALL">All branches</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.city}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 flex items-center gap-1.5 text-xs text-slate-700">
                    <Building2 className="w-3.5 h-3.5 text-slate-400" />
                    <span className="font-mono">{user?.branch?.code || "Branch"}</span>
                  </div>
                )}
              </div>
            )}

            <div className="relative">
              <button
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                className="relative h-8 w-8 flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 transition-colors"
                title="Notifications"
              >
                <Bell className="w-4 h-4" strokeWidth={1.6} />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-medium flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-modal z-50 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
                    <span className="text-xs font-semibold text-navy-900">Notifications</span>
                    <Link
                      to="/notifications"
                      onClick={() => setNotifOpen(false)}
                      className="text-xs font-medium text-teal-700 hover:underline"
                    >
                      View all
                    </Link>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {recentNotifs.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500 text-center">No notifications</div>
                    ) : (
                      recentNotifs.map((n) => (
                        <div key={n.id} className={`p-3 text-xs ${n.isRead ? "bg-white" : "bg-teal-50/40"}`}>
                          <div className="font-medium text-navy-900">{n.title}</div>
                          <div className="text-slate-500 mt-0.5">{n.message}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="relative">
              <button
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2 h-8 pl-2 pr-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors"
              >
                <div className="w-5 h-5 rounded bg-navy-900 text-white text-[11px] font-medium flex items-center justify-center">
                  {user?.fullName?.slice(0, 1).toUpperCase()}
                </div>
                <span className="hidden md:inline text-xs font-medium text-slate-700 max-w-[120px] truncate">
                  {user?.fullName}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white border border-slate-200 rounded-xl shadow-modal z-50 py-1 text-xs">
                  <div className="px-3.5 py-2 border-b border-slate-100">
                    <div className="font-semibold text-navy-900 truncate">{user?.fullName}</div>
                    <div className="text-slate-500 truncate">{user?.email}</div>
                  </div>
                  <Link
                    to="/profile"
                    onClick={() => setProfileOpen(false)}
                    className="flex items-center gap-2 px-3.5 py-2 text-slate-700 hover:bg-slate-50"
                  >
                    <User className="w-3.5 h-3.5 text-slate-400" />
                    <span>Profile &amp; sessions</span>
                  </Link>
                  <button
                    onClick={async () => {
                      setProfileOpen(false);
                      await logout();
                      navigate("/login");
                    }}
                    className="w-full flex items-center gap-2 px-3.5 py-2 text-rose-600 hover:bg-rose-50 text-left"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {syncBanner && (
          <div className="no-print mx-4 lg:mx-6 mt-3 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs text-emerald-800 flex items-center justify-between">
            <span>{syncBanner}</span>
            <button onClick={() => setSyncBanner(null)} className="text-emerald-700 hover:underline">
              Dismiss
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-5 lg:p-6 pb-20 lg:pb-6 max-w-[1520px] w-full mx-auto">
          {children}
        </main>

        {/* Mobile Bottom Navigation */}
        <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white border-t border-slate-200 flex items-center justify-around px-1">
          {[
            { to: "/", label: "Overview", icon: LayoutDashboard },
            { to: "/pos", label: "POS", icon: ShoppingCart },
            { to: "/medicines", label: "Medicines", icon: Pill },
            { to: "/inventory", label: "Stock", icon: Package },
            { to: "/customers", label: "Customers", icon: Users },
          ].map((tab) => {
            const active = location.pathname === tab.to;
            const Icon = tab.icon;
            return (
              <Link
                key={tab.to}
                to={tab.to}
                className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1 rounded-md text-[11px] min-w-[56px] ${
                  active ? "text-teal-700 font-medium" : "text-slate-500"
                }`}
              >
                <Icon className="w-4 h-4" strokeWidth={1.7} />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Offline Sync Queue Modal */}
        <Modal
          open={syncModalOpen}
          onClose={() => setSyncModalOpen(false)}
          title="Offline Storage & Sync Queue"
          subtitle={
            isOnline
              ? "Connected — queued changes synchronize automatically to PostgreSQL"
              : "Offline mode active — reads use cached IndexedDB data and edits queue locally"
          }
          wide
        >
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
              <div>
                <span className="font-medium text-navy-900">
                  {isOnline ? "Internet connected" : "No internet connection"}
                </span>
                <span className="text-slate-500 ml-2">
                  • {pendingCount} queued {pendingCount === 1 ? "item" : "items"}
                </span>
              </div>
              <Button
                size="sm"
                disabled={!isOnline || isSyncing || pendingCount === 0}
                onClick={() => syncNow()}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`} />
                {isSyncing ? "Syncing..." : "Sync now"}
              </Button>
            </div>

            {queue.length === 0 ? (
              <div className="py-8 text-center text-slate-500 border border-dashed border-slate-200 rounded-xl">
                All local changes are synchronized with the server.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {queue.map((item) => (
                  <div key={item.id} className="p-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-navy-900 truncate">{item.label}</div>
                      <div className="text-[11px] font-mono text-slate-400">
                        {item.method} {item.path} • {formatDateTime(new Date(item.createdAt))}
                      </div>
                      {item.errorMessage && (
                        <div className="text-[11px] text-rose-600 mt-1">{item.errorMessage}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge
                        variant={
                          item.status === "failed"
                            ? "danger"
                            : item.status === "syncing"
                            ? "teal"
                            : "warning"
                        }
                      >
                        {item.status}
                      </Badge>
                      {item.status === "failed" && (
                        <Button size="sm" variant="outline" onClick={() => retryItem(item.id)}>
                          Retry
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => discardItem(item.id)}>
                        Discard
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      </div>
    </div>
  );
};
