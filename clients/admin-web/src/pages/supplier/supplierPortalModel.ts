import { formatBuyerContact } from "../../components/ui";
import { formatShanghaiDate, formatShanghaiDateTime } from "../../domain/dateTime";
import type {
  FulfillmentDispatchItem,
  SupplierShipmentItem,
  WaybillIssueResult,
} from "../../types";
import { downloadCsvFile } from "../../utils/csv";
import { dispatchQuantity } from "../merchant/api/merchantSupplierApi";
import { EXPRESS_CARRIER_OPTIONS } from "../merchant/merchantApi";

export type PortalTab = "dispatches" | "shipments";
export type DispatchFilter = "ALL" | "PENDING" | "PARTIAL" | "SHIPPED" | "CANCELLED";

export interface PortalViewState {
  tab: PortalTab;
  dispatchFilter: DispatchFilter;
  query: string;
  copiedId: string | null;
}

export interface ShipModalState {
  item: FulfillmentDispatchItem | null;
  carrier: string;
  trackingNo: string;
  splitLines: boolean;
  lineQtys: Record<string, string>;
  dirtyConfirm: boolean;
  issuedWaybill: WaybillIssueResult | null;
}

export interface CorrectModalState {
  item: SupplierShipmentItem | null;
  carrier: string;
  trackingNo: string;
  reason: string;
  dirtyConfirm: boolean;
}

export const INITIAL_VIEW_STATE: PortalViewState = {
  tab: "dispatches",
  dispatchFilter: "ALL",
  query: "",
  copiedId: null,
};

export const INITIAL_SHIP_MODAL_STATE: ShipModalState = {
  item: null,
  carrier: "顺丰速运",
  trackingNo: "",
  splitLines: false,
  lineQtys: {},
  dirtyConfirm: false,
  issuedWaybill: null,
};

export const INITIAL_CORRECT_MODAL_STATE: CorrectModalState = {
  item: null,
  carrier: "",
  trackingNo: "",
  reason: "",
  dirtyConfirm: false,
};

export const dispatchStateText: Readonly<Record<string, string>> = {
  PENDING: "待发货",
  PARTIALLY_SHIPPED: "部分发货",
  PARTIAL: "部分发货",
  SHIPPED: "已发完",
  CANCELLED: "已取消（退款）",
};

export const CARRIER_PRESETS = EXPRESS_CARRIER_OPTIONS.map((item) => item.name);

export const formatDispatchReceiverText = (d: FulfillmentDispatchItem): string =>
  [d.receiver ?? "", d.phone ?? "", d.address ?? ""]
    .map((x) => x.trim())
    .filter(Boolean)
    .join(" ");

export const createOpenShipModalState = (
  item: FulfillmentDispatchItem,
): ShipModalState => {
  const defaults: Record<string, string> = {};
  for (const line of item.lines) {
    defaults[line.lineId] = String(item.shippableQty?.[line.lineId] ?? 0);
  }
  return {
    item,
    carrier: "顺丰速运",
    trackingNo: "",
    splitLines: false,
    lineQtys: defaults,
    dirtyConfirm: false,
    issuedWaybill: null,
  };
};

export const createOpenCorrectModalState = (
  item: SupplierShipmentItem,
): CorrectModalState => ({
  item,
  carrier: item.carrier ?? "",
  trackingNo: item.trackingNo ?? "",
  reason: "",
  dirtyConfirm: false,
});

export function validateDispatchShipQuantities(
  item: FulfillmentDispatchItem,
  lineQtys: Record<string, string>,
): { quantities: Record<string, number>; error: string } {
  const quantities: Record<string, number> = {};
  for (const line of item.lines) {
    const raw = (lineQtys[line.lineId] ?? "0").trim();
    const val = raw === "" ? 0 : Number(raw);
    if (!Number.isInteger(val) || val < 0) {
      return { quantities: {}, error: "请输入有效的非负整数发货数量" };
    }
    if (val > (item.shippableQty?.[line.lineId] ?? 0)) {
      return { quantities: {}, error: "发货数量超过该行安全可发量" };
    }
    if (val > 0) {
      quantities[line.lineId] = val;
    }
  }
  if (Object.keys(quantities).length === 0) {
    return { quantities: {}, error: "请至少填写一条大于 0 的发货数量" };
  }
  return { quantities, error: "" };
}

export function filterSupplierDispatches(
  dispatches: FulfillmentDispatchItem[],
  dispatchFilter: DispatchFilter,
  query: string,
): FulfillmentDispatchItem[] {
  const trimmed = query.trim().toLowerCase();
  return dispatches.filter((d) => {
    if (dispatchFilter === "PENDING" && d.state !== "PENDING") return false;
    if (
      dispatchFilter === "PARTIAL" &&
      d.state !== "PARTIALLY_SHIPPED" &&
      d.state !== "PARTIAL"
    ) {
      return false;
    }
    if (dispatchFilter === "SHIPPED" && d.state !== "SHIPPED") return false;
    if (dispatchFilter === "CANCELLED" && d.state !== "CANCELLED") return false;
    if (trimmed) {
      const hay = `${d.id}${d.orderId}${d.receiver ?? ""}${d.phone ?? ""}${d.address ?? ""}${d.lines
        .map((l) => `${l.title}${l.supplierSkuCode ?? ""}`)
        .join("")}`;
      if (!hay.toLowerCase().includes(trimmed)) return false;
    }
    return true;
  });
}

export function filterSupplierShipments(
  shipments: SupplierShipmentItem[],
  query: string,
): SupplierShipmentItem[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return shipments;
  return shipments.filter((sh) =>
    `${sh.id}${sh.orderId}${sh.carrier}${sh.trackingNo}${sh.previousTrackingNo ?? ""}`
      .toLowerCase()
      .includes(trimmed),
  );
}

export const exportPortalStatementCsv = (
  supplierName: string,
  dispatches: FulfillmentDispatchItem[],
  shipments: SupplierShipmentItem[],
) => {
  const shipmentsByDispatch = new Map<string, SupplierShipmentItem[]>();
  for (const sh of shipments) {
    if (!sh.dispatchId) continue;
    const list = shipmentsByDispatch.get(sh.dispatchId) ?? [];
    list.push(sh);
    shipmentsByDispatch.set(sh.dispatchId, list);
  }

  const headers = [
    "派单编号",
    "关联订单号",
    "派单状态",
    "收件人",
    "商品名称",
    "厂家货号(SKU)",
    "应发数量",
    "已付待核实数量",
    "其中未发候选冻结量",
    "安全可发数量",
    "已发数量",
    "关联物流单号",
    "派单时间",
  ];
  const rows: Array<Array<unknown>> = [];

  for (const d of dispatches) {
    const linkedTracking = (shipmentsByDispatch.get(d.id) ?? [])
      .map((s) => `${s.carrier}:${s.trackingNo}`)
      .join(" / ");
    for (const line of d.lines) {
      rows.push([
        d.id,
        d.orderId,
        dispatchStateText[d.state] ?? d.state,
        formatBuyerContact(d.receiver, d.phone, "收件客户"),
        line.title,
        line.supplierSkuCode ?? "",
        dispatchQuantity(d, line),
        d.pendingAttributionQty?.[line.lineId] ?? 0,
        d.pendingUnshippedQty?.[line.lineId] ?? 0,
        d.shippableQty?.[line.lineId] ?? 0,
        d.shipped?.[line.lineId] ?? 0,
        linkedTracking,
        formatShanghaiDateTime(d.createdAt, true),
      ]);
    }
  }

  downloadCsvFile(
    `${supplierName || "供应商"}-发货对账单-${formatShanghaiDate()}.csv`,
    headers,
    rows,
  );
};
