import {
  enqueueMutation,
  getAllCacheEntries,
  getApiCache,
  getQueuedMutations,
  offlinePosSearchFallback,
  putApiCache,
  updateQueuedMutation,
} from "./offlineDb";
import { refreshQueueState } from "./syncEngine";

const DEFAULT_API_BASE = import.meta.env.VITE_API_URL || "/api/v1";

export function normalizeApiUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_API_BASE;
  if (trimmed.endsWith("/api/v1")) return trimmed;
  return `${trimmed}/api/v1`;
}

export function getApiBase(): string {
  const saved = localStorage.getItem("medicore_api_url");
  return saved ? normalizeApiUrl(saved) : DEFAULT_API_BASE;
}

export function setApiBase(url: string) {
  const trimmed = url.trim();
  if (!trimmed) {
    localStorage.removeItem("medicore_api_url");
  } else {
    localStorage.setItem("medicore_api_url", normalizeApiUrl(trimmed));
  }
}

export class ApiError extends Error {
  status: number;
  details?: Array<{ path: string; message: string }>;
  constructor(message: string, status: number, details?: Array<{ path: string; message: string }>) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

let activeBranchHeader: string | null = localStorage.getItem("medicore_branch_id");

export function setActiveBranchHeader(branchId: string | null) {
  activeBranchHeader = branchId;
  if (branchId) {
    localStorage.setItem("medicore_branch_id", branchId);
  } else {
    localStorage.removeItem("medicore_branch_id");
  }
}

export function getActiveBranchHeader(): string | null {
  return activeBranchHeader;
}

function buildMutationLabel(method: string, path: string, body: Record<string, unknown> | null): string {
  if (path.startsWith("/pos/sales") && path.endsWith("/return")) return "POS Sales Return";
  if (path === "/pos/sales") {
    const count = Array.isArray(body?.items) ? body.items.length : 0;
    return `POS Sale (${count} ${count === 1 ? "item" : "items"})`;
  }
  if (path === "/customers") return `Register Customer: ${String(body?.fullName || "")}`;
  if (path.startsWith("/customers/") && method === "PUT") return `Update Customer: ${String(body?.fullName || "")}`;
  if (path === "/medicines") return `Add Medicine: ${String(body?.name || "")}`;
  if (path.startsWith("/medicines/") && method === "PUT") return `Update Medicine: ${String(body?.name || "")}`;
  if (path === "/inventory/batches") return `Add Stock Batch: ${String(body?.batchNumber || "")}`;
  if (path === "/inventory/adjust") return `Stock Adjustment (${String(body?.adjustmentType || "")})`;
  if (path === "/purchases") return "Create Purchase Order";
  if (path === "/finance/expenses") return `Record Expense: ${String(body?.category || "")}`;
  return `${method} ${path}`;
}

async function applyOptimisticOfflineUpdate(
  method: string,
  path: string,
  body: Record<string, unknown> | null,
  branchId: string | null
): Promise<unknown> {
  // Optimistic POS sale: build local invoice & decrement cached batch stock
  if (method === "POST" && path === "/pos/sales" && body) {
    const items = (body.items as Array<{ medicineId: string; batchId?: string; quantity: number }>) || [];
    const entries = await getAllCacheEntries();
    const posEntry = entries.find((e) => e.path.startsWith("/pos/search") && (e.path.includes("q=&") || e.path.endsWith("q=")));
    let subtotal = 0;
    const saleItems: Array<Record<string, unknown>> = [];

    if (posEntry && typeof posEntry.data === "object" && posEntry.data !== null) {
      const posData = posEntry.data as {
        items: Array<{
          id: string;
          name: string;
          hsnCode: string;
          gstRate: number;
          totalAvailable: number;
          batches: Array<{
            id: string;
            batchNumber: string;
            expiryDate: string;
            mrp: number;
            sellingPrice: number;
            availableQty: number;
          }>;
        }>;
      };

      for (const reqItem of items) {
        const med = posData.items.find((m) => m.id === reqItem.medicineId);
        const batch = med?.batches.find((b) => b.id === reqItem.batchId) || med?.batches[0];
        if (med && batch) {
          batch.availableQty = Math.max(0, batch.availableQty - reqItem.quantity);
          med.totalAvailable = Math.max(0, med.totalAvailable - reqItem.quantity);
          const lineTotal = Number((batch.sellingPrice * reqItem.quantity).toFixed(2));
          subtotal += lineTotal;
          saleItems.push({
            id: `off-item-${Date.now()}-${Math.random()}`,
            quantity: reqItem.quantity,
            returnedQty: 0,
            mrp: batch.mrp,
            unitPrice: batch.sellingPrice,
            gstRate: med.gstRate,
            lineTotal,
            medicine: { name: med.name, hsnCode: med.hsnCode },
            batch: { batchNumber: batch.batchNumber, expiryDate: batch.expiryDate },
          });
        }
      }
      await putApiCache(posEntry.path, posEntry.branchId, posData);
    }

    const disc = Number(((subtotal * Number(body.discountPercent || 0)) / 100).toFixed(2));
    const totalAmount = Number((subtotal - disc).toFixed(2));
    const offlineSale = {
      id: `offline-sale-${Date.now()}`,
      invoiceNumber: `OFF-INV-${Date.now().toString().slice(-5)}`,
      saleDate: new Date().toISOString(),
      subtotal,
      discountAmount: disc,
      taxableAmount: Number((totalAmount / 1.12).toFixed(2)),
      cgstAmount: Number(((totalAmount - totalAmount / 1.12) / 2).toFixed(2)),
      sgstAmount: Number(((totalAmount - totalAmount / 1.12) / 2).toFixed(2)),
      totalAmount,
      paymentMethod: String(body.paymentMethod || "CASH"),
      status: "PENDING_SYNC",
      branch: { name: "Offline Queue", code: "LOCAL", gstin: "SYNC-ON-RECONNECT" },
      customer: null,
      items: saleItems,
    };

    const cachedSales = await getApiCache<{ sales: unknown[] }>("/pos/sales", branchId);
    if (cachedSales?.sales) {
      await putApiCache("/pos/sales", branchId, {
        sales: [offlineSale, ...cachedSales.sales],
      });
    }

    return { offlineQueued: true, sale: offlineSale };
  }

  // Optimistic Customer Registration
  if (method === "POST" && path === "/customers" && body) {
    const offlineCustomer = {
      id: `offline-cust-${Date.now()}`,
      customerCode: `OFF-${Date.now().toString().slice(-4)}`,
      fullName: String(body.fullName || ""),
      phone: String(body.phone || ""),
      email: body.email || null,
      address: body.address || null,
      loyaltyPoints: 0,
      creditLimit: Number(body.creditLimit || 0),
      outstandingBalance: 0,
      _count: { sales: 0, prescriptions: 0 },
    };

    const entries = await getAllCacheEntries();
    for (const e of entries) {
      if (e.path.startsWith("/customers") && !e.path.includes("/export") && typeof e.data === "object" && e.data && "customers" in e.data) {
        const list = (e.data as { customers: unknown[] }).customers;
        await putApiCache(e.path, e.branchId, { customers: [offlineCustomer, ...list] });
      }
    }
    return { offlineQueued: true, customer: offlineCustomer };
  }

  // Optimistic Medicine Creation
  if (method === "POST" && path === "/medicines" && body) {
    const offlineMed = {
      id: `offline-med-${Date.now()}`,
      medicineCode: `OFF-${Date.now().toString().slice(-4)}`,
      ...body,
      category: { id: body.categoryId, name: "Pending Sync", gstDefaultRate: body.gstRate || 12 },
      manufacturer: { id: body.manufacturerId, name: "Pending Sync", code: "SYNC" },
      status: "ACTIVE",
      totalStock: 0,
      batches: [],
    };
    const entries = await getAllCacheEntries();
    for (const e of entries) {
      if (e.path.startsWith("/medicines") && !e.path.includes("/meta") && typeof e.data === "object" && e.data && "medicines" in e.data) {
        const list = (e.data as { medicines: unknown[] }).medicines;
        await putApiCache(e.path, e.branchId, { medicines: [offlineMed, ...list] });
      }
    }
    return { offlineQueued: true, medicine: offlineMed };
  }

  // Optimistic Medicine Edit (so offline updates reflect immediately in UI cache)
  if (method === "PUT" && path.startsWith("/medicines/") && body) {
    const medId = path.split("/").pop();
    const entries = await getAllCacheEntries();
    for (const e of entries) {
      if (e.path.startsWith("/medicines") && !e.path.includes("/meta") && typeof e.data === "object" && e.data && "medicines" in e.data) {
        const list = (e.data as { medicines: Array<Record<string, unknown>> }).medicines;
        const next = list.map((m) => (m.id === medId ? { ...m, ...body } : m));
        await putApiCache(e.path, e.branchId, { medicines: next });
      }
    }
    return { offlineQueued: true };
  }

  // Optimistic Customer Edit
  if (method === "PUT" && path.startsWith("/customers/") && body) {
    const custId = path.split("/").pop();
    const entries = await getAllCacheEntries();
    for (const e of entries) {
      if (e.path.startsWith("/customers") && !e.path.includes("/export") && typeof e.data === "object" && e.data && "customers" in e.data) {
        const list = (e.data as { customers: Array<Record<string, unknown>> }).customers;
        const next = list.map((c) => (c.id === custId ? { ...c, ...body } : c));
        await putApiCache(e.path, e.branchId, { customers: next });
      }
    }
    return { offlineQueued: true };
  }

  return { offlineQueued: true, message: "Saved offline. Will sync automatically when internet returns." };
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestInit & { isFormData?: boolean } = {}
): Promise<T> {
  const method = (options.method || "GET").toUpperCase();
  const token = localStorage.getItem("medicore_token");
  const headers = new Headers(options.headers || {});
  const idempotencyKey =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (activeBranchHeader) {
    headers.set("x-branch-id", activeBranchHeader);
  }
  if (!options.isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (["POST", "PUT", "PATCH"].includes(method)) {
    headers.set("x-idempotency-key", idempotencyKey);
  }

  const isAuthOrAi =
    path.startsWith("/auth/login") ||
    path.startsWith("/auth/logout") ||
    path.startsWith("/auth/forgot-password") ||
    path.startsWith("/auth/reset-password") ||
    path.startsWith("/ai/assistant");

  const queueIfOffline = async (): Promise<T> => {
    if (method === "GET") {
      const cached = await getApiCache<T>(path, activeBranchHeader);
      if (cached !== null) return cached;
      if (path.startsWith("/pos/search")) {
        const fallback = await offlinePosSearchFallback(path, activeBranchHeader);
        if (fallback !== null) return fallback as T;
      }
      throw new ApiError("Offline and no cached data available for this view yet.", 503);
    }

    if (options.isFormData || isAuthOrAi) {
      throw new ApiError("This action requires an active internet connection.", 503);
    }

    let parsedBody: Record<string, unknown> | null = null;
    if (typeof options.body === "string") {
      try {
        parsedBody = JSON.parse(options.body) as Record<string, unknown>;
      } catch {
        parsedBody = null;
      }
    }

    // If user edits an item that was created offline (temporary offline-* ID), merge into its queued POST
    const offlineIdMatch = path.match(/\/(offline-(?:med|cust)-\d+)$/);
    if (offlineIdMatch && method === "PUT" && parsedBody) {
      const tempId = offlineIdMatch[1];
      const existingQueue = await getQueuedMutations();
      const targetPost = existingQueue.find(
        (q) =>
          q.method === "POST" &&
          ((tempId.startsWith("offline-med-") && q.path === "/medicines") ||
            (tempId.startsWith("offline-cust-") && q.path === "/customers"))
      );
      if (targetPost && typeof targetPost.body === "object" && targetPost.body !== null) {
        await updateQueuedMutation({
          ...targetPost,
          status: "pending",
          errorMessage: undefined,
          body: { ...(targetPost.body as Record<string, unknown>), ...parsedBody },
        });
        await refreshQueueState();
        return { offlineQueued: true } as T;
      }
    }

    await enqueueMutation({
      id: idempotencyKey,
      idempotencyKey,
      method: method as "POST" | "PUT" | "PATCH" | "DELETE",
      path,
      body: parsedBody,
      branchId: activeBranchHeader,
      label: buildMutationLabel(method, path, parsedBody),
      createdAt: Date.now(),
      status: "pending",
    });

    await refreshQueueState();
    return (await applyOptimisticOfflineUpdate(
      method,
      path,
      parsedBody,
      activeBranchHeader
    )) as T;
  };

  if (!navigator.onLine && !isAuthOrAi) {
    return queueIfOffline();
  }

  try {
    const res = await fetch(`${getApiBase()}${path}`, {
      ...options,
      method,
      headers,
      credentials: "include",
    });

    if (!res.ok) {
      let errBody: { error?: string; details?: Array<{ path: string; message: string }> } = {};
      try {
        errBody = await res.json();
      } catch {
        // non-json error
      }
      if (res.status === 405 && getApiBase() === "/api/v1") {
        throw new ApiError(
          "Backend API URL is not configured (405 on static host). Open 'API Server URL' below and enter your Cloudflare Tunnel or backend URL.",
          405
        );
      }
      const detailText =
        errBody.details && errBody.details.length > 0
          ? `: ${errBody.details.map((d) => `${d.path || "field"} (${d.message})`).join(", ")}`
          : "";
      throw new ApiError(
        `${errBody.error || `Request failed (${res.status})`}${detailText}`,
        res.status,
        errBody.details
      );
    }

    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = (await res.json()) as T;
      if (method === "GET") {
        await putApiCache(path, activeBranchHeader, data);
      }
      return data;
    }
    return (await res.blob()) as unknown as T;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    // Network unreachable (fetch rejected) -> fall back to offline cache / queue
    return queueIfOffline();
  }
}

export async function downloadFile(path: string, filename: string) {
  const blob = await apiRequest<Blob>(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
