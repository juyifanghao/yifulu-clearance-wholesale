const PRIMARY_TOKEN_KEY = "yifulu.market.console.token";
const LEGACY_TOKEN_KEY = "market.console.token";

export interface SessionSnapshot {
  epoch: number;
  token: string;
}

let sessionEpoch = 0;
let cachedToken = readStorageToken();
const sessionResetListeners = new Set<() => void>();

function readStorageToken(): string {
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

export function registerSessionGuardResetListener(listener: () => void): void {
  sessionResetListeners.add(listener);
}

function notifySessionResetListeners(): void {
  for (const listener of sessionResetListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors during session reset
    }
  }
}

export function readActiveSessionToken(): string {
  if (typeof sessionStorage !== "undefined") {
    const stored = readStorageToken();
    cachedToken = stored;
    return stored;
  }
  return cachedToken;
}

export function snapshotSession(): SessionSnapshot {
  return {
    epoch: sessionEpoch,
    token: readActiveSessionToken(),
  };
}

export function setActiveSessionToken(nextToken: string): void {
  const normalized = nextToken.trim();
  sessionEpoch += 1;
  cachedToken = normalized;
  notifySessionResetListeners();
  if (typeof sessionStorage !== "undefined") {
    try {
      if (normalized) {
        sessionStorage.setItem(PRIMARY_TOKEN_KEY, normalized);
      } else {
        sessionStorage.removeItem(PRIMARY_TOKEN_KEY);
      }
      sessionStorage.removeItem(LEGACY_TOKEN_KEY);
    } catch {
      // Ignore storage write errors
    }
  }
}

export function clearActiveSessionToken(): void {
  sessionEpoch += 1;
  cachedToken = "";
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.removeItem(PRIMARY_TOKEN_KEY);
      sessionStorage.removeItem(LEGACY_TOKEN_KEY);
    } catch {
      // Ignore storage removal errors
    }
  }
  notifySessionResetListeners();
}

/**
 * Only expires the active session when the 401 response still belongs to the
 * exact authenticated session that was active when the request started.
 */
export function expireSessionIfCurrent(snapshot: SessionSnapshot): boolean {
  if (!snapshot.token) return false;
  if (snapshot.epoch !== sessionEpoch) return false;
  if (readActiveSessionToken() !== snapshot.token) return false;

  clearActiveSessionToken();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("market-auth-expired"));
  }
  return true;
}
