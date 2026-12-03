export const configuredApiBase = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ""
).replace(/\/$/, "");

export interface JsonRequestOptions {
  bearerToken?: string;
  baseUrl?: string;
}

function shouldDefaultJsonContentType(body: RequestInit["body"]): boolean {
  return typeof body === "string" && body.length > 0;
}

export function buildJsonRequestInit(
  init: RequestInit = {},
  bearerToken?: string,
): RequestInit {
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (
    shouldDefaultJsonContentType(init.body) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }
  const normalizedToken = bearerToken?.trim();
  if (normalizedToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${normalizedToken}`);
  }
  return {
    ...init,
    headers,
    credentials: init.credentials ?? "include",
  };
}

export function fetchJsonRequest(
  path: string,
  init: RequestInit = {},
  options: JsonRequestOptions = {},
): Promise<Response> {
  const baseUrl =
    options.baseUrl !== undefined
      ? options.baseUrl.replace(/\/$/, "")
      : configuredApiBase;
  return fetch(
    `${baseUrl}${path}`,
    buildJsonRequestInit(init, options.bearerToken),
  );
}

export function generateIdemKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export interface ResolvedIdempotencyKey {
  key: string;
  managed: boolean;
}

export interface BoundedIdempotencyPool {
  resolve: (fingerprint: string, explicitKey?: string) => ResolvedIdempotencyKey;
  drop: (fingerprint: string, key: string) => void;
  clear: () => void;
}

export function createBoundedIdempotencyPool(
  maxEntries: number,
  keyGenerator: () => string = generateIdemKey,
): BoundedIdempotencyPool {
  const limit = Number.isFinite(maxEntries)
    ? Math.max(1, Math.floor(maxEntries))
    : 1;
  const pending = new Map<string, string>();

  return {
    resolve(fingerprint: string, explicitKey?: string): ResolvedIdempotencyKey {
      const trimmedExplicit = explicitKey?.trim();
      if (trimmedExplicit) {
        return { key: trimmedExplicit, managed: false };
      }
      const existing = pending.get(fingerprint);
      if (existing) {
        return { key: existing, managed: true };
      }
      const key = keyGenerator();
      while (pending.size >= limit) {
        const oldestKey = pending.keys().next().value;
        if (oldestKey === undefined) break;
        pending.delete(oldestKey);
      }
      pending.set(fingerprint, key);
      return { key, managed: true };
    },
    drop(fingerprint: string, key: string): void {
      if (pending.get(fingerprint) === key) {
        pending.delete(fingerprint);
      }
    },
    clear(): void {
      pending.clear();
    },
  };
}
