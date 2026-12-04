import type { AfterSalesItem } from "../../../types";

export const MOCK_AFTERSALES_ITEMS: AfterSalesItem[] = [
  {
    id: "AS-20261116003",
    order: "YL202611150021",
    buyer: "宁波拾光便利店",
    item: "不锈钢操作台与货架整批",
    reason: "与描述不符",
    status: "待处理",
    time: "今天 10:20",
    rawState: "APPLIED",
    type: "REFUND_ONLY",
    amount: 320,
  },
  {
    id: "AS-20261115008",
    order: "YL202611130006",
    buyer: "青岛麦田咖啡",
    item: "二手立式冰柜 500L",
    reason: "商品有运输损伤",
    status: "平台介入",
    time: "昨天 16:42",
    rawState: "DISPUTED",
    type: "REFUND_ONLY",
    amount: 150,
  },
  {
    id: "AS-20261114002",
    order: "YL202611140009",
    buyer: "王女士",
    item: "黑色展示架",
    reason: "少发 2 件",
    status: "已处理",
    time: "11-14 11:30",
    rawState: "REFUNDED",
    type: "REFUND_ONLY",
    amount: 88,
  },
];

export function summarizeAfterSalesItems(items: AfterSalesItem[]) {
  return {
    pending: items.filter((item) => item.status === "待处理").length,
    disputed: items.filter((item) => item.status === "平台介入").length,
    inProgress: items.filter((item) => item.status === "处理中").length,
    resolved: items.filter((item) => item.status === "已处理").length,
    totalAmount: items.reduce((sum, item) => sum + (item.amount ?? 0), 0),
  };
}

export function filterAfterSalesItems(
  items: AfterSalesItem[],
  tab: string,
  typeFilter: string,
  query: string,
): AfterSalesItem[] {
  const trimmed = query.trim().toLowerCase();
  return items.filter((item) => {
    if (tab !== "全部" && item.status !== tab) return false;
    if (
      typeFilter !== "全部类型" &&
      (typeFilter === "退货退款"
        ? item.type !== "RETURN_REFUND"
        : item.type === "RETURN_REFUND")
    ) {
      return false;
    }
    if (trimmed) {
      const hay =
        `${item.id}${item.order}${item.buyer}${item.item}${item.reason}`.toLowerCase();
      if (!hay.includes(trimmed)) return false;
    }
    return true;
  });
}
