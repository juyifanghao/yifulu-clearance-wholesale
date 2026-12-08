const PRIMARY_TOKEN_KEY = "yifulu.market.console.token";
const LEGACY_TOKEN_KEY = "market.console.token";

export const SESSION_EXPIRED_EVENT = "market-auth-expired";
export const SESSION_CLEARED_EVENT = "market-auth-cleared";

export type SessionClearedReason =
  | "expired"
  | "account_deleted"
  | "account_disabled";

export interface SessionClearedEventDetail {
  reason: SessionClearedReason;
}

const PUBLIC_AUTH_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/wechat",
  "/api/auth/logout",
]);

export function isPublicAuthPath(path: string): boolean {
  const raw = path.trim();
  if (!raw) return false;
  let pathname = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      pathname = new URL(raw).pathname;
    } catch {
      pathname = raw;
    }
  }
  const withoutQuery = pathname.split(/[?#]/, 1)[0].replace(/\/+$/, "");
  return PUBLIC_AUTH_PATHS.has(withoutQuery);
}

export interface SessionSnapshot {
  epoch: number;
  token: string;
}

let sessionEpoch = 1;

export function readActiveSessionToken(): string {
  if (typeof sessionStorage === "undefined") return "";
  try {
    return (
      sessionStorage.getItem(PRIMARY_TOKEN_KEY) ??
      sessionStorage.getItem(LEGACY_TOKEN_KEY) ??
      ""
    ).trim();
  } catch {
    return "";
  }
}

export function getSessionEpoch(): number {
  return sessionEpoch;
}

export function captureSessionSnapshot(): SessionSnapshot {
  return {
    epoch: sessionEpoch,
    token: readActiveSessionToken(),
  };
}

export function isSessionSnapshotCurrent(snapshot: SessionSnapshot): boolean {
  return snapshot.epoch === sessionEpoch && snapshot.token === readActiveSessionToken();
}

export function notifySessionChanged(): number {
  sessionEpoch += 1;
  return sessionEpoch;
}

/**
 * Clears auth session token ONLY (never clears persisted transaction recovery handles).
 * When expectedToken is provided, refuses to wipe a different newly logged-in account's token.
 */
export function resetSession(expectedToken?: string): boolean {
  const current = readActiveSessionToken();
  if (expectedToken !== undefined && expectedToken !== current) {
    return false;
  }
  sessionEpoch += 1;
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.removeItem(PRIMARY_TOKEN_KEY);
      sessionStorage.removeItem(LEGACY_TOKEN_KEY);
    } catch {
      // Ignore storage access failures
    }
  }
  return true;
}

/**
 * Handles an HTTP 401 response bound to the session snapshot captured when the request started.
 * Delayed 401s from a previous account/token are ignored so they cannot log out the active user.
 */
export function handleUnauthorizedForSnapshot(
  snapshot: SessionSnapshot,
  onReset?: () => void,
): boolean {
  if (!snapshot.token) return false;
  if (!isSessionSnapshotCurrent(snapshot)) return false;
  const cleared = resetSession(snapshot.token);
  if (!cleared) return false;
  try {
    onReset?.();
  } catch {
    // Keep session reset resilient
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
  return true;
}

/**
 * Handles an HTTP 403 ACCOUNT_DISABLED response bound to the session snapshot captured when the request started.
 * Delayed 403s from a previous account/token are ignored so they cannot log out the active user.
 */
export function handleAccountDisabledForSnapshot(
  snapshot: SessionSnapshot,
  onReset?: () => void,
): boolean {
  if (!snapshot.token) return false;
  if (!isSessionSnapshotCurrent(snapshot)) return false;
  const cleared = resetSession(snapshot.token);
  if (!cleared) return false;
  try {
    onReset?.();
  } catch {
    // Keep session reset resilient
  }
  dispatchSessionCleared("account_disabled");
  return true;
}

export function resolveSessionClearedReason(
  event: Event,
  fallback: SessionClearedReason = "expired",
): SessionClearedReason {
  const detail = (
    event as CustomEvent<Partial<SessionClearedEventDetail> | null>
  ).detail;
  if (
    detail?.reason === "account_deleted" ||
    detail?.reason === "account_disabled" ||
    detail?.reason === "expired"
  ) {
    return detail.reason;
  }
  return fallback;
}

export function shouldNotifySessionExpired(
  reason: SessionClearedReason,
): boolean {
  return reason === "expired";
}

/**
 * Broadcasts an intentional, non-401 session teardown (e.g., self-service account deletion)
 * so UI layers reset user/cart/workspace state without showing a contradictory 401 expiry warning.
 */
export function dispatchSessionCleared(
  reason: Exclude<SessionClearedReason, "expired"> = "account_deleted",
): void {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(
      new CustomEvent<SessionClearedEventDetail>(SESSION_CLEARED_EVENT, {
        detail: { reason },
      }),
    );
  }
}
