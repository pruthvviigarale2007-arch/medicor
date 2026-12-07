import { useEffect, useState } from "react";
import {
  getQueuedMutations,
  QueuedMutation,
  removeQueuedMutation,
  updateQueuedMutation,
} from "./offlineDb";

const API_BASE = import.meta.env.VITE_API_URL || "/api/v1";

export interface SyncState {
  isOnline: boolean;
  isSyncing: boolean;
  queue: QueuedMutation[];
  lastSyncedAt: number | null;
  lastSyncSummary: string | null;
}

let state: SyncState = {
  isOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
  isSyncing: false,
  queue: [],
  lastSyncedAt: null,
  lastSyncSummary: null,
};

const listeners = new Set<(s: SyncState) => void>();

function notify() {
  for (const l of listeners) l({ ...state });
}

export async function refreshQueueState() {
  state.queue = await getQueuedMutations();
  notify();
}

export async function syncPendingMutations(options?: {
  includeFailed?: boolean;
}): Promise<{ synced: number; failed: number }> {
  if (state.isSyncing || !navigator.onLine) {
    return { synced: 0, failed: 0 };
  }

  const queue = await getQueuedMutations();
  const runnable = queue.filter((q) =>
    options?.includeFailed
      ? q.status === "pending" || q.status === "syncing" || q.status === "failed"
      : q.status === "pending" || q.status === "syncing"
  );

  if (runnable.length === 0) {
    state.queue = queue;
    notify();
    return { synced: 0, failed: 0 };
  }

  state.isSyncing = true;
  state.lastSyncSummary = null;
  notify();

  let synced = 0;
  let failed = 0;
  const token = localStorage.getItem("medicore_token");

  for (const item of runnable) {
    try {
      await updateQueuedMutation({ ...item, status: "syncing", errorMessage: undefined });
      await refreshQueueState();

      const headers = new Headers({ "Content-Type": "application/json" });
      if (token) headers.set("Authorization", `Bearer ${token}`);
      if (item.branchId) headers.set("x-branch-id", item.branchId);
      headers.set("x-idempotency-key", item.idempotencyKey);

      const res = await fetch(`${API_BASE}${item.path}`, {
        method: item.method,
        headers,
        body: item.body !== undefined ? JSON.stringify(item.body) : undefined,
        credentials: "include",
      });

      if (!res.ok) {
        let msg = `Sync failed (${res.status})`;
        try {
          const errJson = (await res.json()) as {
            error?: string;
            details?: Array<{ path: string; message: string }>;
          };
          if (errJson.details && errJson.details.length > 0) {
            const fields = errJson.details.map((d) => `${d.path || "field"}: ${d.message}`).join("; ");
            msg = `${errJson.error || "Validation error"} — ${fields}`;
          } else if (errJson.error) {
            msg = errJson.error;
          }
        } catch {
          // ignore
        }

        // Network/5xx should stop and retry later; 4xx validation errors mark item as failed
        if (res.status >= 500) {
          await updateQueuedMutation({ ...item, status: "pending", errorMessage: msg });
          break;
        }

        await updateQueuedMutation({ ...item, status: "failed", errorMessage: msg });
        failed++;
        continue;
      }

      await removeQueuedMutation(item.id);
      synced++;
    } catch {
      // Lost connection mid-sync
      await updateQueuedMutation({ ...item, status: "pending" });
      break;
    }
  }

  state.isSyncing = false;
  state.queue = await getQueuedMutations();
  if (synced > 0) {
    state.lastSyncedAt = Date.now();
    state.lastSyncSummary = `Synced ${synced} offline ${synced === 1 ? "change" : "changes"}`;
    window.dispatchEvent(new CustomEvent("medicore:synced", { detail: { synced, failed } }));
  }
  notify();
  return { synced, failed };
}

export async function retryQueuedItem(id: string) {
  const queue = await getQueuedMutations();
  const target = queue.find((q) => q.id === id);
  if (!target) return;
  await updateQueuedMutation({ ...target, status: "pending", errorMessage: undefined });
  await refreshQueueState();
  if (navigator.onLine) {
    await syncPendingMutations();
  }
}

export async function discardQueuedItem(id: string) {
  await removeQueuedMutation(id);
  await refreshQueueState();
}

let listenersInitialized = false;

export function initOfflineSyncListeners() {
  if (typeof window === "undefined" || listenersInitialized) return;
  listenersInitialized = true;

  refreshQueueState().then(() => {
    if (navigator.onLine) {
      syncPendingMutations();
    }
  });

  window.addEventListener("online", () => {
    state.isOnline = true;
    notify();
    syncPendingMutations();
  });

  window.addEventListener("offline", () => {
    state.isOnline = false;
    notify();
  });

  window.addEventListener("focus", () => {
    const nowOnline = navigator.onLine;
    if (nowOnline !== state.isOnline) {
      state.isOnline = nowOnline;
      notify();
    }
    if (nowOnline) {
      syncPendingMutations();
    }
  });

  // Fallback heartbeat every 5s so reconnecting even without an OS 'online' event still auto-syncs pending items
  setInterval(() => {
    const nowOnline = navigator.onLine;
    if (nowOnline !== state.isOnline) {
      state.isOnline = nowOnline;
      notify();
    }
    if (nowOnline && state.queue.some((q) => q.status === "pending")) {
      syncPendingMutations();
    }
  }, 5000);
}

export function useOfflineSync() {
  const [snap, setSnap] = useState<SyncState>({ ...state });

  useEffect(() => {
    listeners.add(setSnap);
    refreshQueueState();
    return () => {
      listeners.delete(setSnap);
    };
  }, []);

  return {
    ...snap,
    pendingCount: snap.queue.length,
    failedCount: snap.queue.filter((q) => q.status === "failed").length,
    syncNow: () => syncPendingMutations({ includeFailed: true }),
    retryItem: retryQueuedItem,
    discardItem: discardQueuedItem,
  };
}
