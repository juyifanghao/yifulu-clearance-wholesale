import {
  classifyCommandOutcome,
  normalizePageResponse,
  unwrapJsonResponse,
} from "./apiBoundary";
import {
  captureSessionSnapshot,
  handleAccountDisabledForSnapshot,
  handleUnauthorizedForSnapshot,
  isPublicAuthPath,
  notifySessionChanged,
  readActiveSessionToken,
  type SessionSnapshot,
} from "./sessionGuard";
import {
  configuredApiBase,
  createBoundedIdempotencyPool,
  fetchJsonRequest,
  generateIdemKey,
} from "./webTransport";
import type { LiveSession, LiveUser } from "../types";
import type { CommandName, CommandPayloads } from "../generated/contracts";

export type Page<T> = { items: T[]; nextCursor?: string | null };

export interface QueryOptions {
  cursor?: string;
  orderId?: string;
  enrich?: boolean;
}

const MAX_BLOB_CACHE_ENTRIES = 160;
const MAX_PENDING_COMMAND_KEYS = 200;
const evidenceUrlCache = new Map<string, string>();
const orderMediaCache = new Map<string, string>();
const orderMediaInflight = new Map<string, Promise<string | undefined>>();
const pendingCommandKeys = createBoundedIdempotencyPool(
  MAX_PENDING_COMMAND_KEYS,
  generateIdemKey,
);

const revokeIfBlobUrl = (url?: string) => {
  if (url && url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
};

const putBoundedBlobCache = (
  cache: Map<string, string>,
  key: string,
  objectUrl: string,
) => {
  const existing = cache.get(key);
  if (existing && existing !== objectUrl) {
    revokeIfBlobUrl(existing);
  }
  cache.delete(key);
  cache.set(key, objectUrl);
  while (cache.size > MAX_BLOB_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestUrl = cache.get(oldestKey);
    cache.delete(oldestKey);
    revokeIfBlobUrl(oldestUrl);
  }
};

const sessionResetListeners = new Set<() => void>();
let sessionEpoch = 0;

export const getSessionEpoch = (): number => sessionEpoch;

export const registerSessionResetListener = (listener: () => void): void => {
  sessionResetListeners.add(listener);
};

const clearSessionCaches = () => {
  sessionEpoch += 1;
  pendingCommandKeys.clear();
  for (const listener of sessionResetListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors during session reset
    }
  }
  orderMediaInflight.clear();
  for (const url of evidenceUrlCache.values()) {
    revokeIfBlobUrl(url);
  }
  evidenceUrlCache.clear();
  for (const url of orderMediaCache.values()) {
    revokeIfBlobUrl(url);
  }
  orderMediaCache.clear();
};

export const configuredBase = configuredApiBase;
export const liveMode = true;
const tokenKey = "yifulu.market.console.token";
const altTokenKey = "market.console.token";
const withStorage = <T>(fn: (s: Storage) => T): T | undefined => {
  try {
    return typeof sessionStorage === "undefined"
      ? undefined
      : fn(sessionStorage);
  } catch {
    return undefined;
  }
};
let token = (
  withStorage((s) => s.getItem?.(tokenKey) || s.getItem?.(altTokenKey)) ?? ""
).trim();

export const getAuthToken = (): string => token;

export const clearSession = () => {
  token = "";
  withStorage((s) => {
    s.removeItem?.(tokenKey);
    s.removeItem?.(altTokenKey);
  });
  notifySessionChanged();
  clearSessionCaches();
};

export const applySession = (result: LiveSession): LiveSession => {
  clearSessionCaches();
  token = result.token;
  withStorage((s) => {
    s.setItem?.(tokenKey, token);
    s.removeItem?.(altTokenKey);
  });
  notifySessionChanged();
  return result;
};

export const unwrap = async <T>(
  response: Response,
  reqEpoch = sessionEpoch,
  snapshot: SessionSnapshot = captureSessionSnapshot(),
  strictCommandEnvelope = false,
  allowSessionExpiry = true,
): Promise<T> => {
  return unwrapJsonResponse<T>(response, {
    surface: "platform",
    strictCommandEnvelope,
    onUnauthorized: () => {
      if (!allowSessionExpiry || sessionEpoch !== reqEpoch || !snapshot.token) {
        return;
      }
      handleUnauthorizedForSnapshot(snapshot, () => {
        token = "";
        clearSessionCaches();
      });
    },
    onAccountDisabled: () => {
      if (!allowSessionExpiry || sessionEpoch !== reqEpoch || !snapshot.token) {
        return;
      }
      handleAccountDisabledForSnapshot(snapshot, () => {
        token = "";
        clearSessionCaches();
      });
    },
  });
};

export const request = async <T>(
  path: string,
  init: RequestInit = {},
  strictCommandEnvelope = false,
): Promise<T> => {
  const snapshot = captureSessionSnapshot();
  const activeToken = token || snapshot.token || readActiveSessionToken();
  const reqEpoch = sessionEpoch;
  const allowSessionExpiry = !isPublicAuthPath(path);
  const response = await fetchJsonRequest(path, init, {
    bearerToken: activeToken,
  });
  return unwrap<T>(
    response,
    reqEpoch,
    snapshot,
    strictCommandEnvelope,
    allowSessionExpiry,
  );
};

export const postIdempotent = async <T>(
  path: string,
  fingerprint: string,
  serialized: string,
  explicitKey?: string,
  strictCommandEnvelope = true,
): Promise<T> => {
  const { key: idempotencyKey, managed } = pendingCommandKeys.resolve(
    fingerprint,
    explicitKey,
  );
  try {
    const result = await request<T>(
      path,
      {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: serialized,
      },
      strictCommandEnvelope,
    );
    if (managed) {
      pendingCommandKeys.drop(fingerprint, idempotencyKey);
    }
    return result;
  } catch (err) {
    if (managed && classifyCommandOutcome(err) === "REJECTED") {
      pendingCommandKeys.drop(fingerprint, idempotencyKey);
    }
    throw err;
  }
};

export const command = <N extends CommandName, T = unknown>(
  name: N,
  payload: CommandPayloads[N],
  explicitKey?: string,
): Promise<T> => {
  const serialized = JSON.stringify(payload);
  return postIdempotent<T>(
    `/api/commands/${name}`,
    `${name}:${serialized}`,
    serialized,
    explicitKey,
    true,
  );
};

export const getCachedEvidenceUrl = (
  evidenceId?: string | null,
): string | undefined => (evidenceId ? evidenceUrlCache.get(evidenceId) : undefined);

export const getCachedOrderMediaUrl = (
  orderId?: string | null,
  evidenceId?: string | null,
): string | undefined => {
  if (!orderId || !evidenceId) return undefined;
  return orderMediaCache.get(`${orderId}:${evidenceId}`);
};

export const apiCoreMethods = {
  isLive: () => true,
  hasSession: () => Boolean(token),
  clearSession,
  async login(login: string, password: string): Promise<LiveSession> {
    return applySession(
      await request<LiveSession>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ login, password }),
      }),
    );
  },
  async register(login: string, password: string): Promise<LiveSession> {
    return applySession(
      await request<LiveSession>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ login, password }),
      }),
    );
  },
  async logout(this: { clearSession: () => void }) {
    const revokeToken = token || readActiveSessionToken();
    this.clearSession();
    if (revokeToken) {
      await fetchJsonRequest(
        "/api/auth/logout",
        { method: "POST", body: "{}" },
        { bearerToken: revokeToken },
      ).catch(() => undefined);
    }
  },
  async deleteAccount(
    this: { clearSession: () => void },
    confirmation: string,
  ): Promise<void> {
    await command("identity.deleteAccount", { confirmation });
    this.clearSession();
  },
  async me(): Promise<LiveUser> {
    return request<LiveUser>("/api/me");
  },
  async query<T = unknown>(
    view: string,
    scope: "platform" | "merchant" | "supplier" | "buyer" = "buyer",
    merchantId?: string,
    state?: string,
    supplierId?: string,
    options?: QueryOptions,
  ): Promise<Page<T>> {
    const params = new URLSearchParams({ view, scope });
    if (merchantId) params.set("merchantId", merchantId);
    if (supplierId) params.set("supplierId", supplierId);
    if (state) params.set("state", state);
    if (options?.cursor) params.set("cursor", options.cursor);
    if (options?.orderId) params.set("orderId", options.orderId);
    if (options?.enrich) params.set("enrich", "true");
    return normalizePageResponse<T>(
      await request<unknown>(`/api/query?${params.toString()}`),
    );
  },
  async resource<T = unknown>(kind: string, id: string): Promise<T> {
    return request<T>(`/api/resources/${kind}/${encodeURIComponent(id)}`);
  },
  publicMediaUrl(listingId: string, evidenceId: string): string {
    return `${configuredBase}/api/media/${encodeURIComponent(listingId)}/${encodeURIComponent(evidenceId)}`;
  },
  getCachedEvidenceUrl,
  cacheEvidenceUrl(
    evidenceId: string,
    objectUrl: string,
    expectedEpoch?: number,
  ) {
    if (!objectUrl) return;
    if (expectedEpoch !== undefined && expectedEpoch !== sessionEpoch) {
      URL.revokeObjectURL(objectUrl);
      return;
    }
    if (evidenceId) {
      putBoundedBlobCache(evidenceUrlCache, evidenceId, objectUrl);
    }
  },
  getCachedOrderMediaUrl,
  async fetchOrderMediaObjectUrl(
    orderId: string,
    evidenceId: string,
  ): Promise<string | undefined> {
    if (!orderId || !evidenceId) return undefined;
    const cacheKey = `${orderId}:${evidenceId}`;
    const hit = orderMediaCache.get(cacheKey);
    if (hit) return hit;
    const pending = orderMediaInflight.get(cacheKey);
    if (pending) return pending;
    const reqToken = token;
    const reqEpoch = sessionEpoch;
    let settled = false;
    let task: Promise<string | undefined> | undefined;
    task = (async () => {
      try {
        const headers = reqToken
          ? new Headers({ Authorization: `Bearer ${reqToken}` })
          : undefined;
        const response = await fetch(
          `${configuredBase}/api/order-media/${encodeURIComponent(orderId)}/${encodeURIComponent(evidenceId)}`,
          { headers, credentials: "include" },
        );
        if (!response.ok) return undefined;
        const blob = await response.blob();
        if (sessionEpoch !== reqEpoch || token !== reqToken) return undefined;
        const url = URL.createObjectURL(blob);
        putBoundedBlobCache(orderMediaCache, cacheKey, url);
        return url;
      } catch {
        return undefined;
      } finally {
        settled = true;
        if (task && orderMediaInflight.get(cacheKey) === task) {
          orderMediaInflight.delete(cacheKey);
        }
      }
    })();
    if (!settled) orderMediaInflight.set(cacheKey, task);
    return task;
  },
  async fetchEvidenceObjectUrl(evidenceId: string): Promise<string> {
    const reqEpoch = sessionEpoch;
    const reqToken = token;
    const headers = reqToken
      ? new Headers({ Authorization: `Bearer ${reqToken}` })
      : undefined;
    const response = await fetch(
      `${configuredBase}/api/evidence/${encodeURIComponent(evidenceId)}`,
      { headers, credentials: "include" },
    );
    if (!response.ok) {
      throw new Error(`凭证文件加载失败（${response.status}）`);
    }
    const blob = await response.blob();
    if (sessionEpoch !== reqEpoch || token !== reqToken) {
      throw Object.assign(new Error("Session changed"), { name: "AbortError" });
    }
    return URL.createObjectURL(blob);
  },
  async uploadEvidence(
    file: File,
    purpose = "PRODUCT",
  ): Promise<{ id: string; publicUrl?: string | null }> {
    if (file.size > 2 * 1024 * 1024) {
      throw new Error("文件大小超过 2MB 限制，请压缩后重新上传");
    }
    const reqEpoch = sessionEpoch;
    const reqToken = token;
    const fingerprint = `evidence.upload:${purpose}:${file.name}:${file.size}:${file.lastModified}`;
    const { key: idempotencyKey, managed } =
      pendingCommandKeys.resolve(fingerprint);
    const formData = new FormData();
    formData.append("file", file, file.name);
    formData.append("purpose", purpose);
    let uploaded: { id: string; publicUrl?: string | null };
    try {
      uploaded = await request<{ id: string; publicUrl?: string | null }>(
        "/api/evidence/upload",
        {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          body: formData,
        },
        true,
      );
      if (managed) {
        pendingCommandKeys.drop(fingerprint, idempotencyKey);
      }
    } catch (err) {
      if (managed && classifyCommandOutcome(err) === "REJECTED") {
        pendingCommandKeys.drop(fingerprint, idempotencyKey);
      }
      throw err;
    }
    const mediaType =
      file.type ||
      (["INVOICE", "WAREHOUSE_RECEIPT"].includes(purpose) &&
      file.name.toLowerCase().endsWith(".pdf")
        ? "application/pdf"
        : file.type);
    if (
      purpose === "PRODUCT" &&
      mediaType.startsWith("image/") &&
      uploaded?.id &&
      sessionEpoch === reqEpoch &&
      token === reqToken
    ) {
      putBoundedBlobCache(
        evidenceUrlCache,
        uploaded.id,
        uploaded.publicUrl || URL.createObjectURL(file),
      );
    }
    return uploaded;
  },
};
