import type { AfterSalesItem } from "../../../types";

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
