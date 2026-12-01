const PRIMARY_TOKEN_KEY = "yifulu.market.console.token";
const LEGACY_TOKEN_KEY = "market.console.token";

export interface SessionSnapshot {
  epoch: number;
  token: string;
}

let sessionEpoch = 0;
let cachedToken = readStorageToken();
const sessionResetListeners = new Set<(previousScope: string) => void>();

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

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Produces a non-reversible deterministic storage partition key for a session
 * token so raw bearer tokens are never duplicated into auxiliary storage keys.
 */
export function sessionScopeOf(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return "anon";
  let reversed = "";
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    reversed += trimmed[i];
  }
  return `s_${fnv1aHex(trimmed)}_${fnv1aHex(reversed)}`;
}

export function registerSessionGuardResetListener(
  listener: (previousScope: string) => void,
): void {
  sessionResetListeners.add(listener);
}

function notifySessionResetListeners(previousScope: string): void {
  for (const listener of sessionResetListeners) {
    try {
      listener(previousScope);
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

/**
 * Returns true if the captured session snapshot still matches the active
 * authenticated session. Unauthenticated requests (empty token) are not tied
 * to a user session.
 */
export function isSessionCurrent(snapshot: SessionSnapshot): boolean {
  if (!snapshot.token) return true;
  if (snapshot.epoch !== sessionEpoch) return false;
  return readActiveSessionToken() === snapshot.token;
}

export function setActiveSessionToken(nextToken: string): void {
  const previousScope = sessionScopeOf(readActiveSessionToken());
  const normalized = nextToken.trim();
  sessionEpoch += 1;
  cachedToken = normalized;
  notifySessionResetListeners(previousScope);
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
  const previousScope = sessionScopeOf(readActiveSessionToken());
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
  notifySessionResetListeners(previousScope);
}

/**
 * Only expires the active session when the 401 response still belongs to the
 * exact authenticated session that was active when the request started.
 */
export function expireSessionIfCurrent(snapshot: SessionSnapshot): boolean {
  if (!snapshot.token) return false;
  if (!isSessionCurrent(snapshot)) return false;

  clearActiveSessionToken();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("market-auth-expired"));
  }
  return true;
}
