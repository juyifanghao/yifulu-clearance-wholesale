import { useCallback, useEffect, useMemo, useRef } from "react";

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

function normalizeNetworkMessage(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (
    /^(?:failed to fetch|load failed|networkerror|fetch error)/i.test(trimmed)
  ) {
    return fallback;
  }
  if (/^[A-Z][A-Z0-9_]{2,}$/.test(trimmed)) {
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

    return {
      kind: "network",
      ...(status !== undefined ? { status } : {}),
      ...(code !== undefined ? { code } : {}),
      message: normalizeNetworkMessage(rawMessage, fallbackMessage),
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
      message: normalizeNetworkMessage(trimmed, fallbackMessage),
    };
  }

  return {
    kind: "network",
    message: fallbackMessage,
  };
}

export interface LoadMoreGuard {
  signal: AbortSignal;
  isCurrent: () => boolean;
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

export function useRequestEpoch(scopeKey: string): {
  nextEpoch: () => { epoch: number; signal: AbortSignal };
  isCurrent: (epoch: number) => boolean;
  resetLoadMore: () => void;
  runLoadMore: (
    setLoadingMore: (loading: boolean) => void,
    task: (guard: LoadMoreGuard) => Promise<void>,
    onError?: (cause: unknown) => void,
  ) => Promise<void>;
} {
  const epochRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const loadMoreControllerRef = useRef<AbortController | null>(null);
  const loadMoreTokenRef = useRef(0);
  const loadMoreInFlightRef = useRef(0);
  const resetLoadingMoreRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  const scopeRef = useRef(scopeKey);

  const cancelLoadMore = useCallback((notifyReset: boolean) => {
    loadMoreControllerRef.current?.abort();
    loadMoreControllerRef.current = null;
    loadMoreTokenRef.current += 1;
    loadMoreInFlightRef.current = 0;
    const reset = resetLoadingMoreRef.current;
    resetLoadingMoreRef.current = null;
    if (notifyReset && mountedRef.current && reset) {
      reset();
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      epochRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
      cancelLoadMore(false);
    };
  }, [cancelLoadMore]);

  useEffect(() => {
    scopeRef.current = scopeKey;
    mountedRef.current = true;
    return () => {
      epochRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
      cancelLoadMore(true);
    };
  }, [scopeKey, cancelLoadMore]);

  const nextEpoch = useCallback(() => {
    controllerRef.current?.abort();
    epochRef.current += 1;
    cancelLoadMore(true);
    const epoch = epochRef.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    return { epoch, signal: controller.signal };
  }, [cancelLoadMore]);

  const isCurrent = useCallback((epoch: number) => {
    return mountedRef.current && epoch > 0 && epochRef.current === epoch;
  }, []);

  const resetLoadMore = useCallback(() => {
    cancelLoadMore(true);
  }, [cancelLoadMore]);

  const runLoadMore = useCallback(
    async (
      setLoadingMore: (loading: boolean) => void,
      task: (guard: LoadMoreGuard) => Promise<void>,
      onError?: (cause: unknown) => void,
    ) => {
      if (!mountedRef.current || loadMoreInFlightRef.current !== 0) return;
      const parentEpoch = epochRef.current;
      loadMoreTokenRef.current += 1;
      const token = loadMoreTokenRef.current;
      loadMoreInFlightRef.current = token;
      const controller = new AbortController();
      loadMoreControllerRef.current = controller;
      resetLoadingMoreRef.current = () => setLoadingMore(false);
      const isTaskCurrent = () =>
        mountedRef.current &&
        epochRef.current === parentEpoch &&
        loadMoreTokenRef.current === token;
      setLoadingMore(true);
      try {
        await task({ signal: controller.signal, isCurrent: isTaskCurrent });
      } catch (cause) {
        if (isTaskCurrent() && !isAbortLikeError(cause)) {
          onError?.(cause);
        }
      } finally {
        if (loadMoreInFlightRef.current === token) {
          loadMoreInFlightRef.current = 0;
          loadMoreControllerRef.current = null;
          resetLoadingMoreRef.current = null;
          if (mountedRef.current) {
            setLoadingMore(false);
          }
        }
      }
    },
    [],
  );

  return useMemo(
    () => ({ nextEpoch, isCurrent, resetLoadMore, runLoadMore }),
    [nextEpoch, isCurrent, resetLoadMore, runLoadMore],
  );
}
