import { parseYuanToCents } from "../../../domain/money";
import type { AfterSalesItem } from "../../../types";
import type { MerchantAfterSalesDetail } from "../api/merchantAfterSalesApi";

/** 非实时模式下的离线演示售后详情回退数据 */
export function fallbackMockDetails(
  items: AfterSalesItem[],
  merchantId: string,
): MerchantAfterSalesDetail[] {
  if (items.length === 0) {
    return [
      {
        id: "as_261124_01",
        version: 0,
        ownerId: "buyer_01",
        buyerDisplay: "南昌恒远机电设备部",
        merchantId,
        orderId: "ORD20261120001",
        type: "REFUND_ONLY",
        quantities: { line_1: 2 },
        lineCents: { line_1: 17800 },
        freightCents: 0,
        totalRefundCents: 17800,
        reason: "临时调整工地采购数量，未拆封部分协商退回货款",
        evidenceIds: [],
        state: "APPLIED",
        decisionReason: "",
        returnCarrier: "",
        returnTracking: "",
        createdAt: "今天 10:15",
        reviewDeadline: "2026-11-26 10:15",
        timeline: [
          {
            occurredAt: "今天 10:15",
            actorId: "buyer_01",
            actorRole: "BUYER",
            action: "OPENED",
            targetState: "APPLIED",
            note: "提交仅退款申请",
          },
        ],
        orderLinesSummary: "电动车头盔 男女通用 × 2",
        orderTotalCents: 35600,
      },
      {
        id: "as_261123_02",
        version: 0,
        ownerId: "buyer_02",
        buyerDisplay: "赣州万象商贸有限公司",
        merchantId,
        orderId: "ORD20261119008",
        type: "RETURN_REFUND",
        quantities: { line_1: 20 },
        lineCents: { line_1: 27000 },
        freightCents: 0,
        totalRefundCents: 27000,
        reason: "尺码选错需寄回仓库退换",
        evidenceIds: [],
        state: "APPLIED",
        decisionReason: "",
        returnCarrier: "",
        returnTracking: "",
        createdAt: "昨天 16:40",
        reviewDeadline: "2026-11-25 16:40",
        timeline: [
          {
            occurredAt: "昨天 16:40",
            actorId: "buyer_02",
            actorRole: "BUYER",
            action: "OPENED",
            targetState: "APPLIED",
            note: "提交退货退款申请",
          },
        ],
        orderLinesSummary: "大码冰丝无痕背心 × 20",
        orderTotalCents: 27000,
      },
    ];
  }
  return items.map((item) => ({
    id: item.id,
    version: 0,
    ownerId: item.buyer,
    buyerDisplay: item.buyer,
    merchantId,
    orderId: item.order,
    type: "REFUND_ONLY",
    quantities: { line_1: 1 },
    lineCents: { line_1: 15000 },
    freightCents: 0,
    totalRefundCents: parseYuanToCents(item.amount ?? 150) ?? 0,
    reason: item.reason,
    evidenceIds: [],
    state:
      item.status === "待处理"
        ? "APPLIED"
        : item.status === "平台介入"
          ? "DISPUTED"
          : item.status === "处理中"
            ? "APPROVED"
            : "REFUNDED",
    decisionReason: "",
    returnCarrier: "",
    returnTracking: "",
    createdAt: item.time,
    reviewDeadline: "",
    timeline: [],
    orderLinesSummary: item.item,
    orderTotalCents: parseYuanToCents(item.amount ?? 150) ?? 0,
  }));
}
