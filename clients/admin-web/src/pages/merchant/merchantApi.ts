import {
  type ApiClientError,
  isRecord,
  normalizePageResponse,
  unwrapJsonResponse,
} from "../../services/apiBoundary";
import {
  captureSessionSnapshot,
  handleAccountDisabledForSnapshot,
  handleUnauthorizedForSnapshot,
  isPublicAuthPath,
  readActiveSessionToken,
} from "../../services/sessionGuard";
import { fetchJsonRequest } from "../../services/webTransport";
import {
  buildSurfaceErrorDictionary,
  formatSurfaceError,
} from "../../domain/errorCatalog";
import type {
  CommandName,
  CommandPayloads,
  DeliveryMethod,
  FulfillmentMode,
  SellerType,
} from "../../generated/contracts";
import {
  api,
  getSessionEpoch,
  registerSessionResetListener,
} from "../../services/api";
import type { LiveUser, ProductStatus } from "../../types";

export type { DeliveryMethod, FulfillmentMode, SellerType };

export interface PagedResult<T> {
  items: T[];
  nextCursor: string | null;
}

export const SELLER_TYPE_META: Record<
  SellerType,
  { label: string; tone: "orange" | "blue" | "green"; desc: string }
> = {
  SELF_OPERATED: {
    label: "自营",
    tone: "orange",
    desc: "平台自营直管主体",
  },
  FACTORY: {
    label: "工厂",
    tone: "blue",
    desc: "源头生产工厂主体",
  },
  MERCHANT: {
    label: "商家",
    tone: "green",
    desc: "认证经营商家主体",
  },
};

export function normalizeSellerType(value: unknown): SellerType {
  if (
    value === "SELF_OPERATED" ||
    value === "FACTORY" ||
    value === "MERCHANT"
  ) {
    return value;
  }
  return "MERCHANT";
}

export const EXPRESS_CARRIER_OPTIONS: Array<{ name: string; code: string }> = [
  { name: "顺丰速运", code: "SF" },
  { name: "中通快递", code: "ZTO" },
  { name: "圆通速递", code: "YTO" },
  { name: "申通快递", code: "STO" },
  { name: "韵达快递", code: "YD" },
  { name: "极兔速递", code: "JTSD" },
  { name: "京东物流", code: "JD" },
  { name: "德邦快递", code: "DBL" },
  { name: "EMS", code: "EMS" },
  { name: "跨越速运", code: "KYE" },
  { name: "安能物流", code: "ANE" },
];

export function resolveCarrierCode(carrierName?: string | null): string {
  if (!carrierName) return "";
  const trimmed = carrierName.trim();
  if (!trimmed) return "";
  const upper = trimmed.toUpperCase();
  const exact = EXPRESS_CARRIER_OPTIONS.find(
    (opt) => opt.name === trimmed || opt.code === upper,
  );
  if (exact) return exact.code;
  if (trimmed.includes("顺丰")) return "SF";
  if (trimmed.includes("中通")) return "ZTO";
  if (trimmed.includes("圆通")) return "YTO";
  if (trimmed.includes("申通")) return "STO";
  if (trimmed.includes("韵达")) return "YD";
  if (trimmed.includes("极兔")) return "JTSD";
  if (trimmed.includes("京东")) return "JD";
  if (trimmed.includes("德邦")) return "DBL";
  if (trimmed.includes("邮政") || upper.includes("EMS")) return "EMS";
  if (trimmed.includes("跨越")) return "KYE";
  if (trimmed.includes("安能")) return "ANE";
  return "";
}

export const MERCHANT_ERROR_MESSAGES = buildSurfaceErrorDictionary("merchant");

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return (
    candidate.name === "AbortError" ||
    candidate.code === "ERR_CANCELED" ||
    candidate.code === 20
  );
}

export function formatMerchantError(
  error: unknown,
  fallback = "提交未成功，请核对信息后重试",
): string {
  return formatSurfaceError(error, "merchant", fallback);
}

export function mapListingStatus(rawState: unknown): ProductStatus {
  const value = String(rawState ?? "");
  if (value === "PUBLISHED") return "PUBLISHED";
  if (value === "REJECTED") return "REJECTED";
  if (value === "SUSPENDED") return "SUSPENDED";
  return "PENDING_REVIEW";
}

export async function merchantRequest<T>(
  path: string,
  init: RequestInit = {},
  strictCommandEnvelope = false,
): Promise<T> {
  const snapshot = captureSessionSnapshot();
  const tok = readActiveSessionToken();
  const reqEpoch = getSessionEpoch();
  const allowSessionExpiry = !isPublicAuthPath(path);
  const response = await fetchJsonRequest(path, init, {
    bearerToken: tok,
  });
  return unwrapJsonResponse<T>(response, {
    surface: "merchant",
    strictCommandEnvelope,
    onUnauthorized: () => {
      if (!allowSessionExpiry || getSessionEpoch() !== reqEpoch || !snapshot.token) {
        return;
      }
      handleUnauthorizedForSnapshot(snapshot, () => {
        api.clearSession();
      });
    },
    onAccountDisabled: () => {
      if (!allowSessionExpiry || getSessionEpoch() !== reqEpoch || !snapshot.token) {
        return;
      }
      handleAccountDisabledForSnapshot(snapshot, () => {
        api.clearSession();
      });
    },
    fallbackRateLimitCode: true,
  });
}

export async function merchantCommandWithKey<
  N extends CommandName,
  T = unknown,
>(name: N, payload: CommandPayloads[N], idempotencyKey: string): Promise<T> {
  return merchantRequest<T>(
    `/api/commands/${name}`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(payload),
    },
    true,
  );
}

export async function merchantQueryPage<T = unknown>(params: {
  view: string;
  scope?: "platform" | "merchant" | "supplier" | "buyer";
  merchantId?: string;
  supplierId?: string;
  state?: string;
  orderId?: string;
  cursor?: string | null;
  enrich?: boolean;
  signal?: AbortSignal;
}): Promise<PagedResult<T>> {
  const qs = new URLSearchParams({
    view: params.view,
    scope: params.scope ?? "merchant",
  });
  if (params.merchantId) qs.set("merchantId", params.merchantId);
  if (params.supplierId) qs.set("supplierId", params.supplierId);
  if (params.state) qs.set("state", params.state);
  if (params.orderId) qs.set("orderId", params.orderId);
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.enrich) qs.set("enrich", "true");
  const raw = await merchantRequest<unknown>(`/api/query?${qs.toString()}`, {
    signal: params.signal,
  });
  return normalizePageResponse<T>(raw);
}

let cachedResolvedMerchantId = "";
let cachedResolvedToken = "";

export async function resolveCurrentMerchantId(
  signal?: AbortSignal,
): Promise<string> {
  if (!api.isLive()) return "m-001";
  const tok = readActiveSessionToken();
  if (!tok) return "";
  if (cachedResolvedMerchantId && cachedResolvedToken === tok) {
    return cachedResolvedMerchantId;
  }
  const reqEpoch = getSessionEpoch();
  const user = await merchantRequest<LiveUser>("/api/me", { signal });
  if (reqEpoch !== getSessionEpoch() || readActiveSessionToken() !== tok) {
    return "";
  }
  const firstId = user?.merchants?.[0]?.id ? String(user.merchants[0].id) : "";
  if (firstId) {
    cachedResolvedMerchantId = firstId;
    cachedResolvedToken = tok;
  }
  return firstId;
}

export async function withMerchantError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isAbortError(error)) throw error;
    const wrapped: ApiClientError = new Error(formatMerchantError(error));
    if (isRecord(error)) {
      if (typeof error.code === "string") wrapped.code = error.code;
      if (typeof error.status === "number") wrapped.status = error.status;
      if (
        error.txOutcome === "COMMITTED" ||
        error.txOutcome === "REJECTED" ||
        error.txOutcome === "UNKNOWN"
      ) {
        wrapped.txOutcome = error.txOutcome;
      }
      if (typeof error.replayed === "boolean") wrapped.replayed = error.replayed;
      if (typeof error.requestId === "string") wrapped.requestId = error.requestId;
    }
    throw wrapped;
  }
}

export async function uploadProductImage(file: File): Promise<string> {
  if (!file || file.size <= 8) {
    throw new Error("图片文件为空或已损坏，请选择有效 PNG/JPG 图片");
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new Error("单张图片不能超过 2MB，请压缩后上传");
  }
  const lower = file.name.toLowerCase();
  let mediaType = file.type;
  if (mediaType === "image/jpg" || (!mediaType && /\.jpe?g$/.test(lower))) {
    mediaType = "image/jpeg";
  } else if (!mediaType && lower.endsWith(".png")) {
    mediaType = "image/png";
  }
  if (mediaType !== "image/png" && mediaType !== "image/jpeg") {
    throw new Error("仅支持 PNG 或 JPG 格式图片（单张最大 2MB）");
  }
  const normalizedFile =
    file.type === mediaType
      ? file
      : new File([file], file.name, { type: mediaType });
  try {
    const uploaded = await api.uploadEvidence(normalizedFile, "PRODUCT");
    return uploaded.id;
  } catch (error) {
    throw new Error(formatMerchantError(error, "图片上传失败，请检查文件格式"));
  }
}

const MAX_UNAVAILABLE_EVIDENCE_IDS = 500;
const unavailableEvidenceIds = new Set<string>();

registerSessionResetListener(() => {
  unavailableEvidenceIds.clear();
  cachedResolvedMerchantId = "";
  cachedResolvedToken = "";
});

export async function fetchAuthorizedEvidenceUrl(
  evidenceId: string,
): Promise<string | null> {
  if (!evidenceId) return null;
  const cached = api.getCachedEvidenceUrl(evidenceId);
  if (cached) return cached;
  if (!api.isLive() || unavailableEvidenceIds.has(evidenceId)) return null;
  if (!api.hasSession()) return null;
  const reqEpoch = getSessionEpoch();
  try {
    const objectUrl = await api.fetchEvidenceObjectUrl(evidenceId);
    if (reqEpoch !== getSessionEpoch()) {
      URL.revokeObjectURL(objectUrl);
      return null;
    }
    api.cacheEvidenceUrl(evidenceId, objectUrl, reqEpoch);
    return objectUrl;
  } catch (error) {
    if (reqEpoch === getSessionEpoch() && !isAbortError(error)) {
      while (
        !unavailableEvidenceIds.has(evidenceId) &&
        unavailableEvidenceIds.size >= MAX_UNAVAILABLE_EVIDENCE_IDS
      ) {
        const oldest = unavailableEvidenceIds.values().next().value;
        if (oldest === undefined) break;
        unavailableEvidenceIds.delete(oldest);
      }
      unavailableEvidenceIds.add(evidenceId);
    }
    return null;
  }
}
