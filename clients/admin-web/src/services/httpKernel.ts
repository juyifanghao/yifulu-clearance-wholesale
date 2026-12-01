import {
  expireSessionIfCurrent,
  isSessionCurrent,
  registerSessionGuardResetListener,
  sessionScopeOf,
  snapshotSession,
  transactionScopeOf,
  type SessionSnapshot,
} from "./sessionGuard";

export const DEFAULT_PENDING_COMMAND_TTL_MS = 30 * 60 * 1000;
/**
 * Advisory recovery window aligned with backend Session TTL (8h).
 * Backend CommandReceipt is PERMANENT in storage, so high-stakes UNKNOWN
 * records are NEVER silently deleted after 8h — they are marked staleWarning
 * and remain locked/recoverable until the server proves COMMITTED or REJECTED.
 */
export const HIGH_STAKES_COMMAND_TTL_MS = 8 * 60 * 60 * 1000;

const LOW_STAKES_STORAGE_PREFIX = "yifulu.market.pendingCommands.v1.";
const HIGH_STAKES_STORAGE_PREFIX = "yifulu.market.pendingTx.v1.";
const MAX_LOW_STAKES_ENTRIES = 120;
const MAX_HIGH_STAKES_ENTRIES = 120;

const setOf = (words: string): Set<string> => new Set(words.split(" "));

export const HIGH_STAKES_COMMANDS = setOf(
  "order.place payment.create payment.voucher payment.verifyBank payment.rejectBank " +
    "refund.request refund.approve refund.reject wechat.refundAbnormalResolve " +
    "aftersales.open aftersales.review aftersales.inspect invoice.request invoice.issue " +
    "invoice.redFlush shipment.create shipment.receive pickup.verify dispatch.quantity " +
    "settlement.generate settlement.payout commission.settle waybill.issue",
);

const RECEIPT_ID_REQUIRED_COMMANDS = setOf(
  "order.place payment.create refund.request wechat.refundAbnormalResolve " +
    "aftersales.open invoice.request shipment.create",
);

/** Codes that can NEVER prove non-commit regardless of HTTP status or attempt number. */
const ALWAYS_UNKNOWN_CODES = setOf(
  "IDEMPOTENCY_CONFLICT IDEMPOTENCY_TYPE_CONFLICT VERSION_CONFLICT UNIQUE_CLAIM_CONFLICT " +
    "DUPLICATE_KEY DATABASE_RETRYABLE_CONFLICT DB_LOCK_TIMEOUT INTERNAL_ERROR RATE_LIMITED " +
    "UNAUTHORIZED REQUEST_TIMEOUT TEMPORARY_UNAVAILABLE MALFORMED_RESPONSE",
);

/**
 * Codes thrown in HTTP Stage-0 or inside CaseSupport.authorizedReplay guard.accept(tx)
 * EVEN WHEN a committed CommandReceipt ALREADY EXISTS.
 * Fresh initial submit -> DEFINITE_NON_COMMIT; ANY recovery replay -> STRICTLY UNKNOWN.
 */
const PRE_RECEIPT_GUARD_422_CODES = setOf(
  "SCENE_NOT_ENABLED SELLER_TYPE_NOT_ENABLED MERCHANT_NOT_ACTIVE INVALID_MERCHANT_STATE " +
    "CATEGORY_NOT_ALLOWED QUOTE_NOT_OWNED INVALID_IDEMPOTENCY_KEY MISSING_IDEMPOTENCY_KEY " +
    "INVALID_CREDENTIALS INVALID_REQUEST INVALID_INSTANT INVALID_JSON",
);

/** 409 codes explicitly rolled back inside action.apply(tx) ONLY when no CommandReceipt exists. */
const ACTION_PROVEN_NON_COMMIT_409_CODES = setOf(
  "OUT_OF_STOCK CHECKOUT_CHANGED_REPREVIEW CONTENT_VERSION_CONFLICT " +
    "ACCOUNT_HAS_ACTIVE_OBLIGATIONS LAST_ADMIN_CANNOT_BE_REMOVED " +
    "MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
);

/**
 * Non-INVALID_/MISSING_ 422 domain rejection codes verified against market-case action.apply(tx).
 * (INVALID_* and MISSING_* outside PRE_RECEIPT_GUARD_422_CODES are matched by isActionProvenFieldError.)
 */
const ACTION_PROVEN_NON_COMMIT_422_CODES = setOf(
  "CHECKOUT_QUOTE_EXPIRED QUOTE_EXPIRED_OR_UNAVAILABLE QUOTE_ALREADY_USED QUOTE_SCOPE_MISMATCH " +
    "NEGOTIATION_DISABLED WHOLESALE_QUOTATION_NOT_SUPPORTED QUOTE_BELOW_MIN_UNIT_PRICE " +
    "CLEARANCE_DIRECT_BUY_ONLY LISTING_EXPIRED LISTING_NOT_PUBLISHED LOT_ALREADY_SOLD " +
    "BELOW_MINIMUM MIXED_THRESHOLD_NOT_MET MIXED_GROUP_MISMATCH ONE_MERCHANT_PER_ORDER " +
    "ONE_SCENE_PER_ORDER ONE_CLEARANCE_LOT_PER_ORDER TAKE_ALL_REQUIRES_ONE_LOT " +
    "DUPLICATE_SELECTION DELIVERY_NOT_SUPPORTED DROPSHIP_PICKUP_NOT_SUPPORTED " +
    "PICKUP_POINT_REQUIRED PICKUP_POINT_DISABLED PICKUP_POINT_NOT_FOUND " +
    "PICKUP_POINT_MERCHANT_MISMATCH PICKUP_POINT_MISMATCH ORDER_NOT_PAYABLE ORDER_NOT_PAID " +
    "ORDER_ALREADY_PAID ORDER_NOT_CANCELLABLE PAYMENT_CHANNEL_ALREADY_SELECTED " +
    "BANK_CHANNEL_DISABLED BANK_SELF_OPERATED_ONLY BANK_PAYMENT_NOT_PENDING " +
    "TEST_CHANNEL_DISABLED WRONG_EVIDENCE_PURPOSE EVIDENCE_REQUIRED EMPTY_REFUND " +
    "AFTERSALES_CANNOT_WITHDRAW AFTERSALES_NOT_APPROVED DISPUTE_WINDOW_EXPIRED " +
    "REFUND_QUANTITY_EXCEEDED REFUND_AMOUNT_EXCEEDED RETURN_QUANTITY_EXCEEDS_RECEIPT " +
    "NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER " +
    "FREIGHT_ALREADY_REFUNDED AFTERSALES_BLOCKS_NEW_SHIPMENT AFTERSALES_BLOCKS_HANDOVER " +
    "REFUND_CANCEL_STATE_CONFLICT REFUND_APPROVAL_REQUIRED REFUND_NOT_REQUESTED " +
    "INVOICE_SELF_OPERATED_ONLY ORDER_NOT_INVOICABLE REFUND_IN_PROGRESS_BLOCKS_INVOICE " +
    "INVOICE_AMOUNT_INVALID INVOICE_AMOUNT_STALE INVOICE_PROFILE_DELETED " +
    "SPECIAL_INVOICE_REQUIRES_ENTERPRISE SPECIAL_INVOICE_FIELDS_REQUIRED " +
    "INVOICE_ALREADY_ISSUED INVOICE_ALREADY_EXISTS RED_FLUSH_INVOICE_NO_DUPLICATE " +
    "PICKUP_CODE_EXPIRED PICKUP_CODE_UNAVAILABLE PICKUP_ALREADY_USED_OR_UNAVAILABLE " +
    "PICKUP_REQUIRES_HANDOVER TRACKING_CORRECTION_LIMIT_REACHED APPOINTMENT_ALREADY_REPLIED " +
    "HISTORICAL_SHIPMENT_REVIEW_REQUIRED HISTORICAL_REFUND_SOURCE_REQUIRED " +
    "HISTORICAL_REFUND_TARGET_UNRESOLVED REFUND_SHIPMENT_REQUIRED AFTERSALES_POOL_REQUIRED " +
    "LEGACY_FULFILLMENT_REVIEW_REQUIRED LEGACY_STOCK_REVIEW_REQUIRED CART_LIMIT " +
    "FILE_SIZE_LIMIT UNSUPPORTED_FILE_TYPE STATEMENT_ROW_OUT_OF_WINDOW STATEMENT_ROW_LIMIT " +
    "STATEMENT_AMOUNT_INVALID DUPLICATE_STATEMENT_ROW STATEMENT_CHANNEL_MISMATCH " +
    "STATEMENT_PAYEE_MISMATCH",
);

function isActionProvenFieldError(code: string): boolean {
  if (PRE_RECEIPT_GUARD_422_CODES.has(code)) return false;
  return code.startsWith("INVALID_") || code.startsWith("MISSING_");
}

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

export class PendingTxCapacityError extends Error implements KernelError {
  code = "PENDING_TX_CAPACITY_EXCEEDED";
  outcomeUnknown = false;
  hasStructuredCode = false;

  constructor() {
    super("存在过多未确认的高危交易记录，请先核对并恢复已有交易后再发起新操作");
    this.name = "PendingTxCapacityError";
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
 * Code-driven, fail-closed classification of write command errors grounded in
 * backend CaseSupport.write() / authorizedReplay() semantics:
 * - Never trusts HTTP status alone.
 * - On recovery replay (explicit OR auto-detected key reuse), Stage-0 / guard
 *   errors (400/403/404 and guard-reachable 422s like SCENE_NOT_ENABLED) and
 *   unrecognized 422 codes stay strictly UNKNOWN because authorizedReplay()
 *   evaluates guard.accept(tx) EVEN WHEN a committed CommandReceipt exists.
 * - Only verified action.apply(tx)-only structured error codes prove that
 *   CommandReceipt is absent (DEFINITE_NON_COMMIT).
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
  if (err.code === "MALFORMED_RESPONSE") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (err.name === "AbortError" || err.code === "ERR_CANCELED") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  const code = typeof err.code === "string" ? err.code.trim() : "";
  if (code && ALWAYS_UNKNOWN_CODES.has(code)) {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  const status = err.status;
  if (typeof status !== "number") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (status === 401 || status === 408 || status === 429 || status >= 500) {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  const structured = err.hasStructuredCode === true && code.length > 0;
  if (!structured) {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }

  const isReplay = Boolean(options.isRecoveryReplay);

  if (status === 409) {
    if (ACTION_PROVEN_NON_COMMIT_409_CODES.has(code)) {
      return { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
    }
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }

  if (status === 400 || status === 403 || status === 404) {
    if (isReplay) {
      return { outcome: "UNKNOWN", shouldReleaseKey: false };
    }
    return { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
  }

  if (status === 422) {
    if (PRE_RECEIPT_GUARD_422_CODES.has(code)) {
      return isReplay
        ? { outcome: "UNKNOWN", shouldReleaseKey: false }
        : { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
    }
    if (
      ACTION_PROVEN_NON_COMMIT_422_CODES.has(code) ||
      isActionProvenFieldError(code)
    ) {
      return { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
    }
    // Fail-closed for unrecognized 422 codes on replay; allow release only on verified fresh initial attempt
    return isReplay
      ? { outcome: "UNKNOWN", shouldReleaseKey: false }
      : { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
  }

  return { outcome: "UNKNOWN", shouldReleaseKey: false };
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export interface PendingCommandEntry {
  key: string;
  commandName: string;
  highStakes: boolean;
  attempts: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  staleWarning?: boolean;
}

const memoryLowStakesByScope = new Map<string, Map<string, PendingCommandEntry>>();
const memoryHighStakesByScope = new Map<string, Map<string, PendingCommandEntry>>();
const inFlightCommands = new Map<string, Promise<unknown>>();
let highStakesStorageDegraded = false;

export function isHighStakesStorageDegraded(): boolean {
  return highStakesStorageDegraded;
}

export function isHighStakesCommand(commandName: string): boolean {
  return HIGH_STAKES_COMMANDS.has(commandName);
}

export function pendingTtlForCommand(commandName: string): number {
  return isHighStakesCommand(commandName)
    ? HIGH_STAKES_COMMAND_TTL_MS
    : DEFAULT_PENDING_COMMAND_TTL_MS;
}

function getBackingStorage(highStakes: boolean): Storage | null {
  if (highStakes) {
    if (typeof localStorage !== "undefined") return localStorage;
    if (typeof sessionStorage !== "undefined") return sessionStorage;
    return null;
  }
  if (typeof sessionStorage !== "undefined") return sessionStorage;
  return null;
}

function storageKeyFor(scope: string, highStakes: boolean): string {
  return `${highStakes ? HIGH_STAKES_STORAGE_PREFIX : LOW_STAKES_STORAGE_PREFIX}${scope}`;
}

function memoryStoreFor(
  highStakes: boolean,
): Map<string, Map<string, PendingCommandEntry>> {
  return highStakes ? memoryHighStakesByScope : memoryLowStakesByScope;
}

function readStorageEntries(
  scope: string,
  highStakes: boolean,
): Map<string, PendingCommandEntry> | null {
  const store = getBackingStorage(highStakes);
  if (!store) return null;
  try {
    const raw = store.getItem(storageKeyFor(scope, highStakes));
    if (!raw) return new Map<string, PendingCommandEntry>();
    const parsed = JSON.parse(raw) as Record<string, PendingCommandEntry>;
    const hydrated = new Map<string, PendingCommandEntry>();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [fp, entry] of Object.entries(parsed)) {
        if (
          entry &&
          typeof entry.key === "string" &&
          entry.key.length > 0 &&
          typeof entry.createdAt === "number"
        ) {
          hydrated.set(fp, {
            ...entry,
            highStakes: Boolean(entry.highStakes || highStakes),
            attempts: typeof entry.attempts === "number" ? entry.attempts : 1,
            updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : entry.createdAt,
          });
        }
      }
    }
    return hydrated;
  } catch {
    return null;
  }
}

/**
 * Merges storage and in-memory maps so storage QuotaExceededError or SecurityError
 * can NEVER cause stale storage to overwrite a newer in-memory high-stakes key.
 */
function loadPendingScopeMap(
  scope: string,
  highStakes: boolean,
): Map<string, PendingCommandEntry> {
  const now = Date.now();
  const memRoot = memoryStoreFor(highStakes);
  const memMap = memRoot.get(scope);
  const diskMap = readStorageEntries(scope, highStakes);

  const merged = new Map<string, PendingCommandEntry>();
  if (diskMap) {
    for (const [fp, entry] of diskMap.entries()) {
      merged.set(fp, entry);
    }
  }
  if (memMap) {
    for (const [fp, entry] of memMap.entries()) {
      const existing = merged.get(fp);
      if (!existing || entry.updatedAt >= existing.updatedAt) {
        merged.set(fp, entry);
      }
    }
  }

  for (const [fp, entry] of merged.entries()) {
    if (entry.expiresAt <= now) {
      if (highStakes || entry.highStakes) {
        // NEVER silently delete an unconfirmed high-stakes UNKNOWN record;
        // backend CommandReceipt is permanent. Mark staleWarning instead.
        merged.set(fp, { ...entry, staleWarning: true });
      } else {
        merged.delete(fp);
      }
    }
  }

  memRoot.set(scope, merged);
  return merged;
}

function purgeLowStakesStorageToReclaimSpace(): void {
  if (typeof sessionStorage !== "undefined") {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(LOW_STAKES_STORAGE_PREFIX)) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) {
        sessionStorage.removeItem(k);
      }
    } catch {
      // Ignore storage inspection failures
    }
  }
  memoryLowStakesByScope.clear();
}

function savePendingScopeMap(
  scope: string,
  map: Map<string, PendingCommandEntry>,
  highStakes: boolean,
): boolean {
  if (!highStakes) {
    while (map.size > MAX_LOW_STAKES_ENTRIES) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  }

  memoryStoreFor(highStakes).set(scope, map);
  const store = getBackingStorage(highStakes);
  if (!store) return false;

  const write = (): boolean => {
    if (map.size === 0) {
      store.removeItem(storageKeyFor(scope, highStakes));
    } else {
      const obj: Record<string, PendingCommandEntry> = {};
      for (const [fp, entry] of map.entries()) {
        obj[fp] = entry;
      }
      store.setItem(storageKeyFor(scope, highStakes), JSON.stringify(obj));
    }
    return true;
  };

  try {
    const ok = write();
    if (highStakes) highStakesStorageDegraded = false;
    return ok;
  } catch {
    if (highStakes) {
      // Reclaim space ONLY from low-stakes ephemeral storage, NEVER evict high-stakes records!
      purgeLowStakesStorageToReclaimSpace();
      try {
        const ok = write();
        highStakesStorageDegraded = false;
        return ok;
      } catch {
        highStakesStorageDegraded = true;
        return false;
      }
    }
    return false;
  }
}

export function clearLowStakesPendingScope(scope: string): void {
  memoryLowStakesByScope.delete(scope);
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.removeItem(storageKeyFor(scope, false));
    } catch {
      // Ignore storage errors
    }
  }
}

/**
 * Auth session lifecycle reset: ONLY clears ephemeral low-stakes token-scoped
 * entries and in-flight single-flight pointers. NEVER deletes durable
 * userId-partitioned high-stakes transaction credentials!
 */
registerSessionGuardResetListener((previousTokenScope) => {
  inFlightCommands.clear();
  if (previousTokenScope && previousTokenScope !== "anon") {
    clearLowStakesPendingScope(previousTokenScope);
  }
});

/**
 * Migrates any pre-`/api/me` token-scoped high-stakes entries into the
 * durable `userId` transaction partition once `userId` is known.
 */
export function migratePendingTxScope(
  fromTokenScope: string,
  toTxScope: string,
): void {
  if (!fromTokenScope || !toTxScope || fromTokenScope === toTxScope) return;
  const source = loadPendingScopeMap(fromTokenScope, true);
  if (source.size === 0) return;
  const target = loadPendingScopeMap(toTxScope, true);
  for (const [fp, entry] of source.entries()) {
    if (!target.has(fp)) {
      target.set(fp, entry);
    }
  }
  savePendingScopeMap(toTxScope, target, true);
  memoryHighStakesByScope.delete(fromTokenScope);
  const store = getBackingStorage(true);
  if (store) {
    try {
      store.removeItem(storageKeyFor(fromTokenScope, true));
    } catch {
      // Ignore cleanup error
    }
  }
}

export interface AcquiredCommandKey {
  key: string;
  isReplay: boolean;
  persisted: boolean;
}

export function acquirePendingCommandKey(
  scope: string,
  commandName: string,
  fingerprint: string,
): AcquiredCommandKey {
  const highStakes = isHighStakesCommand(commandName);
  const map = loadPendingScopeMap(scope, highStakes);
  const now = Date.now();
  const existing = map.get(fingerprint);
  if (existing && (highStakes || existing.expiresAt > now)) {
    const updated: PendingCommandEntry = {
      ...existing,
      attempts: existing.attempts + 1,
      updatedAt: now,
    };
    map.set(fingerprint, updated);
    const persisted = savePendingScopeMap(scope, map, highStakes);
    return { key: updated.key, isReplay: true, persisted };
  }

  if (highStakes && map.size >= MAX_HIGH_STAKES_ENTRIES) {
    throw new PendingTxCapacityError();
  }

  const key = generateIdempotencyKey();
  map.set(fingerprint, {
    key,
    commandName,
    highStakes,
    attempts: 1,
    createdAt: now,
    updatedAt: now,
    expiresAt: now + pendingTtlForCommand(commandName),
  });
  const persisted = savePendingScopeMap(scope, map, highStakes);
  return { key, isReplay: false, persisted };
}

export function releasePendingCommandKey(
  scope: string,
  commandName: string,
  fingerprint: string,
  expectedKey: string,
): void {
  const highStakes = isHighStakesCommand(commandName);
  const map = loadPendingScopeMap(scope, highStakes);
  const existing = map.get(fingerprint);
  if (!existing || existing.key !== expectedKey) {
    return;
  }
  map.delete(fingerprint);
  savePendingScopeMap(scope, map, highStakes);
}

export function listHighStakesPendingCommands(
  scope: string,
): PendingCommandEntry[] {
  const map = loadPendingScopeMap(scope, true);
  return Array.from(map.values());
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
  allowNoContent?: boolean;
  isRecoveryReplay?: boolean;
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
    if (options.allowNoContent === true && !options.validateData) {
      return undefined as T;
    }
    throw new MalformedResponseError(
      204,
      "服务端返回空响应（HTTP 204），无法确认交易回执，请勿重复提交并核对记录",
    );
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
    const classified = classifyCommandFailure(error, {
      isRecoveryReplay: options.isRecoveryReplay,
    });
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
  const highStakes = isHighStakesCommand(options.commandName);
  const scope = highStakes
    ? transactionScopeOf(sessionSnap)
    : sessionScopeOf(sessionSnap.token);
  const fingerprint = `${options.commandName}:${options.serializedBody}`;
  const trimmedExplicit = options.explicitKey?.trim();
  const inFlightKey = `${sessionSnap.epoch}::${scope}::${fingerprint}::${trimmedExplicit || ""}`;

  const existingInFlight = inFlightCommands.get(inFlightKey);
  if (existingInFlight) {
    return existingInFlight as Promise<T>;
  }

  let idempotencyKey: string;
  let effectiveIsRecoveryReplay: boolean;
  if (trimmedExplicit) {
    idempotencyKey = trimmedExplicit;
    effectiveIsRecoveryReplay = Boolean(options.isRecoveryReplay);
  } else {
    const acquired = acquirePendingCommandKey(
      scope,
      options.commandName,
      fingerprint,
    );
    idempotencyKey = acquired.key;
    effectiveIsRecoveryReplay = Boolean(
      options.isRecoveryReplay || acquired.isReplay,
    );
  }

  const requireReceiptId = RECEIPT_ID_REQUIRED_COMMANDS.has(options.commandName);
  const validateData: JsonRequestOptions["validateData"] = (data) => {
    if (requireReceiptId) {
      if (
        !data ||
        typeof data !== "object" ||
        typeof (data as { id?: unknown }).id !== "string" ||
        (data as { id: string }).id.trim().length === 0
      ) {
        return false;
      }
    }
    return options.validateData ? options.validateData(data) : true;
  };

  const runTask = async (): Promise<T> => {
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
        allowNoContent: false,
        isRecoveryReplay: effectiveIsRecoveryReplay,
        validateData,
      });
      if (!trimmedExplicit && isSessionCurrent(sessionSnap)) {
        releasePendingCommandKey(
          scope,
          options.commandName,
          fingerprint,
          idempotencyKey,
        );
      }
      return result;
    } catch (err) {
      const classified = classifyCommandFailure(err, {
        isRecoveryReplay: effectiveIsRecoveryReplay,
      });
      if (
        !trimmedExplicit &&
        classified.shouldReleaseKey &&
        isSessionCurrent(sessionSnap)
      ) {
        releasePendingCommandKey(
          scope,
          options.commandName,
          fingerprint,
          idempotencyKey,
        );
      }
      throw err;
    }
  };

  const task = runTask();
  inFlightCommands.set(inFlightKey, task);
  const cleanupInFlight = () => {
    if (inFlightCommands.get(inFlightKey) === task) {
      inFlightCommands.delete(inFlightKey);
    }
  };
  task.then(cleanupInFlight, cleanupInFlight);
  return task;
}
