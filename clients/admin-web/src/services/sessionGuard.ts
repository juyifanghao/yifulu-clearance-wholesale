const PRIMARY_TOKEN_KEY = "yifulu.market.console.token";
const LEGACY_TOKEN_KEY = "market.console.token";
const ACTIVE_USER_ID_KEY = "yifulu.market.console.uid";

export interface SessionSnapshot {
  epoch: number;
  token: string;
  userId: string;
}

let sessionEpoch = 0;
let cachedToken = readStorageToken();
let cachedUserId = readStorageUserId();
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

function readStorageUserId(): string {
  if (typeof sessionStorage === "undefined") return "";
  try {
    return (sessionStorage.getItem(ACTIVE_USER_ID_KEY) ?? "").trim();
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

function hashPartition(prefix: string, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "anon";
  let reversed = "";
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    reversed += trimmed[i];
  }
  return `${prefix}_${fnv1aHex(trimmed)}_${fnv1aHex(reversed)}`;
}

/**
 * Ephemeral auth-token partition key (for short-lived low-stakes caches).
 * Raw bearer tokens are never duplicated into auxiliary storage keys.
 */
export function sessionScopeOf(token: string): string {
  return hashPartition("s", token);
}

/**
 * Durable transaction-actor partition key bound to actor.userId (matching backend
 * CommandReceipt key: hash(actor.userId + "\n" + command + "\n" + key)).
 * Survives 401 expiry, logout, and re-authentication with a new token for the
 * same user, while strictly isolating different accounts.
 */
export function transactionScopeOf(snapshot: {
  userId?: string;
  token?: string;
}): string {
  const uid = (snapshot.userId ?? "").trim();
  if (uid) return hashPartition("u", uid);
  return sessionScopeOf(snapshot.token ?? "");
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

export function readActiveUserId(): string {
  if (typeof sessionStorage !== "undefined") {
    const stored = readStorageUserId();
    if (stored) {
      cachedUserId = stored;
      return stored;
    }
    // If token was cleared externally, clear cachedUserId too
    if (!readStorageToken()) {
      cachedUserId = "";
      return "";
    }
  }
  return cachedUserId;
}

export function setActiveUserId(userId: string): void {
  const normalized = userId.trim();
  cachedUserId = normalized;
  if (typeof sessionStorage !== "undefined") {
    try {
      if (normalized) {
        sessionStorage.setItem(ACTIVE_USER_ID_KEY, normalized);
      } else {
        sessionStorage.removeItem(ACTIVE_USER_ID_KEY);
      }
    } catch {
      // Ignore storage write errors
    }
  }
}

export function snapshotSession(): SessionSnapshot {
  return {
    epoch: sessionEpoch,
    token: readActiveSessionToken(),
    userId: readActiveUserId(),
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

export function setActiveSessionToken(nextToken: string, userId?: string): void {
  const previousScope = sessionScopeOf(readActiveSessionToken());
  const normalized = nextToken.trim();
  const normalizedUid = (userId ?? "").trim();
  sessionEpoch += 1;
  cachedToken = normalized;
  cachedUserId = normalized ? normalizedUid : "";
  notifySessionResetListeners(previousScope);
  if (typeof sessionStorage !== "undefined") {
    try {
      if (normalized) {
        sessionStorage.setItem(PRIMARY_TOKEN_KEY, normalized);
      } else {
        sessionStorage.removeItem(PRIMARY_TOKEN_KEY);
      }
      if (normalized && normalizedUid) {
        sessionStorage.setItem(ACTIVE_USER_ID_KEY, normalizedUid);
      } else {
        sessionStorage.removeItem(ACTIVE_USER_ID_KEY);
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
  cachedUserId = "";
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.removeItem(PRIMARY_TOKEN_KEY);
      sessionStorage.removeItem(LEGACY_TOKEN_KEY);
      sessionStorage.removeItem(ACTIVE_USER_ID_KEY);
    } catch {
      // Ignore storage removal errors
    }
  }
  notifySessionResetListeners(previousScope);
}

/**
 * Only expires the active auth session when the 401 response still belongs to
 * the exact authenticated session that was active when the request started.
 * Note: expiring the auth session NEVER deletes durable userId-partitioned
 * unconfirmed transaction records.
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
