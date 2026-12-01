import { useCallback, useEffect, useMemo, useState } from "react";

export type QueryErrorKind = "unauthorized" | "forbidden" | "network";

export interface QueryErrorInfo {
  kind: QueryErrorKind;
  status?: number;
  code?: string;
  message: string;
}

export type AsyncResourceState<T> =
  | { status: "loading"; data: T | null; error: null }
  | { status: "error"; data: T | null; error: QueryErrorInfo }
  | { status: "ready"; data: T; error: null };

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

export type SessionBootstrapDecision =
  | { action: "ignore" }
  | { action: "clear_session" }
  | { action: "keep_session_with_error"; error: QueryErrorInfo };

export function resolveSessionBootstrapError(
  cause: unknown,
): SessionBootstrapDecision {
  if (
    cause &&
    typeof cause === "object" &&
    ((cause as { staleSession?: unknown }).staleSession === true ||
      (cause as { code?: unknown }).code === "STALE_SESSION")
  ) {
    return { action: "ignore" };
  }
  const info = classifyQueryError(
    cause,
    "网络连接异常或服务暂时不可用，无法核验当前登录状态",
  );
  if (info.kind === "unauthorized") {
    return { action: "clear_session" };
  }
  return { action: "keep_session_with_error", error: info };
}

export class RequestEpochController {
  private epoch = 0;
  private mounted = true;
  private primaryController: AbortController | null = null;
  private childControllers = new Set<AbortController>();

  private abortAll(): void {
    this.primaryController?.abort();
    this.primaryController = null;
    for (const child of this.childControllers) {
      child.abort();
    }
    this.childControllers.clear();
  }

  markMounted(): void {
    this.mounted = true;
  }

  invalidate(): void {
    this.epoch += 1;
    this.abortAll();
  }

  dispose(): void {
    this.mounted = false;
    this.invalidate();
  }

  nextEpoch(): { epoch: number; signal: AbortSignal } {
    this.abortAll();
    this.epoch += 1;
    const controller = new AbortController();
    this.primaryController = controller;
    return { epoch: this.epoch, signal: controller.signal };
  }

  branchRequest(): { epoch: number; signal: AbortSignal; finish: () => void } {
    if (this.epoch === 0) {
      this.epoch = 1;
    }
    const epoch = this.epoch;
    const controller = new AbortController();
    this.childControllers.add(controller);
    return {
      epoch,
      signal: controller.signal,
      finish: () => {
        this.childControllers.delete(controller);
      },
    };
  }

  isCurrent(epoch: number): boolean {
    return this.mounted && epoch > 0 && this.epoch === epoch;
  }
}

export function useRequestEpoch(scopeKey: string): {
  nextEpoch: () => { epoch: number; signal: AbortSignal };
  branchRequest: () => { epoch: number; signal: AbortSignal; finish: () => void };
  isCurrent: (epoch: number) => boolean;
} {
  const [controller] = useState(() => new RequestEpochController());

  useEffect(() => {
    controller.markMounted();
    return () => {
      controller.invalidate();
    };
  }, [controller, scopeKey]);

  useEffect(() => {
    controller.markMounted();
    return () => {
      controller.dispose();
    };
  }, [controller]);

  const nextEpoch = useCallback(() => controller.nextEpoch(), [controller]);
  const branchRequest = useCallback(
    () => controller.branchRequest(),
    [controller],
  );
  const isCurrent = useCallback(
    (epoch: number) => controller.isCurrent(epoch),
    [controller],
  );

  return useMemo(
    () => ({ nextEpoch, branchRequest, isCurrent }),
    [nextEpoch, branchRequest, isCurrent],
  );
}
