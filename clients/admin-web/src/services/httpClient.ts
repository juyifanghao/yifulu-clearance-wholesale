import { formatSurfaceError, type ErrorSurface } from "../domain/errorCatalog";
import type {
  AdminResetPasswordRequestDTO,
  BindCredentialsRequestDTO,
  ChangePasswordRequestDTO,
  CommandName,
  CommandPayloads,
  CommandResultMap,
  EvidenceResponseDTO,
  KnownApiPath,
  LoginResultResponseDTO,
  ResolveApiPathResponse,
  UserAccountResponseDTO,
} from "../generated/contracts";
import { compressImageIfOversized } from "../utils/imageCompress";
import {
  classifyCommandOutcome,
  normalizePageResponse,
  unwrapJsonResponse,
  type ApiClientError,
} from "./apiBoundary";
import {
  applySession,
  clearSession,
  getAuthToken,
  registerSessionResetListener,
} from "./apiCore";
import {
  captureSessionSnapshot,
  getSessionEpoch,
  handleAccountDisabledForSnapshot,
  handleUnauthorizedForSnapshot,
  isPublicAuthPath,
} from "./sessionGuard";
import {
  generateTxKey,
  reconcilePendingCheckoutHandle,
  removeTxHandle,
  saveTxHandle,
  type CommandReceiptResult,
  type ReconcileCheckoutOutcome,
  type SaveTxHandleInput,
  type TxRecoveryHandle,
} from "./txRecoveryStore";
import {
  createBoundedIdempotencyPool,
  fetchJsonRequest,
  generateIdemKey,
  type BoundedIdempotencyPool,
} from "./webTransport";

export type ClientSurface = "buyer" | "merchant" | "platform" | "supplier";

export interface PagedResponse<T> {
  items: T[];
  nextCursor: string | null;
}

export interface HttpRequestOptions {
  surface?: ClientSurface;
  strictCommandEnvelope?: boolean;
  bearerToken?: string;
  baseUrl?: string;
  preserveSessionOnInvalidCredentials?: boolean;
}

export interface ExecuteCommandOptions {
  surface?: ClientSurface;
  idempotencyKey?: string;
  signal?: AbortSignal;
  baseUrl?: string;
  /**
   * 针对 `order.place` 等高价值写命令提供本地持久化恢复句柄（复用 txRecoveryStore.ts）。
   * 请求发出前落盘；仅在服务端明确返回 COMMITTED 或 REJECTED 时清除，网络超时/UNKNOWN 时保留供掉线对账。
   */
  txRecovery?: Omit<SaveTxHandleInput, "command" | "key">;
}

export interface UnifiedQueryPageParams {
  view: string;
  scope?: ClientSurface;
  surface?: ClientSurface;
  merchantId?: string;
  supplierId?: string;
  state?: string;
  orderId?: string;
  cursor?: string | null;
  enrich?: boolean;
  extraParams?: Readonly<
    Record<string, string | number | boolean | null | undefined>
  >;
  signal?: AbortSignal;
  baseUrl?: string;
}

const MAX_PENDING_HTTP_COMMAND_KEYS = 200;

export function resolveErrorSurface(surface: ClientSurface): ErrorSurface {
  return surface === "supplier" ? "merchant" : surface;
}

export function formatClientError(
  cause: unknown,
  surface: ClientSurface,
  fallback?: string,
): string {
  const errorSurface = resolveErrorSurface(surface);
  const defaultFallback =
    surface === "buyer"
      ? "操作未能完成，请稍后重试"
      : "提交未成功，请核对信息后重试";
  return formatSurfaceError(cause, errorSurface, fallback ?? defaultFallback, {
    rateLimitFallback: surface === "merchant" || surface === "supplier",
  });
}

export interface TypedHttpRequest {
  <P extends KnownApiPath>(
    path: P,
    init?: RequestInit,
    options?: HttpRequestOptions,
  ): Promise<ResolveApiPathResponse<P>>;
  <T = unknown>(
    path: string,
    init?: RequestInit,
    options?: HttpRequestOptions,
  ): Promise<T>;
}

export interface UnifiedHttpClient {
  readonly idempotencyPool: BoundedIdempotencyPool;
  request: TypedHttpRequest;
  queryPage: <T = unknown>(
    params: UnifiedQueryPageParams,
  ) => Promise<PagedResponse<T>>;
  command: <N extends CommandName, T = CommandResultMap[N]>(
    name: N,
    payload: CommandPayloads[N],
    options?: ExecuteCommandOptions,
  ) => Promise<T>;
  uploadEvidence: (
    file: File,
    purpose: string,
    options?: ExecuteCommandOptions,
  ) => Promise<EvidenceResponseDTO>;
  queryCommandReceipt: (
    commandName: string,
    idempotencyKey: string,
    options?: {
      quoteId?: string;
      surface?: ClientSurface;
      signal?: AbortSignal;
      baseUrl?: string;
    },
  ) => Promise<CommandReceiptResult>;
  reconcileCheckoutHandle: <TOrder>(
    userId: string,
    handle: TxRecoveryHandle,
    loadOrderDetail: (orderId: string) => Promise<TOrder | null>,
    surface?: ClientSurface,
  ) => Promise<ReconcileCheckoutOutcome<TOrder>>;
  changePassword: (
    payload: ChangePasswordRequestDTO,
    options?: HttpRequestOptions,
  ) => Promise<LoginResultResponseDTO>;
  bindCredentials: (
    payload: BindCredentialsRequestDTO,
    options?: HttpRequestOptions,
  ) => Promise<UserAccountResponseDTO>;
  adminResetPassword: (
    payload: AdminResetPasswordRequestDTO,
    options?: HttpRequestOptions,
  ) => Promise<UserAccountResponseDTO>;
}

async function readErrorCodeFromClone(response: Response): Promise<string> {
  if (typeof response.clone !== "function") {
    return "";
  }
  const cloned = response.clone();
  if (typeof cloned.text !== "function") {
    return "";
  }
  try {
    const raw = await cloned.text();
    if (!raw.trim()) return "";
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "code" in parsed) {
      const code = (parsed as { code?: unknown }).code;
      return typeof code === "string" ? code.trim() : "";
    }
    return "";
  } catch {
    return "";
  }
}

export interface CreateHttpClientDeps {
  onSessionExpiredReset?: () => void;
  maxIdempotencyEntries?: number;
  keyGenerator?: () => string;
}

export function createUnifiedHttpClient(
  deps: CreateHttpClientDeps = {},
): UnifiedHttpClient {
  const idempotencyPool = createBoundedIdempotencyPool(
    deps.maxIdempotencyEntries ?? MAX_PENDING_HTTP_COMMAND_KEYS,
    deps.keyGenerator ?? generateIdemKey,
  );
  const resetCallback = deps.onSessionExpiredReset ?? clearSession;

  const handleSessionTeardown = () => {
    idempotencyPool.clear();
    resetCallback();
  };

  function request<P extends KnownApiPath>(
    path: P,
    init?: RequestInit,
    options?: HttpRequestOptions,
  ): Promise<ResolveApiPathResponse<P>>;
  function request<T = unknown>(
    path: string,
    init?: RequestInit,
    options?: HttpRequestOptions,
  ): Promise<T>;
  async function request<T>(
    path: string,
    init: RequestInit = {},
    options: HttpRequestOptions = {},
  ): Promise<T> {
    const surface = options.surface ?? "platform";
    const errorSurface = resolveErrorSurface(surface);
    const snapshot = captureSessionSnapshot();
    const reqEpoch = getSessionEpoch();
    const activeToken =
      options.bearerToken !== undefined
        ? options.bearerToken
        : snapshot.token || getAuthToken();
    const allowSessionExpiry = !isPublicAuthPath(path);

    const response = await fetchJsonRequest(path, init, {
      bearerToken: activeToken,
      baseUrl: options.baseUrl,
    });
    let preserveSessionOn401 = false;
    if (response.status === 401 && options.preserveSessionOnInvalidCredentials) {
      preserveSessionOn401 =
        (await readErrorCodeFromClone(response)) === "INVALID_CREDENTIALS";
    }

    return unwrapJsonResponse<T>(response, {
      surface: errorSurface,
      strictCommandEnvelope: options.strictCommandEnvelope ?? false,
      fallbackRateLimitCode: surface === "merchant" || surface === "supplier",
      onUnauthorized: () => {
        if (
          !allowSessionExpiry ||
          preserveSessionOn401 ||
          !snapshot.token ||
          getSessionEpoch() !== reqEpoch
        ) {
          return;
        }
        handleUnauthorizedForSnapshot(snapshot, handleSessionTeardown);
      },
      onAccountDisabled: () => {
        if (
          !allowSessionExpiry ||
          !snapshot.token ||
          getSessionEpoch() !== reqEpoch
        ) {
          return;
        }
        handleAccountDisabledForSnapshot(snapshot, handleSessionTeardown);
      },
    });
  }

  async function queryPage<T = unknown>(
    params: UnifiedQueryPageParams,
  ): Promise<PagedResponse<T>> {
    const scope = params.scope ?? params.surface ?? "platform";
    const surface = params.surface ?? scope;
    const qs = new URLSearchParams({
      view: params.view,
      scope,
    });
    if (params.merchantId) qs.set("merchantId", params.merchantId);
    if (params.supplierId) qs.set("supplierId", params.supplierId);
    if (params.state) qs.set("state", params.state);
    if (params.orderId) qs.set("orderId", params.orderId);
    if (params.cursor) qs.set("cursor", params.cursor);
    if (params.enrich) qs.set("enrich", "true");
    if (params.extraParams) {
      for (const [key, rawValue] of Object.entries(params.extraParams)) {
        if (rawValue !== undefined && rawValue !== null && rawValue !== "") {
          qs.set(key, String(rawValue));
        }
      }
    }
    const raw = await request<unknown>(
      `/api/query?${qs.toString()}`,
      { signal: params.signal },
      { surface, baseUrl: params.baseUrl },
    );
    return normalizePageResponse<T>(raw);
  }

  async function command<N extends CommandName, T = CommandResultMap[N]>(
    name: N,
    payload: CommandPayloads[N],
    options: ExecuteCommandOptions = {},
  ): Promise<T> {
    const surface = options.surface ?? "platform";
    const serialized = JSON.stringify(payload);
    const fingerprint = `${surface}:${name}:${serialized}`;

    const explicitOrRecoveryKey =
      options.idempotencyKey?.trim() ||
      (options.txRecovery ? generateTxKey() : undefined);

    const { key: idempotencyKey, managed } = idempotencyPool.resolve(
      fingerprint,
      explicitOrRecoveryKey,
    );

    if (options.txRecovery) {
      saveTxHandle({
        ...options.txRecovery,
        command: name,
        key: idempotencyKey,
      });
    }

    try {
      const result = await request<T>(
        `/api/commands/${name}`,
        {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          body: serialized,
          signal: options.signal,
        },
        {
          surface,
          strictCommandEnvelope: true,
          baseUrl: options.baseUrl,
        },
      );
      if (managed) {
        idempotencyPool.drop(fingerprint, idempotencyKey);
      }
      if (options.txRecovery) {
        removeTxHandle(options.txRecovery.userId, idempotencyKey);
      }
      return result;
    } catch (cause) {
      const outcome = classifyCommandOutcome(cause);
      if (outcome === "REJECTED") {
        if (managed) {
          idempotencyPool.drop(fingerprint, idempotencyKey);
        }
        if (options.txRecovery) {
          removeTxHandle(options.txRecovery.userId, idempotencyKey);
        }
      }
      if (surface === "buyer") {
        const original = cause as ApiClientError | undefined;
        const translated: ApiClientError = new Error(
          formatClientError(cause, "buyer"),
        );
        translated.code = original?.code;
        translated.status = original?.status;
        translated.txOutcome = original?.txOutcome ?? "UNKNOWN";
        translated.replayed = original?.replayed;
        translated.requestId = original?.requestId;
        throw translated;
      }
      throw cause;
    }
  }

  function queryCommandReceipt(
    commandName: string,
    idempotencyKey: string,
    options: {
      quoteId?: string;
      surface?: ClientSurface;
      signal?: AbortSignal;
      baseUrl?: string;
    } = {},
  ): Promise<CommandReceiptResult> {
    const qs = new URLSearchParams({
      command: commandName,
      key: idempotencyKey,
    });
    if (options.quoteId) {
      qs.set("quoteId", options.quoteId);
    }
    return request<CommandReceiptResult>(
      `/api/command-receipts?${qs.toString()}`,
      { signal: options.signal },
      { surface: options.surface ?? "buyer", baseUrl: options.baseUrl },
    );
  }

  function reconcileCheckoutHandle<TOrder>(
    userId: string,
    handle: TxRecoveryHandle,
    loadOrderDetail: (orderId: string) => Promise<TOrder | null>,
    surface: ClientSurface = "buyer",
  ): Promise<ReconcileCheckoutOutcome<TOrder>> {
    return reconcilePendingCheckoutHandle<TOrder>(userId, handle, {
      queryCommandReceipt: (cmd, key, quoteId) =>
        queryCommandReceipt(cmd, key, { quoteId, surface }),
      loadOrderDetail,
    });
  }

  async function uploadEvidence(
    file: File,
    purpose: string,
    options: ExecuteCommandOptions = {},
  ): Promise<EvidenceResponseDTO> {
    const surface = options.surface ?? "platform";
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
    const fingerprint = `${surface}:evidence.upload:${purpose}:${uploadFile.name}:${uploadFile.size}:${uploadFile.lastModified}`;
    const { key: idempotencyKey, managed } = idempotencyPool.resolve(
      fingerprint,
      options.idempotencyKey?.trim(),
    );
    const formData = new FormData();
    formData.append("file", uploadFile, uploadFile.name);
    formData.append("purpose", purpose);

    try {
      const result = await request(
        "/api/evidence/upload",
        {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          body: formData,
          signal: options.signal,
        },
        {
          surface,
          strictCommandEnvelope: true,
          baseUrl: options.baseUrl,
        },
      );
      if (managed) {
        idempotencyPool.drop(fingerprint, idempotencyKey);
      }
      return result;
    } catch (cause) {
      const outcome = classifyCommandOutcome(cause);
      if (outcome === "REJECTED" && managed) {
        idempotencyPool.drop(fingerprint, idempotencyKey);
      }
      if (surface === "buyer") {
        const original = cause as ApiClientError | undefined;
        const translated: ApiClientError = new Error(
          formatClientError(cause, "buyer"),
        );
        translated.code = original?.code;
        translated.status = original?.status;
        translated.txOutcome = original?.txOutcome ?? "UNKNOWN";
        translated.replayed = original?.replayed;
        translated.requestId = original?.requestId;
        throw translated;
      }
      throw cause;
    }
  }

  async function changePassword(
    payload: ChangePasswordRequestDTO,
    options: HttpRequestOptions = {},
  ): Promise<LoginResultResponseDTO> {
    const result = await request<LoginResultResponseDTO>(
      "/api/auth/change-password",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      {
        ...options,
        surface: options.surface ?? "buyer",
        preserveSessionOnInvalidCredentials: true,
      },
    );
    if (!options.bearerToken && result.token) {
      applySession(result);
    }
    return result;
  }

  function bindCredentials(
    payload: BindCredentialsRequestDTO,
    options: HttpRequestOptions = {},
  ): Promise<UserAccountResponseDTO> {
    return request<UserAccountResponseDTO>(
      "/api/auth/bind-credentials",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      {
        ...options,
        surface: options.surface ?? "buyer",
      },
    );
  }

  function adminResetPassword(
    payload: AdminResetPasswordRequestDTO,
    options: HttpRequestOptions = {},
  ): Promise<UserAccountResponseDTO> {
    return request<UserAccountResponseDTO>(
      "/api/auth/admin/reset-password",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      {
        ...options,
        surface: options.surface ?? "platform",
      },
    );
  }

  return {
    idempotencyPool,
    request,
    queryPage,
    command,
    uploadEvidence,
    queryCommandReceipt,
    reconcileCheckoutHandle,
    changePassword,
    bindCredentials,
    adminResetPassword,
  };
}

export const httpClient: UnifiedHttpClient = createUnifiedHttpClient();

registerSessionResetListener(() => {
  httpClient.idempotencyPool.clear();
});
