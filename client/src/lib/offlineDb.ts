const DB_NAME = "medicore_erp_offline";
const DB_VERSION = 1;
const CACHE_STORE = "apiCache";
const QUEUE_STORE = "syncQueue";

export interface QueuedMutation {
  id: string;
  idempotencyKey: string;
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body: unknown;
  branchId: string | null;
  label: string;
  createdAt: number;
  status: "pending" | "syncing" | "failed";
  errorMessage?: string;
}

interface CacheEntry {
  key: string;
  path: string;
  branchId: string | null;
  data: unknown;
  updatedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CACHE_STORE)) {
        db.createObjectStore(CACHE_STORE, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        const store = db.createObjectStore(QUEUE_STORE, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function cacheKey(path: string, branchId: string | null): string {
  return `${branchId || "ALL"}::${path}`;
}

export async function putApiCache(
  path: string,
  branchId: string | null,
  data: unknown
): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(CACHE_STORE, "readwrite");
    const entry: CacheEntry = {
      key: cacheKey(path, branchId),
      path,
      branchId,
      data,
      updatedAt: Date.now(),
    };
    tx.objectStore(CACHE_STORE).put(entry);
    await new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch {
    // ignore cache write issues
  }
}

export async function getApiCache<T = unknown>(
  path: string,
  branchId: string | null
): Promise<T | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(CACHE_STORE, "readonly");
    const req = tx.objectStore(CACHE_STORE).get(cacheKey(path, branchId));
    const entry = await new Promise<CacheEntry | undefined>((res, rej) => {
      req.onsuccess = () => res(req.result as CacheEntry | undefined);
      req.onerror = () => rej(req.error);
    });
    return entry ? (entry.data as T) : null;
  } catch {
    return null;
  }
}

export async function getAllCacheEntries(): Promise<CacheEntry[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(CACHE_STORE, "readonly");
    const req = tx.objectStore(CACHE_STORE).getAll();
    return await new Promise<CacheEntry[]>((res, rej) => {
      req.onsuccess = () => res((req.result as CacheEntry[]) || []);
      req.onerror = () => rej(req.error);
    });
  } catch {
    return [];
  }
}

export async function enqueueMutation(item: QueuedMutation): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(QUEUE_STORE, "readwrite");
  tx.objectStore(QUEUE_STORE).put(item);
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function getQueuedMutations(): Promise<QueuedMutation[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(QUEUE_STORE, "readonly");
    const req = tx.objectStore(QUEUE_STORE).getAll();
    const rows = await new Promise<QueuedMutation[]>((res, rej) => {
      req.onsuccess = () => res((req.result as QueuedMutation[]) || []);
      req.onerror = () => rej(req.error);
    });
    return rows.sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function updateQueuedMutation(item: QueuedMutation): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(QUEUE_STORE, "readwrite");
  tx.objectStore(QUEUE_STORE).put(item);
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function removeQueuedMutation(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(QUEUE_STORE, "readwrite");
  tx.objectStore(QUEUE_STORE).delete(id);
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function clearApiCache(): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(CACHE_STORE, "readwrite");
    tx.objectStore(CACHE_STORE).clear();
  } catch {
    // ignore
  }
}

// Offline POS search fallback from cached base /pos/search results
export async function offlinePosSearchFallback(
  path: string,
  branchId: string | null
): Promise<unknown | null> {
  const url = new URL(path, "http://local");
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  const targetBranch = url.searchParams.get("branchId") || branchId;

  const entries = await getAllCacheEntries();
  const posBase = entries.find(
    (e) =>
      e.path.startsWith("/pos/search") &&
      (e.path.includes("q=&") || e.path.endsWith("q=")) &&
      (!targetBranch || e.path.includes(`branchId=${targetBranch}`))
  );

  if (!posBase || typeof posBase.data !== "object" || posBase.data === null) {
    return null;
  }

  const data = posBase.data as {
    items: Array<{
      name: string;
      genericName: string;
      medicineCode: string;
      rackLocation?: string;
      barcode?: string | null;
    }>;
    racks?: string[];
    branchId: string;
  };

  if (!q) return data;
  const norm = (s: string | null | undefined) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const normQ = norm(q);
  const tokens = (q.match(/[a-zA-Z]+|\d+/g) || [q]).map(norm).filter(Boolean);

  return {
    branchId: data.branchId,
    racks: data.racks,
    items: data.items.filter((i) => {
      const hay = norm(`${i.name} ${i.genericName} ${i.medicineCode} ${i.rackLocation || ""} ${i.barcode || ""}`);
      return hay.includes(normQ) || (tokens.length > 0 && tokens.every((t) => hay.includes(t)));
    }),
  };
}
