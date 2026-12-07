import { formatShanghaiDate } from "../../../domain/dateTime";
import { centsToYuanInput, formatMoneyFromCents } from "../../../domain/money";
import type {
  FulfillmentDispatchItem,
  SupplierItem,
  SupplierReconciliationReport,
} from "../../../types";
import { downloadCsvFile } from "../../../utils/csv";
import { shortId } from "../../../utils/format";

export type SuppliersTab = "suppliers" | "dispatches" | "reconciliation";

export const TRACKING_SOURCE_LABELS: Record<string, string> = {
  SUPPLIER_PORTAL: "代发门户",
  SUPPLIER_API: "API 回传",
  OPS_MANUAL: "运营补录",
  E_WAYBILL: "电子面单",
};

export interface TrackingSummaryEntry {
  carrier: string;
  trackingNo: string;
  sourceCode: string;
  sourceLabel: string;
  displayText: string;
}

export function formatSupplierOperators(
  memberUserIds?: ReadonlyArray<string> | null,
): { text: string; title?: string } {
  const ids = (memberUserIds ?? []).map((id) => id.trim()).filter(Boolean);
  if (ids.length === 0) {
    return { text: "暂未绑定门户账号" };
  }
  const preview = ids
    .slice(0, 2)
    .map((uid) => (/^[a-zA-Z0-9_-]+$/.test(uid) ? shortId(uid) : uid));
  const extra = ids.length > 2 ? ` +${ids.length - 2}` : "";
  return {
    text: `${preview.join("、")}${extra}`,
    title: ids.join("、"),
  };
}

export function parseTrackingSummaryEntries(
  raw?: string | null,
): TrackingSummaryEntry[] {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return [];
  return trimmed
    .split(/\s*;\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const sourceMatch = part.match(/^(.*)\(([A-Z][A-Z0-9_]+)\)$/);
      const base = (sourceMatch ? sourceMatch[1] : part).trim();
      const sourceCode = sourceMatch ? sourceMatch[2] : "";
      const sourceLabel = sourceCode
        ? (TRACKING_SOURCE_LABELS[sourceCode] ?? sourceCode)
        : "";
      const colonIdx = base.indexOf(":");
      const carrier = colonIdx > 0 ? base.slice(0, colonIdx).trim() : "";
      const trackingNo = colonIdx > 0 ? base.slice(colonIdx + 1).trim() : base;
      const body =
        carrier && trackingNo
          ? `${carrier} ${trackingNo}`
          : carrier || trackingNo || base || part;
      const displayText = sourceLabel ? `${body}（${sourceLabel}）` : body;
      return { carrier, trackingNo, sourceCode, sourceLabel, displayText };
    });
}

export function formatTrackingSummary(raw?: string | null): string {
  return parseTrackingSummaryEntries(raw)
    .map((entry) => entry.displayText)
    .join("；");
}

export const dispatchStateText: Record<string, string> = {
  PENDING: "待代发",
  PARTIALLY_SHIPPED: "部分发货",
  PARTIAL: "部分发货",
  SHIPPED: "已发完",
  CANCELLED: "已因退款取消",
};

export const dispatchTone = (state: string) => {
  if (state === "PENDING") return "orange";
  if (state === "PARTIALLY_SHIPPED" || state === "PARTIAL") return "blue";
  if (state === "SHIPPED") return "green";
  if (state === "CANCELLED") return "red";
  return "gray";
};

export const STATE_REASON_PRESETS_DISABLE = [
  "合作期满暂停派单",
  "厂家产能盘点临时停发",
  "切换备选代发仓",
];

export const STATE_REASON_PRESETS_ENABLE = [
  "恢复正常代发合作",
  "厂家库存恢复重新接单",
];

export function reportCost(cents: number | null | undefined) {
  if (cents === null) return "成本不完整";
  return cents === undefined ? "—" : formatMoneyFromCents(cents);
}

export function parseMemberTokens(rawText: string): string[] {
  return rawText
    .split(/[\s,，;；]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export function filterSuppliers(
  suppliers: ReadonlyArray<SupplierItem>,
  query: string,
): SupplierItem[] {
  const trimmed = query.trim().toLowerCase();
  return suppliers.filter((s) => {
    if (!query) return true;
    return `${s.name}${s.id}${s.contactName ?? ""}${s.contactPhone ?? ""}`
      .toLowerCase()
      .includes(trimmed);
  });
}

export function filterDispatches(
  dispatches: ReadonlyArray<FulfillmentDispatchItem>,
  filterSupplierId: string,
  query: string,
  supplierNames: ReadonlyMap<string, string>,
): FulfillmentDispatchItem[] {
  const trimmed = query.trim().toLowerCase();
  return dispatches.filter((d) => {
    if (filterSupplierId && d.supplierId !== filterSupplierId) return false;
    if (!query) return true;
    const supName = supplierNames.get(d.supplierId) ?? "";
    const lineTitles = d.lines.map((l) => l.title).join("");
    return `${d.id}${d.orderId}${supName}${d.receiver ?? ""}${lineTitles}`
      .toLowerCase()
      .includes(trimmed);
  });
}

export const exportOfflineReconciliationCsv = (
  report: SupplierReconciliationReport | null,
  suppliers: ReadonlyArray<SupplierItem>,
) => {
  const headers = [
    "订单编号",
    "派单编号",
    "供应商名称",
    "商品名称",
    "厂家货号(SKU)",
    "下单数量",
    "已发数量",
    "签收数量",
    "已付待核实数量",
    "其中未发候选冻结量",
    "安全可发数量",
    "派单状态",
    "已发参考成本(元)",
    "签收参考成本(元)",
    "运单摘要",
  ];
  const rows: Array<Array<unknown>> = (report?.rows ?? []).map((row) => [
    row.orderId,
    row.dispatchId,
    row.supplierName || "合作供应商",
    row.title,
    row.supplierSkuCode ?? "",
    row.orderedQty,
    row.shippedQty,
    row.receivedQty,
    row.pendingAttributionQty,
    row.pendingUnshippedQty,
    row.shippableQty,
    dispatchStateText[row.dispatchState] ?? row.dispatchState,
    row.shippedCostCents != null ? centsToYuanInput(row.shippedCostCents) : "",
    row.receivedCostCents != null
      ? centsToYuanInput(row.receivedCostCents)
      : "",
    formatTrackingSummary(row.trackingSummary),
  ]);
  if (rows.length === 0) {
    for (const sup of suppliers) {
      rows.push([
        "—",
        "—",
        sup.name,
        "当前暂无代发结算流水",
        "",
        0,
        0,
        0,
        0,
        0,
        0,
        sup.state === "ACTIVE" ? "正常合作" : "已停用",
        "",
        "",
        "",
      ]);
    }
  }
  downloadCsvFile(
    `supplier-reconciliation-${formatShanghaiDate()}.csv`,
    headers,
    rows,
  );
};

export function buildSupplierKpiItems(params: {
  hasError: boolean;
  suppliers: ReadonlyArray<SupplierItem>;
  dispatchesCount: number;
  pendingDispatchCount: number;
  report: SupplierReconciliationReport | null;
  tab: SuppliersTab;
  onSelectTab: (tab: SuppliersTab) => void;
}) {
  const {
    hasError,
    suppliers,
    dispatchesCount,
    pendingDispatchCount,
    report,
    tab,
    onSelectTab,
  } = params;
  return [
    {
      label: "合作代发供应商",
      value: hasError ? "—" : suppliers.length,
      dot: "green" as const,
      helper: hasError
        ? "数据读取异常"
        : `启用中 ${suppliers.filter((s) => s.state === "ACTIVE").length} 家`,
      active: tab === "suppliers",
      onClick: () => onSelectTab("suppliers"),
    },
    {
      label: "待发 / 部分发货派单",
      value: hasError ? "—" : pendingDispatchCount,
      dot: (pendingDispatchCount > 0 ? "orange" : "gray") as "orange" | "gray",
      helper: hasError ? "请点击重试" : `累计派单 ${dispatchesCount} 单`,
      active: tab === "dispatches",
      onClick: () => onSelectTab("dispatches"),
    },
    {
      label: "已发参考结算额",
      value: hasError ? "—" : reportCost(report?.summary.estimatedShippedCostCents),
      dot: "blue" as const,
      helper: `累计已发 ${report?.summary.shippedQty ?? 0} 件`,
      active: tab === "reconciliation",
      onClick: () => onSelectTab("reconciliation"),
    },
    {
      label: "签收参考结算额",
      value: hasError ? "—" : reportCost(report?.summary.estimatedReceivedCostCents),
      dot: "green" as const,
      helper: `涉及退款订单 ${report?.summary.refundedOrderCount ?? 0} 单`,
      onClick: () => onSelectTab("reconciliation"),
    },
  ];
}
