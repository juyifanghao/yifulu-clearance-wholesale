export interface VoucherPreferenceCandidate {
  state: string;
  submittedAt?: string | null;
  version?: number | null;
}

/**
 * 统一对公转账水单展示优先级（与小程序 #242 语义对齐）：
 * 1. SUBMITTED 严格优先于非 SUBMITTED；
 * 2. 同优先级按 submittedAt 降序（优先按解析纪元毫秒比较，避免 Instant .500Z 与 Z 字典序错判）；
 * 3. 同时间戳按 version 严格大于（>），绝不以 >= 反向覆盖倒序列表中的较新水单。
 */
export function shouldPreferVoucher(
  candidate: VoucherPreferenceCandidate,
  current: VoucherPreferenceCandidate | undefined,
): boolean {
  if (!current) return true;
  const rank = (state: string) =>
    state === "PRE_VERIFIED" ? 2 : state === "SUBMITTED" ? 1 : 0;
  const candRank = rank(candidate.state);
  const curRank = rank(current.state);
  if (candRank !== curRank) return candRank > curRank;

  const candTime = String(candidate.submittedAt ?? "").trim();
  const curTime = String(current.submittedAt ?? "").trim();
  if (candTime !== curTime) {
    const candMs = candTime ? Date.parse(candTime) : Number.NaN;
    const curMs = curTime ? Date.parse(curTime) : Number.NaN;
    if (Number.isFinite(candMs) && Number.isFinite(curMs) && candMs !== curMs) {
      return candMs > curMs;
    }
    return candTime > curTime;
  }

  return Number(candidate.version ?? 0) > Number(current.version ?? 0);
}

/** 财务列表水单状态中文标签，区分待核验 / 初核待复核 / 已通过 / 已驳回 / 已关闭。 */
export function voucherStatusLabel(state?: string | null): string {
  switch (String(state ?? "").trim().toUpperCase()) {
    case "SUBMITTED":
      return "待核验水单";
    case "PRE_VERIFIED":
      return "初核通过（待二次复核）";
    case "VERIFIED":
    case "APPROVED":
      return "已通过";
    case "REJECTED":
      return "已驳回";
    case "CLOSED":
      return "已关闭";
    default:
      return "已审核";
  }
}
