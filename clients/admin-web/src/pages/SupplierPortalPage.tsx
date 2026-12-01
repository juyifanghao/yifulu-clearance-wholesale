import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useOverlayLayer } from "../components/Overlays";
import {
  CopyId,
  EmptyState,
  Icon,
  QueryErrorBanner,
  formatBuyerContact,
  shortCode,
} from "../components/ui";
import { api } from "../services/api";
import type {
  FulfillmentDispatchItem,
  HealthStatus,
  LiveUser,
  SupplierShipmentItem,
  ToastMessage,
  WaybillIssueResult,
  Workspace,
} from "../types";
import { downloadCsvFile } from "../utils/csv";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../utils/useRequestEpoch";
import {
  EXPRESS_CARRIER_OPTIONS,
  dispatchQuantity,
  formatMerchantError,
  isAbortError,
  loadSupplierDispatchesPage,
  loadSupplierShipmentsPage,
  resolveCarrierCode,
} from "./merchant/merchantApi";
import {
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  WaybillPreviewCard,
  copyTextToClipboard,
} from "./merchant/shared";

type PortalTab = "dispatches" | "shipments";
type DispatchFilter = "ALL" | "PENDING" | "PARTIAL" | "SHIPPED" | "CANCELLED";

const dispatchStateText: Record<string, string> = {
  PENDING: "待发货",
  PARTIALLY_SHIPPED: "部分发货",
  PARTIAL: "部分发货",
  SHIPPED: "已发完",
  CANCELLED: "已取消（退款）",
};

const dispatchTone = (state: string) => {
  if (state === "PENDING") return "orange";
  if (state === "PARTIALLY_SHIPPED" || state === "PARTIAL") return "blue";
  if (state === "SHIPPED") return "green";
  if (state === "CANCELLED") return "red";
  return "gray";
};

const trackingSourceText: Record<string, string> = {
  SUPPLIER_PORTAL: "门户录单",
  SUPPLIER_API: "ERP 自动回传",
  OPS_MANUAL: "运营补录",
};

const CARRIER_PRESETS = EXPRESS_CARRIER_OPTIONS.map((item) => item.name);

const formatDispatchReceiverText = (d: FulfillmentDispatchItem): string =>
  [d.receiver ?? "", d.phone ?? "", d.address ?? ""]
    .map((x) => x.trim())
    .filter(Boolean)
    .join(" ");

const exportPortalStatementCsv = (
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
      const shippedQty = d.shipped?.[line.lineId] ?? 0;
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
        shippedQty,
        linkedTracking,
        (d.createdAt ?? "").replace("T", " ").slice(0, 19),
      ]);
    }
  }

  downloadCsvFile(
    `${supplierName || "供应商"}-发货对账单-${new Date()
      .toISOString()
      .slice(0, 10)}.csv`,
    headers,
    rows,
  );
};

export function SupplierPortalPage({
  liveUser,
  availableWorkspaces,
  onWorkspaceChange,
  onLogout,
  onNotify,
}: {
  liveUser: LiveUser;
  availableWorkspaces: Workspace[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onLogout?: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const suppliers = useMemo(
    () => liveUser.suppliers ?? [],
    [liveUser.suppliers],
  );
  const [selectedSupplierId, setSelectedSupplierId] = useState(
    () => suppliers[0]?.id ?? "",
  );
  const [tab, setTab] = useState<PortalTab>("dispatches");
  const [dispatchFilter, setDispatchFilter] = useState<DispatchFilter>("ALL");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(() => Boolean(api.isLive()));
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<QueryErrorInfo | null>(null);
  const [dispatches, setDispatches] = useState<FulfillmentDispatchItem[]>([]);
  const [shipments, setShipments] = useState<SupplierShipmentItem[]>([]);
  const [dispatchesNextCursor, setDispatchesNextCursor] = useState<
    string | null
  >(null);
  const [shipmentsNextCursor, setShipmentsNextCursor] = useState<string | null>(
    null,
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [shipModal, setShipModal] = useState<FulfillmentDispatchItem | null>(
    null,
  );
  const [carrier, setCarrier] = useState("顺丰速运");
  const [trackingNo, setTrackingNo] = useState("");
  const [splitLines, setSplitLines] = useState(false);
  const [lineQtys, setLineQtys] = useState<Record<string, string>>({});
  const [shipDirtyConfirm, setShipDirtyConfirm] = useState(false);
  const shipModalRef = useRef<HTMLDivElement | null>(null);

  const [correctModal, setCorrectModal] = useState<SupplierShipmentItem | null>(
    null,
  );
  const [correctCarrier, setCorrectCarrier] = useState("");
  const [correctTrackingNo, setCorrectTrackingNo] = useState("");
  const [correctReason, setCorrectReason] = useState("");
  const [correctDirtyConfirm, setCorrectDirtyConfirm] = useState(false);
  const correctModalRef = useRef<HTMLDivElement | null>(null);

  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [waybillBusy, setWaybillBusy] = useState(false);
  const [issuedWaybill, setIssuedWaybill] = useState<WaybillIssueResult | null>(
    null,
  );

  const { nextEpoch, branchRequest, isCurrent } =
    useRequestEpoch(selectedSupplierId);

  useEffect(() => {
    if (
      suppliers.length > 0 &&
      !suppliers.some((s) => s.id === selectedSupplierId)
    ) {
      setSelectedSupplierId(suppliers[0].id);
    }
  }, [selectedSupplierId, suppliers]);

  // Immediately clear cross-tenant state and close modals on supplier switch
  useEffect(() => {
    setDispatches([]);
    setShipments([]);
    setDispatchesNextCursor(null);
    setShipmentsNextCursor(null);
    setLoadingMore(false);
    setLoadError(null);
    setShipModal(null);
    setCorrectModal(null);
    setShipDirtyConfirm(false);
    setCorrectDirtyConfirm(false);
    setModalError("");
    setIssuedWaybill(null);
  }, [selectedSupplierId]);

  const shipDirty = Boolean(shipModal && trackingNo.trim().length > 0);
  const correctDirty = Boolean(
    correctModal &&
      (correctReason.trim().length > 0 ||
        correctTrackingNo.trim() !== correctModal.trackingNo ||
        correctCarrier.trim() !== correctModal.carrier),
  );

  const requestCloseShipModal = useCallback(() => {
    if (busy) return;
    if (shipDirty) {
      setShipDirtyConfirm(true);
      return;
    }
    setShipModal(null);
    setShipDirtyConfirm(false);
  }, [busy, shipDirty]);

  const requestCloseCorrectModal = useCallback(() => {
    if (busy) return;
    if (correctDirty) {
      setCorrectDirtyConfirm(true);
      return;
    }
    setCorrectModal(null);
    setCorrectDirtyConfirm(false);
  }, [busy, correctDirty]);

  useOverlayLayer(Boolean(shipModal), {
    onEscape: requestCloseShipModal,
    containerRef: shipModalRef,
    trapFocus: true,
  });

  useOverlayLayer(Boolean(correctModal), {
    onEscape: requestCloseCorrectModal,
    containerRef: correctModalRef,
    trapFocus: true,
  });

  const loadPortalData = useCallback(async () => {
    if (!api.isLive() || !selectedSupplierId) {
      setLoading(false);
      return;
    }
    const { epoch, signal } = nextEpoch();
    setLoading(true);
    setLoadError(null);
    try {
      const [dispPage, shipPage] = await Promise.all([
        loadSupplierDispatchesPage(selectedSupplierId, { signal }),
        loadSupplierShipmentsPage(selectedSupplierId, { signal }),
      ]);
      if (!isCurrent(epoch)) return;
      setDispatches(dispPage.items);
      setDispatchesNextCursor(dispPage.nextCursor);
      setShipments(shipPage.items);
      setShipmentsNextCursor(shipPage.nextCursor);
      setLoadError(null);
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setDispatches([]);
      setShipments([]);
      setDispatchesNextCursor(null);
      setShipmentsNextCursor(null);
      setLoadError(
        classifyQueryError(cause, "读取代发派单与包裹记录失败，请稍后重试"),
      );
    } finally {
      if (isCurrent(epoch)) {
        setLoading(false);
      }
    }
  }, [selectedSupplierId, nextEpoch, isCurrent]);

  useEffect(() => {
    void loadPortalData();
  }, [loadPortalData]);

  useEffect(() => {
    if (!api.isLive()) return;
    let active = true;
    void api
      .health()
      .then((h) => {
        if (active) setHealth(h);
      })
      .catch(() => {
        // ignore non-blocking health probe failure
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLoadMoreDispatches = async () => {
    if (!dispatchesNextCursor || loadingMore || !selectedSupplierId) return;
    const { epoch, signal, finish } = branchRequest();
    setLoadingMore(true);
    try {
      const next = await loadSupplierDispatchesPage(selectedSupplierId, {
        cursor: dispatchesNextCursor,
        signal,
      });
      if (!isCurrent(epoch)) return;
      setDispatches((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...next.items.filter((item) => !seen.has(item.id))];
      });
      setDispatchesNextCursor(next.nextCursor);
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      onNotify(formatMerchantError(cause, "加载更多代发派单失败"), "warning");
    } finally {
      finish();
      if (isCurrent(epoch)) setLoadingMore(false);
    }
  };

  const handleLoadMoreShipments = async () => {
    if (!shipmentsNextCursor || loadingMore || !selectedSupplierId) return;
    const { epoch, signal, finish } = branchRequest();
    setLoadingMore(true);
    try {
      const next = await loadSupplierShipmentsPage(selectedSupplierId, {
        cursor: shipmentsNextCursor,
        signal,
      });
      if (!isCurrent(epoch)) return;
      setShipments((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...next.items.filter((item) => !seen.has(item.id))];
      });
      setShipmentsNextCursor(next.nextCursor);
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      onNotify(formatMerchantError(cause, "加载更多包裹记录失败"), "warning");
    } finally {
      finish();
      if (isCurrent(epoch)) setLoadingMore(false);
    }
  };

  const handleCopyAddress = async (d: FulfillmentDispatchItem) => {
    const ok = await copyTextToClipboard(formatDispatchReceiverText(d));
    if (ok) {
      setCopiedId(d.id);
      window.setTimeout(() => setCopiedId(null), 1500);
      onNotify("收件人地址与电话已复制", "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  const openShipModal = (item: FulfillmentDispatchItem) => {
    setModalError("");
    setShipDirtyConfirm(false);
    setIssuedWaybill(null);
    setCarrier("顺丰速运");
    setTrackingNo("");
    setSplitLines(false);
    const defaults: Record<string, string> = {};
    for (const line of item.lines) {
      const remaining = item.shippableQty?.[line.lineId] ?? 0;
      defaults[line.lineId] = String(remaining);
    }
    setLineQtys(defaults);
    setShipModal(item);
  };

  const handleIssueDispatchWaybill = async () => {
    if (!shipModal || !api.isLive()) return;
    const resolvedCode = resolveCarrierCode(carrier.trim()) || "SF";
    setModalError("");
    setWaybillBusy(true);
    try {
      const res = await api.issueWaybill({
        supplierId: shipModal.supplierId,
        dispatchId: shipModal.id,
        carrierCode: resolvedCode,
      }, Object.values(shipModal.shipped ?? {}).reduce((total, quantity) => total + quantity, 0));
      setTrackingNo(res.trackingNo);
      setIssuedWaybill(res);
      onNotify(
        res.provider === "SIMULATOR"
          ? `已生成模拟电子面单 ${res.trackingNo}`
          : `已获取电子面单 ${res.trackingNo}`,
        "success",
      );
    } catch (cause) {
      setModalError(
        formatMerchantError(cause, "获取电子面单失败，请手动输入运单号"),
      );
    } finally {
      setWaybillBusy(false);
    }
  };

  const submitShip = async (event: FormEvent) => {
    event.preventDefault();
    if (!shipModal) return;
    if (!carrier.trim() || !trackingNo.trim()) {
      setModalError("请选择快递公司并填写运单号");
      return;
    }
    const quantities: Record<string, number> = {};
    for (const line of shipModal.lines) {
      const val = Number(lineQtys[line.lineId] ?? 0);
      if (val > (shipModal.shippableQty?.[line.lineId] ?? 0)) {
        setModalError("发货数量超过该行安全可发量");
        return;
      }
      if (Number.isInteger(val) && val > 0) {
        quantities[line.lineId] = val;
      }
    }
    if (Object.keys(quantities).length === 0) {
      setModalError("请至少填写一条大于 0 的发货数量");
      return;
    }
    const resolvedCarrier = carrier.trim();
    const resolvedCode = resolveCarrierCode(resolvedCarrier);
    setBusy(true);
    setModalError("");
    try {
      await api.runCommand("dispatch.ship", {
        dispatchId: shipModal.id,
        carrier: resolvedCarrier,
        carrierCode: resolvedCode || null,
        trackingNo: trackingNo.trim(),
        quantities,
      });
      onNotify("代发包裹已成功录入并发货", "success");
      setShipModal(null);
      setShipDirtyConfirm(false);
      await loadPortalData();
    } catch (cause) {
      setModalError(formatMerchantError(cause, "代发录单发货失败"));
    } finally {
      setBusy(false);
    }
  };

  const openCorrectModal = (item: SupplierShipmentItem) => {
    setModalError("");
    setCorrectDirtyConfirm(false);
    setCorrectCarrier(item.carrier);
    setCorrectTrackingNo(item.trackingNo);
    setCorrectReason("");
    setCorrectModal(item);
  };

  const submitCorrectTracking = async (event: FormEvent) => {
    event.preventDefault();
    if (!correctModal) return;
    if (
      !correctCarrier.trim() ||
      !correctTrackingNo.trim() ||
      !correctReason.trim()
    ) {
      setModalError("请填写快递公司、新运单号及更正原因");
      return;
    }
    const resolvedCarrier = correctCarrier.trim();
    const resolvedCode = resolveCarrierCode(resolvedCarrier);
    setBusy(true);
    setModalError("");
    try {
      await api.runCommand("shipment.correctTracking", {
        shipmentId: correctModal.id,
        carrier: resolvedCarrier,
        carrierCode: resolvedCode || null,
        trackingNo: correctTrackingNo.trim(),
        reason: correctReason.trim(),
      });
      onNotify("物流单号更正成功", "success");
      setCorrectModal(null);
      setCorrectDirtyConfirm(false);
      await loadPortalData();
    } catch (cause) {
      setModalError(formatMerchantError(cause, "更正物流单号失败"));
    } finally {
      setBusy(false);
    }
  };

  const currentSupplier = suppliers.find((s) => s.id === selectedSupplierId);
  const unavailableMetrics = Boolean(loadError) || (loading && dispatches.length === 0);

  const pendingCount = dispatches.filter((d) => d.state === "PENDING").length;
  const partialCount = dispatches.filter(
    (d) => d.state === "PARTIALLY_SHIPPED" || d.state === "PARTIAL",
  ).length;
  const shippedDispatchCount = dispatches.filter(
    (d) => d.state === "SHIPPED",
  ).length;

  const filteredDispatches = dispatches.filter((d) => {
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
    if (query) {
      const hay = `${d.id}${d.orderId}${d.receiver ?? ""}${d.phone ?? ""}${d.address ?? ""}${d.lines
        .map((l) => `${l.title}${l.supplierSkuCode ?? ""}`)
        .join("")}`;
      if (!hay.toLowerCase().includes(query.trim().toLowerCase())) return false;
    }
    return true;
  });

  const filteredShipments = shipments.filter((sh) => {
    if (!query) return true;
    const hay = `${sh.id}${sh.orderId}${sh.carrier}${sh.trackingNo}${sh.previousTrackingNo ?? ""}`;
    return hay.toLowerCase().includes(query.trim().toLowerCase());
  });

  const shipModalRemainingTotal = shipModal
    ? shipModal.lines.reduce((sum, line) => {
        return sum + (shipModal.shippableQty?.[line.lineId] ?? 0);
      }, 0)
    : 0;

  return (
    <div className="supplier-portal-shell">
      <header className="supplier-portal-header">
        <div className="supplier-portal-brand">
          <span className="supplier-portal-logo">易</span>
          <div>
            <b>易富路 · 代发门户</b>
            <small>{currentSupplier?.name ?? "源头厂家协同打单"}</small>
          </div>
        </div>
        <div className="supplier-portal-actions">
          <a href="#market" className="storefront-jump-link is-merchant">
            <Icon name="cart" size={15} />
            <span>逛采购商城</span>
          </a>
          {suppliers.length > 1 && (
            <select
              className="portal-header-select"
              value={selectedSupplierId}
              onChange={(e) => setSelectedSupplierId(e.target.value)}
              aria-label="选择代发供应商"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          {availableWorkspaces.length > 1 && (
            <select
              className="portal-header-select"
              value="supplier"
              onChange={(e) => onWorkspaceChange(e.target.value as Workspace)}
              aria-label="切换工作空间"
            >
              <option value="supplier">代发门户</option>
              {availableWorkspaces.includes("platform") && (
                <option value="platform">平台管理端</option>
              )}
              {availableWorkspaces.includes("merchant") && (
                <option value="merchant">商家工作台</option>
              )}
            </select>
          )}
          {onLogout && (
            <button
              type="button"
              className="supplier-outline-button"
              onClick={onLogout}
            >
              <Icon name="logout" size={15} />
              退出登录
            </button>
          )}
        </div>
      </header>

      <main className="supplier-portal-main">
        <SupplierPageHeading
          title="待发派单"
          action={
            <>
              <button
                type="button"
                className="supplier-outline-button"
                disabled={
                  loading || Boolean(loadError) || dispatches.length === 0
                }
                onClick={() => {
                  exportPortalStatementCsv(
                    currentSupplier?.name ?? "供应商",
                    dispatches,
                    shipments,
                  );
                  onNotify("发货对账单 CSV 已导出", "success");
                }}
              >
                <Icon name="download" size={15} />
                导出发货对账单 CSV
              </button>
              <button
                type="button"
                className="supplier-primary-button"
                disabled={loading}
                onClick={() => void loadPortalData()}
              >
                <Icon name="refresh" size={15} />
                {loading ? "同步中…" : "刷新派单"}
              </button>
            </>
          }
        />

        {loadError && (
          <QueryErrorBanner
            error={loadError}
            onRetry={() => void loadPortalData()}
            title="代发门户数据加载失败"
          />
        )}

        <SupplierKpiStrip
          className="portal-kpis"
          items={[
            {
              label: "待发货派单",
              value: unavailableMetrics
                ? "—"
                : `${pendingCount}${dispatchesNextCursor ? "+" : ""}`,
              dot: loadError
                ? "red"
                : !unavailableMetrics && pendingCount > 0
                  ? "orange"
                  : "gray",
              helper: loadError
                ? "数据同步失败"
                : dispatchesNextCursor
                  ? "基于已加载派单统计"
                  : undefined,
              active: tab === "dispatches" && dispatchFilter === "PENDING",
              onClick: () => {
                setTab("dispatches");
                setDispatchFilter(
                  dispatchFilter === "PENDING" ? "ALL" : "PENDING",
                );
              },
            },
            {
              label: "部分发货",
              value: unavailableMetrics
                ? "—"
                : `${partialCount}${dispatchesNextCursor ? "+" : ""}`,
              dot: "blue",
              active: tab === "dispatches" && dispatchFilter === "PARTIAL",
              onClick: () => {
                setTab("dispatches");
                setDispatchFilter(
                  dispatchFilter === "PARTIAL" ? "ALL" : "PARTIAL",
                );
              },
            },
            {
              label: "已发完派单",
              value: unavailableMetrics
                ? "—"
                : `${shippedDispatchCount}${dispatchesNextCursor ? "+" : ""}`,
              dot: "green",
              active: tab === "dispatches" && dispatchFilter === "SHIPPED",
              onClick: () => {
                setTab("dispatches");
                setDispatchFilter(
                  dispatchFilter === "SHIPPED" ? "ALL" : "SHIPPED",
                );
              },
            },
            {
              label: "累计包裹数",
              value: unavailableMetrics
                ? "—"
                : `${shipments.length}${shipmentsNextCursor ? "+" : ""}`,
              dot: "blue",
              active: tab === "shipments",
              onClick: () => setTab("shipments"),
            },
          ]}
        />

        <section className="supplier-table-card">
          <SupplierTabs
            value={tab}
            onChange={setTab}
            items={[
              {
                value: "dispatches",
                label: "代发派单",
                count: loadError ? undefined : dispatches.length,
              },
              {
                value: "shipments",
                label: "已发包裹",
                count: loadError ? undefined : shipments.length,
              },
            ]}
          />

          <div className="shipping-filter-row">
            <label className="supplier-search">
              <Icon name="search" size={17} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  tab === "dispatches"
                    ? "搜索派单号 / 订单号 / 收件人 / 商品 / 厂家货号"
                    : "搜索包裹号 / 订单号 / 快递公司 / 运单号"
                }
                aria-label="搜索代发记录"
              />
            </label>
            {tab === "dispatches" && (
              <select
                value={dispatchFilter}
                onChange={(e) =>
                  setDispatchFilter(e.target.value as DispatchFilter)
                }
                aria-label="筛选派单状态"
              >
                <option value="ALL">全部派单状态</option>
                <option value="PENDING">待发货</option>
                <option value="PARTIAL">部分发货</option>
                <option value="SHIPPED">已发完</option>
                <option value="CANCELLED">已取消（退款）</option>
              </select>
            )}
            {(query || dispatchFilter !== "ALL") && (
              <button
                type="button"
                className="supplier-outline-button"
                onClick={() => {
                  setQuery("");
                  setDispatchFilter("ALL");
                }}
              >
                重置筛选
              </button>
            )}
          </div>

          {loading ? (
            <SupplierTableSkeleton rows={5} />
          ) : loadError ? (
            <div className="supplier-card-error-pad">
              <QueryErrorBanner
                error={loadError}
                onRetry={() => void loadPortalData()}
                title="无法读取当前供应商数据"
              />
            </div>
          ) : tab === "dispatches" ? (
            <>
              <div className="supplier-table supplier-portal-dispatch-table">
                <div className="supplier-table-head">
                  <span>派单 / 订单</span>
                  <span>收件信息</span>
                  <span>待发商品明细</span>
                  <span>状态</span>
                  <span>操作</span>
                </div>
                {filteredDispatches.map((d) => {
                  const isPartial =
                    d.state === "PARTIALLY_SHIPPED" || d.state === "PARTIAL";
                  const isCancelled = d.state === "CANCELLED";
                  const canShip =
                    !isCancelled && (d.state === "PENDING" || isPartial);
                  return (
                    <div className="supplier-table-row" key={d.id}>
                      <span>
                        <CopyId id={d.id} />
                        <small>
                          订单 <CopyId id={d.orderId} />
                        </small>
                      </span>
                      <span>
                        <b>
                          {formatBuyerContact(d.receiver, d.phone, "收件客户")}
                        </b>
                        <small>{d.address || "—"}</small>
                      </span>
                      <span className="portal-lines-cell">
                        {d.lines.map((l) => {
                          const shipped = d.shipped?.[l.lineId] ?? 0;
                          return (
                            <div key={l.lineId} className="portal-line-row">
                              <b>{l.title}</b>
                              {l.supplierSkuCode && (
                                <i className="supplier-source-tag">
                                  货号 {l.supplierSkuCode}
                                </i>
                              )}
                              <small>
                                已发 {shipped} / 应发 {dispatchQuantity(d, l)} · 已付待核实 {d.pendingAttributionQty?.[l.lineId] ?? 0} （可能占未发 {d.pendingUnshippedQty?.[l.lineId] ?? 0}） · 安全可发 {d.shippableQty?.[l.lineId] ?? 0}
                              </small>
                            </div>
                          );
                        })}
                      </span>
                      <span>
                        <i
                          className={`supplier-status-pill tone-${dispatchTone(
                            d.state,
                          )}`}
                        >
                          {dispatchStateText[d.state] ?? d.state}
                        </i>
                      </span>
                      <span className="shipping-row-actions">
                        <button
                          type="button"
                          onClick={() => void handleCopyAddress(d)}
                        >
                          {copiedId === d.id ? "已复制" : "复制收件信息"}
                        </button>
                        {canShip ? (
                          <button
                            type="button"
                            className="is-primary"
                            onClick={() => openShipModal(d)}
                          >
                            {isPartial ? "继续发货" : "录单发货"}
                          </button>
                        ) : isCancelled ? (
                          <span className="portal-done-tag">—</span>
                        ) : (
                          <span className="portal-done-tag">已发完</span>
                        )}
                      </span>
                    </div>
                  );
                })}
                {filteredDispatches.length === 0 && (
                  <EmptyState
                    title="暂无匹配的代发派单"
                    desc="分配到当前供应商的订单付款后会自动推送至此"
                  />
                )}
              </div>
              {dispatchesNextCursor && (
                <div className="supplier-table-footer">
                  <span>已加载 {dispatches.length} 单派单</span>
                  <button
                    type="button"
                    className="is-primary"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMoreDispatches()}
                  >
                    {loadingMore ? "加载中…" : "加载更多"}
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="supplier-table supplier-portal-shipment-table">
                <div className="supplier-table-head">
                  <span>包裹 / 订单</span>
                  <span>快递公司与运单号</span>
                  <span>录入来源</span>
                  <span>发货 / 签收件数</span>
                  <span>操作</span>
                </div>
                {filteredShipments.map((sh) => {
                  const totalShipped = Object.values(
                    sh.quantities ?? {},
                  ).reduce((a, b) => a + b, 0);
                  const totalReceived = Object.values(sh.received ?? {}).reduce(
                    (a, b) => a + b,
                    0,
                  );
                  const alreadyCorrected =
                    (sh.trackingCorrectionCount ?? 0) >= 1;
                  const canCorrect = totalReceived === 0 && !alreadyCorrected;
                  return (
                    <div className="supplier-table-row" key={sh.id}>
                      <span>
                        <CopyId id={sh.id} />
                        <small>
                          订单 <CopyId id={sh.orderId} />
                        </small>
                      </span>
                      <span>
                        <b>
                          {sh.carrier} · {sh.trackingNo}
                        </b>
                        {sh.previousTrackingNo && (
                          <small>更正前原单号：{sh.previousTrackingNo}</small>
                        )}
                      </span>
                      <span>
                        <i className="supplier-source-tag">
                          {trackingSourceText[sh.trackingSource ?? ""] ??
                            sh.trackingSource ??
                            "门户录单"}
                        </i>
                      </span>
                      <span>
                        <b>
                          已发 {totalShipped} 件 / 签收 {totalReceived} 件
                        </b>
                      </span>
                      <span className="shipping-row-actions">
                        {canCorrect ? (
                          <button
                            type="button"
                            onClick={() => openCorrectModal(sh)}
                          >
                            更正单号
                          </button>
                        ) : (
                          <span className="portal-done-tag">
                            {totalReceived > 0 ? "买家已签收" : "已更正过单号"}
                          </span>
                        )}
                      </span>
                    </div>
                  );
                })}
                {filteredShipments.length === 0 && (
                  <EmptyState
                    title="暂无已发包裹"
                    desc="发货后显示包裹记录"
                  />
                )}
              </div>
              {shipmentsNextCursor && (
                <div className="supplier-table-footer">
                  <span>已加载 {shipments.length} 个包裹</span>
                  <button
                    type="button"
                    className="is-primary"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMoreShipments()}
                  >
                    {loadingMore ? "加载中…" : "加载更多"}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </main>

      {shipModal && (
        <div
          className="qianniu-modal-backdrop"
          onClick={requestCloseShipModal}
          role="dialog"
          aria-modal="true"
          aria-label="代发录单发货"
        >
          <div
            ref={shipModalRef}
            tabIndex={-1}
            className="qianniu-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="qianniu-modal-head">
              <div>
                <h2>代发录单发货 · #{shortCode(shipModal.id)}</h2>
                <p>关联订单 #{shortCode(shipModal.orderId)}</p>
              </div>
              <button
                type="button"
                className="supplier-drawer-close"
                disabled={busy}
                onClick={requestCloseShipModal}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            {shipDirty && shipDirtyConfirm && (
              <div
                className="overlay-dirty-confirm supplier-dirty-confirm"
                role="alert"
              >
                <div className="overlay-dirty-confirm-text">
                  <Icon name="alert" size={16} />
                  <span>运单号尚未提交发货，确认关闭并放弃填写内容吗？</span>
                </div>
                <div className="overlay-dirty-confirm-actions">
                  <button
                    type="button"
                    className="supplier-outline-button supplier-btn-xs"
                    onClick={() => setShipDirtyConfirm(false)}
                  >
                    继续填写
                  </button>
                  <button
                    type="button"
                    className="supplier-outline-button is-danger-outline supplier-btn-xs"
                    onClick={() => {
                      setShipDirtyConfirm(false);
                      setShipModal(null);
                    }}
                  >
                    放弃关闭
                  </button>
                </div>
              </div>
            )}
            <form onSubmit={submitShip}>
              <div className="qianniu-modal-body">
                <div className="portal-receiver-strip">
                  <span>
                    收件地址：{shipModal.receiver} {shipModal.phone}{" "}
                    {shipModal.address}
                  </span>
                  <button
                    type="button"
                    className="copy-action-btn"
                    onClick={() => void handleCopyAddress(shipModal)}
                  >
                    {copiedId === shipModal.id ? "已复制" : "复制收件信息"}
                  </button>
                </div>

                <div className="quick-pill-bar">
                  {CARRIER_PRESETS.map((item) => (
                    <button
                      key={item}
                      type="button"
                      className={`quick-pill ${
                        carrier === item ? "is-active" : ""
                      }`}
                      onClick={() => setCarrier(item)}
                    >
                      {item}
                    </button>
                  ))}
                </div>

                <div className="quote-field-grid">
                  <label className="supplier-form-field">
                    <span>
                      快递物流公司 <em>*</em>
                    </span>
                    <input
                      value={carrier}
                      onChange={(e) => setCarrier(e.target.value)}
                      placeholder="选择或输入快递公司"
                      required
                    />
                  </label>
                  <label className="supplier-form-field">
                    <span>
                      快递运单号 <em>*</em>
                    </span>
                    <input
                      value={trackingNo}
                      data-autofocus="true"
                      onChange={(e) => setTrackingNo(e.target.value)}
                      placeholder="粘贴或扫码录入运单号"
                      required
                    />
                  </label>
                </div>

                {api.isLive() && health?.waybillConfigured && (
                  <div className="waybill-action-row">
                    <span>
                      {health.waybillProvider === "SIMULATOR"
                        ? "模拟电子面单沙箱"
                        : "在线电子面单"}
                    </span>
                    <button
                      type="button"
                      className="supplier-outline-button supplier-btn-xs"
                      disabled={waybillBusy || busy}
                      onClick={() => void handleIssueDispatchWaybill()}
                    >
                      {waybillBusy
                        ? "取号中…"
                        : health.waybillProvider === "SIMULATOR"
                          ? "一键获取模拟电子面单"
                          : "一键获取电子面单"}
                    </button>
                  </div>
                )}
                {issuedWaybill && (
                  <WaybillPreviewCard waybill={issuedWaybill} />
                )}

                <div className="split-ship-box">
                  <div className="split-ship-summary">
                    <span>
                      默认整单齐发：共 <b>{shipModalRemainingTotal}</b> 件待发商品
                    </span>
                    <button
                      type="button"
                      className="copy-action-btn"
                      onClick={() => setSplitLines((prev) => !prev)}
                    >
                      {splitLines ? "收起分批明细" : "拆单分批发货"}
                    </button>
                  </div>
                  {splitLines && (
                    <div className="shipment-quantity-list mt-10">
                      {shipModal.lines.map((line) => {
                        const remaining = shipModal.shippableQty?.[line.lineId] ?? 0;
                        return (
                          <label key={line.lineId}>
                            <span>
                              <b>
                                {line.title}
                                {line.supplierSkuCode
                                  ? ` (${line.supplierSkuCode})`
                                  : ""}
                              </b>
                              <small>已付待核实 {shipModal.pendingAttributionQty?.[line.lineId] ?? 0} 件（可能占未发 {shipModal.pendingUnshippedQty?.[line.lineId] ?? 0}） · 安全可发 {remaining} 件</small>
                            </span>
                            <div className="supplier-suffix-input">
                              <input
                                type="number"
                                min={0}
                                max={remaining}
                                value={lineQtys[line.lineId] ?? "0"}
                                onChange={(e) =>
                                  setLineQtys((prev) => ({
                                    ...prev,
                                    [line.lineId]: e.target.value,
                                  }))
                                }
                              />
                              <i>件</i>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {modalError && (
                  <div className="supplier-inline-error">
                    <Icon name="alert" size={15} />
                    {modalError}
                  </div>
                )}
              </div>
              <div className="qianniu-modal-foot">
                <button
                  type="button"
                  className="supplier-outline-button"
                  disabled={busy}
                  onClick={requestCloseShipModal}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="supplier-primary-button"
                  disabled={busy}
                >
                  {busy ? "提交中…" : "确认发货"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {correctModal && (
        <div
          className="qianniu-modal-backdrop"
          onClick={requestCloseCorrectModal}
          role="dialog"
          aria-modal="true"
          aria-label="更正物流单号"
        >
          <div
            ref={correctModalRef}
            tabIndex={-1}
            className="qianniu-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="qianniu-modal-head">
              <div>
                <h2>更正物流单号 · #{shortCode(correctModal.id)}</h2>
                <p>签收前可更正 1 次</p>
              </div>
              <button
                type="button"
                className="supplier-drawer-close"
                disabled={busy}
                onClick={requestCloseCorrectModal}
                aria-label="关闭弹窗"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            {correctDirty && correctDirtyConfirm && (
              <div
                className="overlay-dirty-confirm supplier-dirty-confirm"
                role="alert"
              >
                <div className="overlay-dirty-confirm-text">
                  <Icon name="alert" size={16} />
                  <span>单号更正信息尚未保存，确认放弃已填写内容吗？</span>
                </div>
                <div className="overlay-dirty-confirm-actions">
                  <button
                    type="button"
                    className="supplier-outline-button supplier-btn-xs"
                    onClick={() => setCorrectDirtyConfirm(false)}
                  >
                    继续填写
                  </button>
                  <button
                    type="button"
                    className="supplier-outline-button is-danger-outline supplier-btn-xs"
                    onClick={() => {
                      setCorrectDirtyConfirm(false);
                      setCorrectModal(null);
                    }}
                  >
                    放弃关闭
                  </button>
                </div>
              </div>
            )}
            <form onSubmit={submitCorrectTracking}>
              <div className="qianniu-modal-body">
                <div className="quick-pill-bar">
                  {CARRIER_PRESETS.map((item) => (
                    <button
                      key={item}
                      type="button"
                      className={`quick-pill ${
                        correctCarrier === item ? "is-active" : ""
                      }`}
                      onClick={() => setCorrectCarrier(item)}
                    >
                      {item}
                    </button>
                  ))}
                </div>
                <div className="quote-field-grid">
                  <label className="supplier-form-field">
                    <span>
                      快递物流公司 <em>*</em>
                    </span>
                    <input
                      value={correctCarrier}
                      onChange={(e) => setCorrectCarrier(e.target.value)}
                      required
                    />
                  </label>
                  <label className="supplier-form-field">
                    <span>
                      新运单号 <em>*</em>
                    </span>
                    <input
                      value={correctTrackingNo}
                      data-autofocus="true"
                      onChange={(e) => setCorrectTrackingNo(e.target.value)}
                      required
                    />
                  </label>
                  <label className="supplier-form-field supplier-field-span-2">
                    <span>
                      更正说明 <em>*</em>
                    </span>
                    <textarea
                      className="merchant-textarea"
                      rows={2}
                      value={correctReason}
                      onChange={(e) => setCorrectReason(e.target.value)}
                      placeholder="例如：面单重打更换运单号"
                      required
                    />
                  </label>
                </div>
                {modalError && (
                  <div className="supplier-inline-error">
                    <Icon name="alert" size={15} />
                    {modalError}
                  </div>
                )}
              </div>
              <div className="qianniu-modal-foot">
                <button
                  type="button"
                  className="supplier-outline-button"
                  disabled={busy}
                  onClick={requestCloseCorrectModal}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="supplier-primary-button"
                  disabled={busy}
                >
                  {busy ? "提交中…" : "确认更正单号"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
