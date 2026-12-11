import {
  SERVER_ERROR_FALLBACK_MESSAGE,
  resolveErrorMessage,
} from "../domain/errorCatalog";

export type QueryErrorKind = "unauthorized" | "forbidden" | "network";

export interface QueryErrorInfo {
  kind: QueryErrorKind;
  status?: number;
  code?: string;
  message: string;
}

const UNAUTHORIZED_CODES = new Set([
  "UNAUTHORIZED",
  "LOGIN_REQUIRED",
  "SESSION_EXPIRED",
  "TOKEN_EXPIRED",
]);

const FORBIDDEN_CODES = new Set([
  "FORBIDDEN",
  "SUPPLIER_DISABLED",
  "ACCOUNT_DISABLED",
  "MERCHANT_NOT_ACTIVE",
  "ROLE_DISABLED",
]);

const RAW_SERVER_EXCEPTION_RE =
  /\b(?:java\.[a-z0-9_.$]+|javax\.[a-z0-9_.$]+|jakarta\.[a-z0-9_.$]+|org\.springframework\.[a-z0-9_.$]+|[A-Za-z0-9_]+Exception)\b/;
const GENERIC_HTTP_STATUS_FALLBACK_RE =
  /^请求(?:失败|未能完成)（(?:状态\s*)?\d{3}）$/;

function normalizeNetworkMessage(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (trimmed === SERVER_ERROR_FALLBACK_MESSAGE) return fallback;
  if (
    /^(?:failed to fetch|load failed|networkerror|fetch error)/i.test(trimmed)
  ) {
    return fallback;
  }
  if (/^[A-Z0-9_]{3,}$/.test(trimmed)) {
    return fallback;
  }
  if (GENERIC_HTTP_STATUS_FALLBACK_RE.test(trimmed)) {
    return fallback;
  }
  if (RAW_SERVER_EXCEPTION_RE.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

export function classifyQueryError(
  err: unknown,
  fallbackMessage = "网络连接异常或服务暂时不可用，请稍后重试",
): QueryErrorInfo {
  if (err && typeof err === "object") {
    const candidate = err as {
      kind?: unknown;
      status?: unknown;
      statusCode?: unknown;
      code?: unknown;
      message?: unknown;
    };
    const status =
      typeof candidate.status === "number"
        ? candidate.status
        : typeof candidate.statusCode === "number"
          ? candidate.statusCode
          : undefined;
    const code =
      typeof candidate.code === "string" && candidate.code.trim().length > 0
        ? candidate.code.trim()
        : undefined;
    const rawMessage =
      typeof candidate.message === "string" ? candidate.message.trim() : "";

    if (
      candidate.kind === "unauthorized" ||
      status === 401 ||
      (code !== undefined && UNAUTHORIZED_CODES.has(code))
    ) {
      return {
        kind: "unauthorized",
        ...(status !== undefined ? { status } : {}),
        ...(code !== undefined ? { code } : {}),
        message: "登录会话已失效，请重新登录后继续操作",
      };
    }

    if (
      candidate.kind === "forbidden" ||
      status === 403 ||
      (code !== undefined && FORBIDDEN_CODES.has(code))
    ) {
      const forbiddenMsg =
        code === "SUPPLIER_DISABLED"
          ? "当前代发供应商主体已停用，暂无访问权限"
          : code === "ACCOUNT_DISABLED"
            ? "当前账号已被停用，请联系平台管理员"
            : "当前账号暂无该模块访问权限，或所属主体已停用";
      return {
        kind: "forbidden",
        ...(status !== undefined ? { status } : {}),
        ...(code !== undefined ? { code } : {}),
        message: forbiddenMsg,
      };
    }

    const mappedCatalogMessage =
      (code !== undefined ? resolveErrorMessage(code, "platform") : undefined) ??
      resolveErrorMessage(rawMessage, "platform");

    if (status !== undefined && status >= 500) {
      return {
        kind: "network",
        status,
        ...(code !== undefined ? { code } : {}),
        message: mappedCatalogMessage ?? fallbackMessage,
      };
    }

    return {
      kind: "network",
      ...(status !== undefined ? { status } : {}),
      ...(code !== undefined ? { code } : {}),
      message:
        mappedCatalogMessage ??
        normalizeNetworkMessage(rawMessage, fallbackMessage),
    };
  }

  if (typeof err === "string") {
    const trimmed = err.trim();
    if (UNAUTHORIZED_CODES.has(trimmed)) {
      return {
        kind: "unauthorized",
        code: trimmed,
        message: "登录会话已失效，请重新登录后继续操作",
      };
    }
    if (FORBIDDEN_CODES.has(trimmed)) {
      return {
        kind: "forbidden",
        code: trimmed,
        message: "当前账号暂无该模块访问权限，或所属主体已停用",
      };
    }
    return {
      kind: "network",
      message:
        resolveErrorMessage(trimmed, "platform") ??
        normalizeNetworkMessage(trimmed, fallbackMessage),
    };
  }

  return {
    kind: "network",
    message: fallbackMessage,
  };
}

export function isAbortLikeError(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const candidate = cause as { name?: unknown; code?: unknown };
  return (
    candidate.name === "AbortError" ||
    candidate.code === "ERR_CANCELED" ||
    candidate.code === 20
  );
}
