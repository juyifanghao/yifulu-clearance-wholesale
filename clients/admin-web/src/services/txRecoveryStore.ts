import { isRecord } from "./apiBoundary";

export interface TxRecoveryHandle {
  v: 2;
  userId: string;
  command: string;
  key: string;
  quoteId?: string;
  quoteExpiresAt?: string;
  fromCart?: boolean;
  summary?: string;
  createdAt: number;
}

export interface SaveTxHandleInput {
  userId: string;
  command: string;
  key: string;
  quoteId?: string;
  quoteExpiresAt?: string;
  fromCart?: boolean;
  summary?: string;
  createdAt?: number;
}

export interface CommandReceiptResult {
  status: "COMMITTED" | "NOT_FOUND";
  command: string;
  idempotencyKey: string;
  resultId: string | null;
  resultType: string | null;
  resultState: string | null;
  committedAt: string | null;
  serverNow: string;
  quoteStatus: "ACTIVE" | "EXPIRED_UNCLAIMED" | "CLAIMED" | "UNKNOWN" | null;
}

export type ReconcileCheckoutOutcome<TOrder> =
  | { outcome: "COMMITTED"; order: TOrder; receipt: CommandReceiptResult }
  | { outcome: "EXPIRED_UNCLAIMED"; receipt: CommandReceiptResult }
  | { outcome: "CLAIMED_OTHER"; receipt: CommandReceiptResult }
  | { outcome: "ACTIVE_UNCOMMITTED"; handle: TxRecoveryHandle; receipt: CommandReceiptResult }
  | { outcome: "NOT_FOUND_UNCOMMITTED"; handle: TxRecoveryHandle; receipt: CommandReceiptResult }
  | { outcome: "UNKNOWN"; handle: TxRecoveryHandle; error?: unknown };

const STORAGE_PREFIX = "yifulu.market.txHandle.v2.";
const LEGACY_V1_PREFIX = "yifulu.market.pendingCheckout.v1.";
const CHANGE_EVENT = "market-tx-handles-changed";

// Memory fallback is used ONLY when localStorage is unavailable or throws SecurityError/QuotaExceededError.
const memoryFallback = new Map<string, TxRecoveryHandle>();

function fnvHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100);
}

function userPrefix(userId: string): string {
  return `${STORAGE_PREFIX}${fnvHash(userId)}.`;
}

function handleStorageKey(userId: string, key: string): string {
  return `${userPrefix(userId)}${sanitizeSegment(key)}`;
}

function sanitizeHandle(input: SaveTxHandleInput): TxRecoveryHandle | null {
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  const command = typeof input.command === "string" ? input.command.trim() : "";
  const key = typeof input.key === "string" ? input.key.trim() : "";
  if (!userId || !command || !key) return null;

  const clean: TxRecoveryHandle = {
    v: 2,
    userId,
    command,
    key,
    createdAt: typeof input.createdAt === "number" && Number.isFinite(input.createdAt) ? input.createdAt : Date.now(),
  };
  if (typeof input.quoteId === "string" && input.quoteId.trim()) {
    clean.quoteId = input.quoteId.trim().slice(0, 100);
  }
  if (typeof input.quoteExpiresAt === "string" && input.quoteExpiresAt.trim()) {
    clean.quoteExpiresAt = input.quoteExpiresAt.trim().slice(0, 64);
  }
  if (typeof input.fromCart === "boolean") {
    clean.fromCart = input.fromCart;
  }
  if (typeof input.summary === "string" && input.summary.trim()) {
    clean.summary = input.summary.trim().slice(0, 48);
  }
  return clean;
}

function parseHandle(raw: string | null, expectedUserId: string): TxRecoveryHandle | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.v !== 2) return null;
    if (parsed.userId !== expectedUserId) return null;
    return sanitizeHandle({
      userId: String(parsed.userId ?? ""),
      command: String(parsed.command ?? ""),
      key: String(parsed.key ?? ""),
      quoteId: typeof parsed.quoteId === "string" ? parsed.quoteId : undefined,
      quoteExpiresAt: typeof parsed.quoteExpiresAt === "string" ? parsed.quoteExpiresAt : undefined,
      fromCart: typeof parsed.fromCart === "boolean" ? parsed.fromCart : undefined,
      summary: typeof parsed.summary === "string" ? parsed.summary : undefined,
      createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : undefined,
    });
  } catch {
    return null;
  }
}

function getLocalStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function emitHandlesChanged(userId: string): void {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { userId } }));
  }
}

function migrateLegacySessionCheckoutV1(userId: string): void {
  if (!userId || typeof sessionStorage === "undefined") return;
  const legacyKey = `${LEGACY_V1_PREFIX}${userId}`;
  try {
    const raw = sessionStorage.getItem(legacyKey);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    sessionStorage.removeItem(legacyKey);
    if (!isRecord(parsed)) return;
    const key =
      typeof parsed.idempotencyKey === "string"
        ? parsed.idempotencyKey.trim()
        : typeof parsed.key === "string"
          ? parsed.key.trim()
          : "";
    const quoteId = typeof parsed.quoteId === "string" ? parsed.quoteId.trim() : "";
    if (!key || !quoteId) return;
    saveTxHandle({
      userId,
      command: "order.place",
      key,
      quoteId,
      quoteExpiresAt: typeof parsed.quoteExpiresAt === "string" ? parsed.quoteExpiresAt : undefined,
      fromCart: typeof parsed.fromCart === "boolean" ? parsed.fromCart : undefined,
      createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : Date.now(),
    });
  } catch {
    // Never block reads if legacy sessionStorage is inaccessible or corrupt
  }
}

export function generateTxKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function saveTxHandle(input: SaveTxHandleInput): TxRecoveryHandle | null {
  const clean = sanitizeHandle(input);
  if (!clean) return null;
  const sKey = handleStorageKey(clean.userId, clean.key);
  const storage = getLocalStorage();
  if (storage) {
    try {
      storage.setItem(sKey, JSON.stringify(clean));
      memoryFallback.delete(sKey);
      emitHandlesChanged(clean.userId);
      return clean;
    } catch {
      // Storage blocked or quota exceeded -> fall back to in-memory map for this key only
    }
  }
  memoryFallback.set(sKey, clean);
  emitHandlesChanged(clean.userId);
  return clean;
}

/**
 * Compare-And-Swap style per-key removal: deletes ONLY the specified (userId, key) entry
 * and never overwrites or removes handles belonging to other tabs or commands.
 */
export function removeTxHandle(userId: string, key: string): void {
  const cleanUser = userId.trim();
  const cleanKey = key.trim();
  if (!cleanUser || !cleanKey) return;
  const sKey = handleStorageKey(cleanUser, cleanKey);
  memoryFallback.delete(sKey);
  const storage = getLocalStorage();
  if (storage) {
    try {
      storage.removeItem(sKey);
    } catch {
      // Ignore storage removal errors
    }
  }
  emitHandlesChanged(cleanUser);
}

/**
 * Lists all active recovery handles for userId.
 * Disk (localStorage) is authoritative when readable — never merges stale deleted entries back from memory.
 */
export function listTxHandles(userId: string, command?: string): TxRecoveryHandle[] {
  const cleanUser = userId.trim();
  if (!cleanUser) return [];
  migrateLegacySessionCheckoutV1(cleanUser);

  const prefix = userPrefix(cleanUser);
  const found = new Map<string, TxRecoveryHandle>();
  const storage = getLocalStorage();
  let diskReadable = false;

  if (storage) {
    try {
      const len = storage.length;
      diskReadable = true;
      for (let i = 0; i < len; i += 1) {
        const k = storage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const parsed = parseHandle(storage.getItem(k), cleanUser);
        if (parsed && (!command || parsed.command === command)) {
          found.set(parsed.key, parsed);
        }
      }
    } catch {
      diskReadable = false;
    }
  }

  // Only include memoryFallback entries when disk is unreadable OR for keys that failed disk write
  for (const [k, handle] of memoryFallback.entries()) {
    if (!k.startsWith(prefix)) continue;
    if (diskReadable && found.has(handle.key)) continue;
    if (!command || handle.command === command) {
      found.set(handle.key, handle);
    }
  }

  return Array.from(found.values()).sort((a, b) => b.createdAt - a.createdAt);
}

export function readPendingCheckoutHandle(userId: string | null | undefined): TxRecoveryHandle | null {
  if (!userId) return null;
  return listTxHandles(userId, "order.place")[0] ?? null;
}

export function subscribeTxHandles(userId: string | null | undefined, onChange: () => void): () => void {
  if (!userId || typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return () => {};
  }
  const prefix = userPrefix(userId);
  const handleStorageEvent = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith(prefix)) {
      onChange();
    }
  };
  const handleCustomEvent = (event: Event) => {
    const detail =
      event instanceof CustomEvent && isRecord(event.detail)
        ? event.detail
        : null;
    const targetUserId = typeof detail?.userId === "string" ? detail.userId : "";
    if (!targetUserId || targetUserId === userId) {
      onChange();
    }
  };
  window.addEventListener("storage", handleStorageEvent);
  window.addEventListener(CHANGE_EVENT, handleCustomEvent);
  return () => {
    window.removeEventListener("storage", handleStorageEvent);
    window.removeEventListener(CHANGE_EVENT, handleCustomEvent);
  };
}

/**
 * Authoritative read-only reconciliation for a pending order.place handle via GET /api/command-receipts.
 * Never executes a write command during check; clears the handle ONLY upon server proof.
 */
export async function reconcilePendingCheckoutHandle<TOrder>(
  userId: string,
  handle: TxRecoveryHandle,
  deps: {
    queryCommandReceipt: (command: string, key: string, quoteId?: string) => Promise<CommandReceiptResult>;
    loadOrderDetail: (orderId: string) => Promise<TOrder | null>;
  },
): Promise<ReconcileCheckoutOutcome<TOrder>> {
  try {
    const receipt = await deps.queryCommandReceipt(handle.command, handle.key, handle.quoteId);
    if (receipt.status === "COMMITTED" && receipt.resultId) {
      const order = await deps.loadOrderDetail(receipt.resultId);
      if (order) {
        removeTxHandle(userId, handle.key);
        return { outcome: "COMMITTED", order, receipt };
      }
      return { outcome: "UNKNOWN", handle };
    }
    if (receipt.status === "NOT_FOUND" && receipt.quoteStatus === "EXPIRED_UNCLAIMED") {
      removeTxHandle(userId, handle.key);
      return { outcome: "EXPIRED_UNCLAIMED", receipt };
    }
    if (receipt.status === "NOT_FOUND" && receipt.quoteStatus === "CLAIMED") {
      removeTxHandle(userId, handle.key);
      return { outcome: "CLAIMED_OTHER", receipt };
    }
    if (receipt.status === "NOT_FOUND" && receipt.quoteStatus === "ACTIVE") {
      return { outcome: "ACTIVE_UNCOMMITTED", handle, receipt };
    }
    if (receipt.status === "NOT_FOUND") {
      return { outcome: "NOT_FOUND_UNCOMMITTED", handle, receipt };
    }
    return { outcome: "UNKNOWN", handle };
  } catch (error) {
    return { outcome: "UNKNOWN", handle, error };
  }
}
