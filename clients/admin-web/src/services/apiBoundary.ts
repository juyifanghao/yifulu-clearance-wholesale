import { resolveHttpErrorMessage, type ErrorSurface } from "../domain/errorCatalog";

export type ApiClientError = Error & { code?: string; status?: number };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function unwrapJsonResponse<T>(response: Response, options: {
  surface: ErrorSurface;
  onUnauthorized?: () => void;
  fallbackRateLimitCode?: boolean;
}): Promise<T> {
  const { status, ok } = response;
  let body: unknown;
  if (status !== 204) {
    try {
      if (typeof response.text === "function") {
        const raw = await response.text();
        if (raw.trim()) body = JSON.parse(raw);
      } else {
        body = await response.json();
      }
    } catch (cause) {
      if ((cause instanceof Error || isRecord(cause)) && cause.name === "AbortError") throw cause;
      if (ok) {
        if (!(cause instanceof SyntaxError)) throw cause;
        const error: ApiClientError = new Error("服务返回格式异常，请稍后重试");
        error.code = "INVALID_RESPONSE";
        error.status = status;
        throw error;
      }
    }
  }

  if (!ok) {
    if (status === 401) options.onUnauthorized?.();
    const code = isRecord(body) && typeof body.code === "string" ? body.code.trim() : "";
    const rawMessage = isRecord(body) && typeof body.message === "string" ? body.message : undefined;
    const message = resolveHttpErrorMessage({
      code, status, rawMessage, surface: options.surface,
    });
    const error: ApiClientError = new Error(message);
    error.code = code || (options.fallbackRateLimitCode && status === 429 ? "RATE_LIMITED" : "");
    error.status = status;
    throw error;
  }

  return (isRecord(body) && Object.hasOwn(body, "data") && body.data !== undefined ? body.data : body) as T;
}

export function normalizePageResponse<T>(raw: unknown): { items: T[]; nextCursor: string | null } {
  if (isRecord(raw)) {
    return {
      items: Array.isArray(raw.items) ? raw.items as T[] : [],
      nextCursor: typeof raw.nextCursor === "string" && raw.nextCursor.length > 0 ? raw.nextCursor : null,
    };
  }
  return { items: Array.isArray(raw) ? raw as T[] : [], nextCursor: null };
}
