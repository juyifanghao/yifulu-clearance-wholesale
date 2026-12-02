const PRIMARY_TOKEN_KEY = "yifulu.market.console.token";
const LEGACY_TOKEN_KEY = "market.console.token";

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
    window.dispatchEvent(new CustomEvent("market-auth-expired"));
  }
  return true;
}
