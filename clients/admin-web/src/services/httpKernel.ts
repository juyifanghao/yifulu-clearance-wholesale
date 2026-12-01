import {
  expireSessionIfCurrent,
  isSessionCurrent,
  registerSessionGuardResetListener,
  sessionScopeOf,
  snapshotSession,
  type SessionSnapshot,
} from "./sessionGuard";

export const DEFAULT_PENDING_COMMAND_TTL_MS = 30 * 60 * 1000;
/** Aligns high-stakes financial/order recovery window with backend Session TTL (8h) and permanent CommandReceipt. */
export const HIGH_STAKES_COMMAND_TTL_MS = 8 * 60 * 60 * 1000;

const PENDING_STORAGE_PREFIX = "yifulu.market.pendingCommands.v1.";
const MAX_PENDING_ENTRIES = 120;

const HIGH_STAKES_COMMANDS = new Set<string>([
  "order.place",
  "payment.create",
  "payment.voucher",
  "payment.verifyBank",
  "payment.rejectBank",
  "refund.request",
  "refund.approve",
  "refund.reject",
  "wechat.refundAbnormalResolve",
  "aftersales.open",
  "aftersales.review",
  "aftersales.inspect",
  "invoice.request",
  "invoice.issue",
  "invoice.redFlush",
  "shipment.create",
  "shipment.receive",
  "pickup.verify",
  "dispatch.quantity",
  "settlement.generate",
  "settlement.payout",
  "commission.settle",
  "waybill.issue",
]);

const RECEIPT_ID_REQUIRED_COMMANDS = new Set<string>([
  "order.place",
  "payment.create",
  "refund.request",
  "wechat.refundAbnormalResolve",
  "aftersales.open",
  "invoice.request",
  "shipment.create",
]);

/**
 * Only these 409 error codes are explicitly rolled back by backend domain guards
 * before any CommandReceipt is recorded. All other 409 codes (such as
 * IDEMPOTENCY_CONFLICT, VERSION_CONFLICT, UNIQUE_CLAIM_CONFLICT, DUPLICATE_KEY)
 * are fail-closed treated as UNKNOWN so the idempotency key is never discarded.
 */
const DEFINITE_NON_COMMIT_409_CODES = new Set<string>([
  "OUT_OF_STOCK",
  "CHECKOUT_CHANGED_REPREVIEW",
  "CONTENT_VERSION_CONFLICT",
  "ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
  "LAST_ADMIN_CANNOT_BE_REMOVED",
  "MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
]);

export interface KernelError extends Error {
  code?: string;
  status?: number;
  requestId?: string;
  hasStructuredCode?: boolean;
  staleSession?: boolean;
  outcomeUnknown?: boolean;
}

export class StaleSessionError extends Error implements KernelError {
  code = "STALE_SESSION";
  staleSession = true;
  outcomeUnknown = false;
  status?: number;

  constructor(status?: number) {
    super("会话已切换或退出，已丢弃旧会话响应");
    this.name = "StaleSessionError";
    this.status = status;
  }
}

export class MalformedResponseError extends Error implements KernelError {
  code = "MALFORMED_RESPONSE";
  outcomeUnknown = true;
  hasStructuredCode = false;
  status?: number;

  constructor(status?: number, detail?: string) {
    super(
      detail ||
        "服务端响应内容异常或不完整，当前操作结果未知，请勿重复提交并刷新核对记录",
    );
    this.name = "MalformedResponseError";
    this.status = status;
  }
}

export function isStaleSessionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { staleSession?: unknown; code?: unknown; name?: unknown };
  return (
    candidate.staleSession === true ||
    candidate.code === "STALE_SESSION" ||
    candidate.name === "StaleSessionError"
  );
}

export interface CommandFailureClassification {
  outcome: "DEFINITE_NON_COMMIT" | "UNKNOWN" | "STALE_SESSION";
  shouldReleaseKey: boolean;
}

/**
 * Fail-closed classification of write command errors.
 * Never deletes a pending idempotency key unless the backend returned a
 * structured JSON error proving the original write did not commit.
 */
export function classifyCommandFailure(
  error: unknown,
  options: { isRecoveryReplay?: boolean } = {},
): CommandFailureClassification {
  if (isStaleSessionError(error)) {
    return { outcome: "STALE_SESSION", shouldReleaseKey: false };
  }
  if (!error || typeof error !== "object") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  const err = error as KernelError & { name?: string };
  if (err.outcomeUnknown === true || err.code === "MALFORMED_RESPONSE") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (err.name === "AbortError" || err.code === "ERR_CANCELED") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  const status = err.status;
  if (typeof status !== "number") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (status === 401 || status === 408 || status === 429 || status >= 500) {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  const code = typeof err.code === "string" ? err.code.trim() : "";
  const structured = err.hasStructuredCode === true && code.length > 0;
  if (!structured) {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (status === 409) {
    if (DEFINITE_NON_COMMIT_409_CODES.has(code)) {
      return { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
    }
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (status === 403) {
    if (options.isRecoveryReplay) {
      return { outcome: "UNKNOWN", shouldReleaseKey: false };
    }
    return { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
  }
  if (status === 400 || status === 404 || status === 422) {
    return { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
  }
  return { outcome: "UNKNOWN", shouldReleaseKey: false };
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

interface PendingCommandEntry {
  key: string;
  commandName: string;
  createdAt: number;
  expiresAt: number;
}

const memoryPendingByScope = new Map<string, Map<string, PendingCommandEntry>>();

function storageKeyForScope(scope: string): string {
  return `${PENDING_STORAGE_PREFIX}${scope}`;
}

export function pendingTtlForCommand(commandName: string): number {
  return HIGH_STAKES_COMMANDS.has(commandName)
    ? HIGH_STAKES_COMMAND_TTL_MS
    : DEFAULT_PENDING_COMMAND_TTL_MS;
}

function loadPendingScopeMap(scope: string): Map<string, PendingCommandEntry> {
  const now = Date.now();
  let map = memoryPendingByScope.get(scope);
  if (typeof sessionStorage !== "undefined") {
    try {
      const raw = sessionStorage.getItem(storageKeyForScope(scope));
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, PendingCommandEntry>;
        const hydrated = new Map<string, PendingCommandEntry>();
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          for (const [fp, entry] of Object.entries(parsed)) {
            if (
              entry &&
              typeof entry.key === "string" &&
              entry.key.length > 0 &&
              typeof entry.expiresAt === "number" &&
              entry.expiresAt > now
            ) {
              hydrated.set(fp, entry);
            }
          }
        }
        map = hydrated;
        memoryPendingByScope.set(scope, hydrated);
      }
    } catch {
      // Ignore malformed storage and rely on in-memory map
    }
  }
  if (!map) {
    map = new Map<string, PendingCommandEntry>();
    memoryPendingByScope.set(scope, map);
  }
  for (const [fp, entry] of map.entries()) {
    if (entry.expiresAt <= now) {
      map.delete(fp);
    }
  }
  return map;
}

function savePendingScopeMap(
  scope: string,
  map: Map<string, PendingCommandEntry>,
): void {
  while (map.size > MAX_PENDING_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
  memoryPendingByScope.set(scope, map);
  if (typeof sessionStorage !== "undefined") {
    try {
      if (map.size === 0) {
        sessionStorage.removeItem(storageKeyForScope(scope));
      } else {
        const obj: Record<string, PendingCommandEntry> = {};
        for (const [fp, entry] of map.entries()) {
          obj[fp] = entry;
        }
        sessionStorage.setItem(storageKeyForScope(scope), JSON.stringify(obj));
      }
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function clearPendingScope(scope: string): void {
  memoryPendingByScope.delete(scope);
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.removeItem(storageKeyForScope(scope));
    } catch {
      // Ignore storage errors
    }
  }
}

registerSessionGuardResetListener((previousScope) => {
  if (previousScope && previousScope !== "anon") {
    clearPendingScope(previousScope);
  }
});

export function acquirePendingCommandKey(
  scope: string,
  commandName: string,
  fingerprint: string,
): string {
  const map = loadPendingScopeMap(scope);
  const existing = map.get(fingerprint);
  if (existing && existing.expiresAt > Date.now()) {
    return existing.key;
  }
  const now = Date.now();
  const key = generateIdempotencyKey();
  map.set(fingerprint, {
    key,
    commandName,
    createdAt: now,
    expiresAt: now + pendingTtlForCommand(commandName),
  });
  savePendingScopeMap(scope, map);
  return key;
}

export function releasePendingCommandKey(
  scope: string,
  fingerprint: string,
  expectedKey: string,
): void {
  const map = loadPendingScopeMap(scope);
  const existing = map.get(fingerprint);
  if (!existing || existing.key !== expectedKey) {
    return;
  }
  map.delete(fingerprint);
  savePendingScopeMap(scope, map);
}

export interface JsonRequestOptions {
  baseUrl: string;
  path: string;
  init?: RequestInit;
  formatError?: (info: {
    status: number;
    code: string;
    rawMessage: string;
    hasStructuredCode: boolean;
  }) => string;
  allowStatus503Health?: boolean;
  validateData?: (data: unknown) => boolean;
}

export async function executeJsonRequest<T>(
  options: JsonRequestOptions,
): Promise<T> {
  const init = options.init ?? {};
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const sessionSnap: SessionSnapshot = snapshotSession();
  const explicitAuth = headers.has("Authorization");
  if (sessionSnap.token && !explicitAuth) {
    headers.set("Authorization", `Bearer ${sessionSnap.token}`);
  }

  let response: Response;
  try {
    response = await fetch(`${options.baseUrl}${options.path}`, {
      ...init,
      headers,
      credentials: "include",
    });
  } catch (networkErr) {
    if (!explicitAuth && sessionSnap.token && !isSessionCurrent(sessionSnap)) {
      throw new StaleSessionError();
    }
    if (networkErr && typeof networkErr === "object") {
      const typed = networkErr as KernelError;
      if (typed.name !== "AbortError") {
        typed.outcomeUnknown = true;
      }
    }
    throw networkErr;
  }

  if (!explicitAuth && sessionSnap.token && !isSessionCurrent(sessionSnap)) {
    throw new StaleSessionError(response.status);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  let rawText = "";
  try {
    rawText = await response.text();
  } catch {
    if (!explicitAuth && sessionSnap.token && !isSessionCurrent(sessionSnap)) {
      throw new StaleSessionError(response.status);
    }
    throw new MalformedResponseError(response.status);
  }

  if (!explicitAuth && sessionSnap.token && !isSessionCurrent(sessionSnap)) {
    throw new StaleSessionError(response.status);
  }

  let parsed: Record<string, unknown> | null = null;
  let validJson = false;
  if (rawText.trim().length > 0) {
    try {
      const candidate = JSON.parse(rawText);
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
        validJson = true;
      }
    } catch {
      validJson = false;
    }
  }

  if (
    options.allowStatus503Health &&
    response.status === 503 &&
    validJson &&
    parsed &&
    parsed.data &&
    typeof parsed.data === "object" &&
    typeof (parsed.data as { status?: unknown }).status === "string"
  ) {
    return parsed.data as T;
  }

  if (!response.ok) {
    if (response.status === 401 && !explicitAuth) {
      expireSessionIfCurrent(sessionSnap);
    }
    const rawCode = validJson && typeof parsed?.code === "string" ? parsed.code.trim() : "";
    const hasStructuredCode = validJson && rawCode.length > 0;
    const rawMessage =
      validJson && typeof parsed?.message === "string" && parsed.message !== rawCode
        ? parsed.message
        : "";
    const requestId =
      validJson && typeof parsed?.requestId === "string" ? parsed.requestId : "";
    const fallbackMessage =
      rawMessage || rawCode || `请求失败（${response.status}）`;
    const message = options.formatError
      ? options.formatError({
          status: response.status,
          code: rawCode,
          rawMessage,
          hasStructuredCode,
        })
      : fallbackMessage;
    const error = new Error(message) as KernelError;
    error.code = rawCode || (response.status === 429 ? "RATE_LIMITED" : "");
    error.status = response.status;
    error.requestId = requestId;
    error.hasStructuredCode = hasStructuredCode;
    const classified = classifyCommandFailure(error);
    error.outcomeUnknown = classified.outcome === "UNKNOWN";
    throw error;
  }

  if (
    !validJson ||
    !parsed ||
    parsed.ok === false ||
    !Object.prototype.hasOwnProperty.call(parsed, "data") ||
    parsed.data === undefined
  ) {
    throw new MalformedResponseError(response.status);
  }

  if (options.validateData && !options.validateData(parsed.data)) {
    throw new MalformedResponseError(response.status);
  }

  return parsed.data as T;
}

export interface IdempotentPostOptions {
  baseUrl: string;
  path: string;
  commandName: string;
  serializedBody: string;
  explicitKey?: string;
  isRecoveryReplay?: boolean;
  formatError?: JsonRequestOptions["formatError"];
  validateData?: JsonRequestOptions["validateData"];
}

export async function executeIdempotentPost<T>(
  options: IdempotentPostOptions,
): Promise<T> {
  const sessionSnap = snapshotSession();
  const scope = sessionScopeOf(sessionSnap.token);
  const fingerprint = `${options.commandName}:${options.serializedBody}`;
  const trimmedExplicit = options.explicitKey?.trim();
  const idempotencyKey =
    trimmedExplicit ||
    acquirePendingCommandKey(scope, options.commandName, fingerprint);

  const requireReceiptId = RECEIPT_ID_REQUIRED_COMMANDS.has(options.commandName);
  const validateData: JsonRequestOptions["validateData"] = (data) => {
    if (requireReceiptId) {
      if (
        !data ||
        typeof data !== "object" ||
        typeof (data as { id?: unknown }).id !== "string" ||
        ((data as { id: string }).id.trim().length === 0)
      ) {
        return false;
      }
    }
    return options.validateData ? options.validateData(data) : true;
  };

  try {
    const result = await executeJsonRequest<T>({
      baseUrl: options.baseUrl,
      path: options.path,
      init: {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: options.serializedBody,
      },
      formatError: options.formatError,
      validateData,
    });
    if (!trimmedExplicit && isSessionCurrent(sessionSnap)) {
      releasePendingCommandKey(scope, fingerprint, idempotencyKey);
    }
    return result;
  } catch (err) {
    const classified = classifyCommandFailure(err, {
      isRecoveryReplay: options.isRecoveryReplay,
    });
    if (
      !trimmedExplicit &&
      classified.shouldReleaseKey &&
      isSessionCurrent(sessionSnap)
    ) {
      releasePendingCommandKey(scope, fingerprint, idempotencyKey);
    }
    throw err;
  }
}
