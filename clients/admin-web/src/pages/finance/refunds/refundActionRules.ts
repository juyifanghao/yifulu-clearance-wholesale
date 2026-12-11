import type { HealthStatus, PlatformRefundItem } from "../../../types";

/** 微信退款滞留 UNKNOWN 超过 24 小时后，允许独立财务凭线下银行回单收口（与后端 RefundOrder.DEFAULT_UNKNOWN_OFFLINE_RESOLVE_AFTER 对齐）。 */
export const UNKNOWN_REFUND_OFFLINE_RESOLVE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** 财务退款回执 / 线下打款流水号最大字符数（与后端 Checks.text(..., 160) 严格一致）。 */
export const MAX_REFUND_REFERENCE_LENGTH = 160;

/** 校验退款回执/线下打款流水号：严禁静默截断，超 160 字符显式拦截报错。 */
export function validateRefundReference(
  raw: string,
  emptyMessage = "请填写线下打款银行流水或转账凭证号",
  tooLongMessage = "线下打款银行流水或转账凭证号最多 160 个字符，请精简后重试",
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: emptyMessage };
  }
  if (trimmed.length > MAX_REFUND_REFERENCE_LENGTH) {
    return { ok: false, error: tooLongMessage };
  }
  return { ok: true, value: trimmed };
}

export type RefundOfflineCandidate = Pick<
  PlatformRefundItem,
  "state" | "authorizedAt" | "requestedBy" | "authorizedBy"
> & {
  updatedAt?: string | null;
};

/** 判断微信退款单是否滞留 UNKNOWN 超过 24 小时，符合线下收口条件。 */
export function isStaleUnknownWechatRefund(
  refund: RefundOfflineCandidate,
  isWechat: boolean,
  nowMs = Date.now(),
): boolean {
  if (!isWechat || refund.state !== "UNKNOWN") {
    return false;
  }
  const timestamp = refund.authorizedAt || refund.updatedAt;
  if (!timestamp) {
    return false;
  }
  const parsedMs = Date.parse(timestamp);
  if (!Number.isFinite(parsedMs)) {
    return false;
  }
  return nowMs - parsedMs >= UNKNOWN_REFUND_OFFLINE_RESOLVE_WINDOW_MS;
}

/** 判断退款单是否应展示「登记线下退款收口」入口（ABNORMAL 或超 24h 的微信 UNKNOWN）。 */
export function canShowOfflineResolveEntry(
  refund: RefundOfflineCandidate,
  isWechat: boolean,
  nowMs = Date.now(),
): boolean {
  return (
    refund.state === "ABNORMAL" ||
    isStaleUnknownWechatRefund(refund, isWechat, nowMs)
  );
}

export interface RefundRowActionPolicy {
  isAbnormal: boolean;
  isStaleUnknown: boolean;
  canOfflineResolve: boolean;
  actionable: boolean;
  selfRequestedBlocked: boolean;
  selfAuthorizedBlocked: boolean;
  offlineMakerCheckerBlocked: boolean;
  offlineMakerCheckerReason?: string;
  onlineDisabledReason?: string;
  offlineDisabledReason?: string;
}

/** 计算财务退款列表单行线上执行与线下收口的可用性及前置禁用原因。 */
export function evaluateRefundRowActions(params: {
  refund: RefundOfflineCandidate;
  isWechat: boolean;
  paymentMissing: boolean;
  canVerify: boolean;
  makerCheckerBlocked: boolean;
  currentUserId?: string;
  health: HealthStatus | null;
  nowMs?: number;
}): RefundRowActionPolicy {
  const {
    refund,
    isWechat,
    paymentMissing,
    canVerify,
    makerCheckerBlocked,
    currentUserId,
    health,
    nowMs = Date.now(),
  } = params;

  const isAbnormal = refund.state === "ABNORMAL";
  const isStaleUnknown = isStaleUnknownWechatRefund(refund, isWechat, nowMs);
  const canOfflineResolve = isAbnormal || isStaleUnknown;
  const actionable =
    refund.state === "REQUESTED" ||
    refund.state === "EXECUTING" ||
    refund.state === "UNKNOWN";

  const isSelfRequested = Boolean(
    currentUserId && refund.requestedBy && refund.requestedBy === currentUserId,
  );
  const isSelfAuthorized = Boolean(
    currentUserId &&
      refund.authorizedBy &&
      refund.authorizedBy === currentUserId,
  );

  const selfRequestedBlocked = Boolean(
    refund.state === "REQUESTED" && isSelfRequested,
  );
  const selfAuthorizedBlocked = Boolean(canOfflineResolve && isSelfAuthorized);
  const offlineMakerCheckerBlocked = Boolean(
    canOfflineResolve && (isSelfRequested || isSelfAuthorized),
  );
  const offlineMakerCheckerReason = !offlineMakerCheckerBlocked
    ? undefined
    : isSelfRequested
      ? "本人发起的退款需另一位财务复核"
      : "原授权复核人不可自审线下收口，需另一位独立财务复核";

  const onlineWechatUnavailable =
    isWechat && !health?.wechatPayments && !health?.wechatPaySimulator;

  const onlineDisabledReason = !canVerify
    ? "需财务核验权限"
    : paymentMissing
      ? "正在读取原收款渠道信息，请稍候或刷新账单"
      : makerCheckerBlocked
        ? "不能确认本人或所属商家的退款"
        : selfRequestedBlocked
          ? "本人发起的退款需另一位财务复核"
          : onlineWechatUnavailable
            ? "当前未启用微信退款通道"
            : undefined;

  // 纯线下银行打款收口不依赖在线微信支付通道
  const offlineDisabledReason = !canVerify
    ? "需财务核验权限"
    : paymentMissing
      ? "正在读取原收款渠道信息，请稍候或刷新账单"
      : makerCheckerBlocked
        ? "不能确认本人或所属商家的退款"
        : offlineMakerCheckerReason;

  return {
    isAbnormal,
    isStaleUnknown,
    canOfflineResolve,
    actionable,
    selfRequestedBlocked,
    selfAuthorizedBlocked,
    offlineMakerCheckerBlocked,
    offlineMakerCheckerReason,
    onlineDisabledReason,
    offlineDisabledReason,
  };
}
