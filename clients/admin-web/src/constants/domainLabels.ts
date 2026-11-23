import type { Merchant } from "../types";

export const PAYMENT_STATE_LABEL: Record<string, string> = {
  PAID: "已支付",
  PENDING: "待支付",
  UNPAID: "待支付",
  REFUNDED: "已全额退款",
  PARTIAL_REFUNDED: "部分退款",
  CLOSED: "已关闭",
};

export const AFTERSALES_RAW_LABEL: Record<string, string> = {
  APPLIED: "待初审",
  REJECTED: "已驳回",
  DISPUTED: "争议待裁决",
  RETURN_REQUIRED: "待买家寄回",
  RETURN_IN_TRANSIT: "退货运输中",
  APPROVED: "待生成退款单",
  REFUNDING: "退款执行中",
  REFUNDED: "已退款完结",
  CLOSED: "买家已撤回",
};

export const AFTERSALES_STATE_EXPLAIN: Record<string, string> = {
  APPLIED:
    "买家已提交售后申请，等待商家初审；若商家驳回且买家发起申诉，将由平台介入裁决。",
  REJECTED:
    "该售后申请已被驳回，买家可在申诉有效期内补充说明申请平台介入。",
  DISPUTED: "买家已申请平台介入，请核查双方举证材料后做出裁决。",
  RETURN_REQUIRED: "已同意退货退款，等待买家填写退货物流单号。",
  RETURN_IN_TRANSIT: "买家已寄出退货商品，等待商家收货验货。",
  APPROVED: "售后申请已通过，可生成退款单交由财务执行打款。",
  REFUNDING: "已生成退款单，等待财务在「财务与对账」中完成退款确认。",
  REFUNDED: "退款已确认到账，本笔售后已完成。",
  CLOSED: "买家已主动撤回售后申请。",
};

export const ACTOR_ROLE_LABEL: Record<string, string> = {
  BUYER: "采购买家",
  MERCHANT: "商家客服",
  PLATFORM: "平台仲裁",
  FINANCE: "平台财务",
  SYSTEM: "系统",
};

export const MERCHANT_ACTOR_ROLE_LABEL: Record<string, string> = {
  ...ACTOR_ROLE_LABEL,
  MERCHANT: "本店客服",
};

export const ROLE_CODE_LABEL: Record<string, string> = {
  ADMIN: "系统管理员",
  REVIEWER: "商品与准入审核员",
  FINANCE: "财务核验员",
  SUPPORT: "售后与客服专员",
  OWNER: "店铺主账号",
};

export const MERCHANT_STATUS_LABEL: Record<Merchant["status"], string> = {
  ACTIVE: "营业中",
  PENDING: "待审核",
  SUSPENDED: "已暂停",
  REJECTED: "已驳回",
};

export const merchantStatusLabel = (status: Merchant["status"]): string =>
  MERCHANT_STATUS_LABEL[status] ?? "已驳回";

export const INVOICE_STATE_LABEL: Record<string, string> = {
  REQUESTED: "待开票",
  ISSUED: "已开票",
  REJECTED: "已驳回",
  RED_FLUSH_PENDING: "待红冲",
  RED_FLUSHED: "已红冲",
};

export const WECHAT_SHIPPING_SYNC_STATE_LABEL: Record<string, string> = {
  PENDING: "待同步",
  SYNCED: "已同步",
  SKIPPED_NON_WECHAT: "非微信支付跳过",
  SKIPPED_NOT_CONFIGURED: "未配置通道跳过",
  FAILED: "同步失败",
  DEAD: "重试耗尽",
};

export const formatPayeeAccount = (payeeRef?: string | null): string => {
  if (!payeeRef) return "默认结算户";
  if (payeeRef.includes("yifulu-self")) return "易富路自营结算户";
  if (payeeRef.includes("jinggong-factory")) return "精工五金工厂户";
  if (payeeRef.includes("huanan-merchant")) return "华南百货商行户";
  return payeeRef;
};

export const paymentChannelDisplay = (
  channel?: string,
  wechatPaySimulator?: boolean,
): string => {
  if (channel === "WECHAT") {
    return wechatPaySimulator ? "模拟微信支付（演示）" : "微信支付";
  }
  if (channel === "TEST") return "TEST 支付（演示）";
  if (channel === "BANK") return "银行对公转账";
  return channel || "未知渠道";
};

export const financePaymentStateDisplay = (state: string): string =>
  state === "SUCCEEDED"
    ? "已到账"
    : state === "PENDING"
      ? "待核验"
      : state === "CLOSED"
        ? "已关闭"
        : state;

export const financeRefundStateDisplay = (state: string): string =>
  state === "SUCCEEDED"
    ? "已退款"
    : state === "REQUESTED"
      ? "待执行"
      : state === "UNKNOWN"
        ? "待查证重试"
        : state;
