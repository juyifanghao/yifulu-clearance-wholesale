import {
  classifyCommandOutcome,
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
import type { EvidenceResponseDTO } from "../generated/contracts";
import type { LiveSession, LiveUser } from "../types";
import { compressImageIfOversized } from "../utils/imageCompress";

const MAX_BLOB_CACHE_ENTRIES = 160;
const MAX_PENDING_COMMAND_KEYS = 200;
const BLOB_REVOKE_GRACE_MS = 10_000;
const IMAGE_FILENAME_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif)$/i;
const evidenceUrlCache = new Map<string, string>();
const evidenceInflight = new Map<string, Promise<string>>();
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

const scheduleRevokeIfBlobUrl = (url?: string) => {
  if (!url || !url.startsWith("blob:")) return;
  setTimeout(() => {
    revokeIfBlobUrl(url);
  }, BLOB_REVOKE_GRACE_MS);
};

const putBoundedBlobCache = (
  cache: Map<string, string>,
  key: string,
  objectUrl: string,
) => {
  const existing = cache.get(key);
  if (existing === objectUrl) {
    cache.delete(key);
    cache.set(key, objectUrl);
    return;
  }
  if (existing && !existing.startsWith("blob:") && objectUrl.startsWith("blob:")) {
    // Preserve permanent CDN/OSS publicUrl over ephemeral local blob URLs
    scheduleRevokeIfBlobUrl(objectUrl);
    cache.delete(key);
    cache.set(key, existing);
    return;
  }
  if (existing && existing !== objectUrl) {
    scheduleRevokeIfBlobUrl(existing);
  }
  cache.delete(key);
  cache.set(key, objectUrl);
  while (cache.size > MAX_BLOB_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestUrl = cache.get(oldestKey);
    cache.delete(oldestKey);
    scheduleRevokeIfBlobUrl(oldestUrl);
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
  evidenceInflight.clear();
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
  async me(): Promise<LiveUser> {
    return request<LiveUser>("/api/me");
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
    const cached = evidenceUrlCache.get(evidenceId);
    if (cached) return cached;
    const inflight = evidenceInflight.get(evidenceId);
    if (inflight) return inflight;
    const reqEpoch = sessionEpoch;
    const reqToken = token;
    let settled = false;
    let task: Promise<string> | undefined;
    task = (async () => {
      try {
        const headers = reqToken
          ? new Headers({ Authorization: `Bearer ${reqToken}` })
          : undefined;
        const response = await fetch(
          `${configuredBase}/api/evidence/${encodeURIComponent(evidenceId)}`,
          { headers, credentials: "same-origin" },
        );
        if (!response.ok) {
          throw new Error(`凭证文件加载失败（${response.status}）`);
        }
        const blob = await response.blob();
        if (sessionEpoch !== reqEpoch || token !== reqToken) {
          throw Object.assign(new Error("Session changed"), { name: "AbortError" });
        }
        const objectUrl = URL.createObjectURL(blob);
        putBoundedBlobCache(evidenceUrlCache, evidenceId, objectUrl);
        return evidenceUrlCache.get(evidenceId) ?? objectUrl;
      } finally {
        settled = true;
        if (task && evidenceInflight.get(evidenceId) === task) {
          evidenceInflight.delete(evidenceId);
        }
      }
    })();
    if (!settled) evidenceInflight.set(evidenceId, task);
    return task;
  },
  async uploadEvidence(
    file: File,
    purpose = "PRODUCT",
  ): Promise<EvidenceResponseDTO> {
    const uploadFile = await compressImageIfOversized(file);
    const isPdf =
      (uploadFile.type || "").toLowerCase() === "application/pdf" ||
      /\.pdf$/i.test(uploadFile.name);
    const maxBytes = isPdf ? 5 * 1024 * 1024 : 2 * 1024 * 1024;
    if (uploadFile.size > maxBytes) {
      throw new Error(
        isPdf
          ? "PDF 文件大小超过 5MB 限制，请压缩后重新上传"
          : "文件大小超过 2MB 限制，请压缩后重新上传",
      );
    }
    const reqEpoch = sessionEpoch;
    const reqToken = token;
    const fingerprint = `evidence.upload:${purpose}:${uploadFile.name}:${uploadFile.size}:${uploadFile.lastModified}`;
    const { key: idempotencyKey, managed } =
      pendingCommandKeys.resolve(fingerprint);
    const formData = new FormData();
    formData.append("file", uploadFile, uploadFile.name);
    formData.append("purpose", purpose);
    let uploaded: EvidenceResponseDTO;
    try {
      uploaded = await request<EvidenceResponseDTO>(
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
      uploadFile.type ||
      (["INVOICE", "WAREHOUSE_RECEIPT"].includes(purpose) &&
      uploadFile.name.toLowerCase().endsWith(".pdf")
        ? "application/pdf"
        : uploadFile.type);
    const isProductImage =
      mediaType.startsWith("image/") ||
      (!mediaType && IMAGE_FILENAME_RE.test(uploadFile.name));
    if (
      purpose === "PRODUCT" &&
      isProductImage &&
      uploaded?.id &&
      sessionEpoch === reqEpoch &&
      token === reqToken
    ) {
      putBoundedBlobCache(
        evidenceUrlCache,
        uploaded.id,
        uploaded.publicUrl || URL.createObjectURL(uploadFile),
      );
    }
    return uploaded;
  },
};
