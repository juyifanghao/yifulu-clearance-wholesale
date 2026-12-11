import {
  formatAfterSalesTimelineNote,
  normalizeAfterSalesSearchQuery,
} from "../../../domain/afterSalesTimeline";
import type {
  MerchantAfterSalesDetail,
  MerchantStorefrontView,
} from "../../../queries/merchantQueries";
import { shortCode } from "../../../utils/format";

/** 商家端售后列表筛选页签类型 */
export type AfterSalesTab =
  | "ALL"
  | "PENDING"
  | "RETURN"
  | "APPROVED"
  | "REFUND"
  | "DISPUTE"
  | "DONE";

/** 售后单状态展示元数据 */
export interface AfterSalesStateMeta {
  label: string;
  tone: "orange" | "blue" | "green" | "red" | "gray";
  tab: Exclude<AfterSalesTab, "ALL">;
}

/** 商家退货验货处置动作 */
export type AfterSalesInspectDecision =
  | "accept"
  | "reject"
  | "acceptAndRefund";

/** 各页签计数汇总 */
export type AfterSalesTabCounts = Record<AfterSalesTab, number>;

/** 售后状态到中文文案、徽标色调与归属页签的映射 */
export const STATE_META: Record<string, AfterSalesStateMeta> = {
  APPLIED: { label: "待商家初审", tone: "orange", tab: "PENDING" },
  RETURN_REQUIRED: { label: "待买家退货", tone: "blue", tab: "RETURN" },
  RETURN_IN_TRANSIT: { label: "退货待验货", tone: "orange", tab: "RETURN" },
  APPROVED: { label: "待发起退款", tone: "blue", tab: "APPROVED" },
  DISPUTED: { label: "平台仲裁中", tone: "red", tab: "DISPUTE" },
  REJECTED: { label: "商家已驳回", tone: "orange", tab: "DISPUTE" },
  REFUNDING: { label: "退款处理中", tone: "blue", tab: "REFUND" },
  REFUNDED: { label: "已退款完结", tone: "green", tab: "DONE" },
  CLOSED: { label: "已关闭", tone: "gray", tab: "DONE" },
};

/** 仅退款初审同意快捷话术 */
export const APPROVE_PRESETS_REFUND = [
  "核实属实，同意处理",
  "协商一致，同意按申请金额退款",
];

/** 退货退款初审同意快捷话术 */
export const APPROVE_PRESETS_RETURN = [
  "同意退货，请寄回并填写单号",
  "核实属实，请包装完好寄回仓库",
];

/** 商家初审驳回常用原因 */
export const REJECT_PRESETS = [
  "商品完好无质量问题",
  "清仓已明示瑕疵不支持退换",
  "签收超期不符售后条件",
];

/** 退货拆箱验货常用验收记录 */
export const INSPECT_PRESETS = [
  "退货包裹已拆箱核验无误，同意退款",
  "退回商品数量与成色核对一致",
];

/** 退货验货默认验收记录 */
export const DEFAULT_INSPECT_NOTE = INSPECT_PRESETS[0];

/** 根据售后状态获取元数据，未知状态回落至 APPLIED */
export function resolveAfterSalesStateMeta(state: string): AfterSalesStateMeta {
  return STATE_META[state] ?? STATE_META.APPLIED;
}

/** 根据售后类型返回对应的初审同意快捷话术 */
export function getApprovePresets(
  type: MerchantAfterSalesDetail["type"],
): readonly string[] {
  return type === "RETURN_REFUND"
    ? APPROVE_PRESETS_RETURN
    : APPROVE_PRESETS_REFUND;
}

/** 解析单条工单所属页签：7 天申诉窗内的 REJECTED 归入「申诉 / 仲裁」而非「已完结」，DISPUTED 归入「申诉 / 仲裁」而非「待初审」。 */
export function resolveAfterSalesCaseTab(
  item: Pick<MerchantAfterSalesDetail, "state" | "reviewDeadline">,
  nowMs = Date.now(),
): Exclude<AfterSalesTab, "ALL"> {
  if (item.state === "REJECTED") {
    if (item.reviewDeadline) {
      const deadlineMs = Date.parse(item.reviewDeadline);
      if (Number.isFinite(deadlineMs) && deadlineMs <= nowMs) {
        return "DONE";
      }
    }
    return "DISPUTE";
  }
  return resolveAfterSalesStateMeta(item.state).tab;
}

/** 格式化时间线备注（复用共享脱敏与短码规则） */
export function formatTimelineNote(note: string, action?: string): string {
  return formatAfterSalesTimelineNote(note, action);
}

/** 统计各页签对应的售后工单数量 */
export function computeAfterSalesCounts(
  cases: ReadonlyArray<MerchantAfterSalesDetail>,
  nowMs = Date.now(),
): AfterSalesTabCounts {
  const result: AfterSalesTabCounts = {
    ALL: cases.length,
    PENDING: 0,
    RETURN: 0,
    APPROVED: 0,
    REFUND: 0,
    DISPUTE: 0,
    DONE: 0,
  };
  for (const c of cases) {
    const bucket = resolveAfterSalesCaseTab(c, nowMs);
    result[bucket] += 1;
  }
  return result;
}

/** 按页签和关键词筛选售后工单列表（自动剥离短码前导 `#`） */
export function filterAfterSalesCases(
  cases: ReadonlyArray<MerchantAfterSalesDetail>,
  tab: AfterSalesTab,
  query: string,
  nowMs = Date.now(),
): MerchantAfterSalesDetail[] {
  const normalizedQuery = normalizeAfterSalesSearchQuery(query);
  return cases.filter((item) => {
    const bucket = resolveAfterSalesCaseTab(item, nowMs);
    if (tab !== "ALL" && bucket !== tab) return false;
    if (normalizedQuery) {
      const hay = `${item.id} ${shortCode(item.id)} ${item.orderId} ${shortCode(item.orderId)} ${item.buyerDisplay ?? ""} ${item.orderLinesSummary} ${item.reason}`;
      if (!hay.toLowerCase().includes(normalizedQuery)) return false;
    }
    return true;
  });
}

/** 拼接商家默认退货收件地址摘要 */
export function formatReturnAddressSummary(
  storefront: MerchantStorefrontView | null | undefined,
): string {
  if (!storefront) return "";
  return [
    storefront.shopName,
    storefront.servicePhone,
    storefront.pickupAddress,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 解析列表行操作按钮文案与主按钮强调态 */
export function getAfterSalesRowActionMeta(state: string): {
  label: string;
  isPrimary: boolean;
} {
  if (state === "APPLIED") return { label: "处理售后", isPrimary: true };
  if (state === "RETURN_IN_TRANSIT") {
    return { label: "退货验货", isPrimary: true };
  }
  if (state === "APPROVED") return { label: "发起退款", isPrimary: true };
  return { label: "查看详情", isPrimary: false };
}

/** 校验商家初审提交参数并生成规范化结果 */
export function resolveReviewSubmission(params: {
  canReview: boolean;
  approve: boolean;
  alsoRequestRefund: boolean;
  reviewNote: string;
  type: MerchantAfterSalesDetail["type"];
}):
  | { ok: false; error: string }
  | {
      ok: true;
      effectiveReason: string;
      busyKey: "approve-refund" | "approve" | "reject";
      successMessage: string;
    } {
  if (!params.canReview) {
    return { ok: false, error: "当前岗位无售后审核权限" };
  }
  const trimmedReview = params.reviewNote.trim();
  if (!params.approve && !trimmedReview) {
    return { ok: false, error: "驳回售后申请必须选择或填写明确的驳回原因" };
  }
  if (trimmedReview.length > 1000) {
    return { ok: false, error: "处理说明或驳回原因最多 1000 个字符" };
  }
  const effectiveReason =
    trimmedReview ||
    (params.type === "RETURN_REFUND"
      ? "同意退货，请包装完好寄回并填写单号"
      : "核实属实，同意处理");
  const busyKey = params.alsoRequestRefund
    ? "approve-refund"
    : params.approve
      ? "approve"
      : "reject";
  const successMessage = !params.approve
    ? "已驳回该售后申请"
    : params.type === "RETURN_REFUND"
      ? "已同意退货申请，等待买家寄回商品"
      : params.alsoRequestRefund
        ? "已同意售后并生成正式退款单，移交财务打款"
        : "售后初审已通过，可继续发起退款申请";
  return { ok: true, effectiveReason, busyKey, successMessage };
}

/** 校验退货拆箱验货提交参数并生成规范化结果 */
export function resolveInspectSubmission(params: {
  canReview: boolean;
  inspectNote: string;
  decision: AfterSalesInspectDecision;
}):
  | { ok: false; error: string }
  | {
      ok: true;
      trimmedNote: string;
      alsoRequestRefund: boolean;
      busyKey: "inspect" | "inspect-refund";
      successMessage: string;
    } {
  if (!params.canReview) {
    return { ok: false, error: "当前岗位无退货验货权限" };
  }
  const trimmedNote = params.inspectNote.trim();
  if (!trimmedNote) {
    return { ok: false, error: "请填写退货实物验收记录" };
  }
  if (trimmedNote.length > 1000) {
    return { ok: false, error: "退货实物验收记录最多 1000 个字符" };
  }
  const alsoRequestRefund = params.decision === "acceptAndRefund";
  const successMessage =
    params.decision === "reject"
      ? "已记录验货拒收，买家可提交申诉"
      : alsoRequestRefund
        ? "验货通过并已生成正式退款单"
        : "退货验货已完成，现在可发起退款申请";
  return {
    ok: true,
    trimmedNote,
    alsoRequestRefund,
    busyKey: alsoRequestRefund ? "inspect-refund" : "inspect",
    successMessage,
  };
}
