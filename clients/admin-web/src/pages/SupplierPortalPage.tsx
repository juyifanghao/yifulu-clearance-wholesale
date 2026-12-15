import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Icon } from "../components/ui";
import {
  flattenInfinitePages,
  useIssueSupplierWaybillMutation,
  useSupplierCorrectTrackingMutation,
  useSupplierDispatchesQuery,
  useSupplierHealthQuery,
  useSupplierShipDispatchMutation,
  useSupplierShipmentTrackingQuery,
  useSupplierShipmentsQuery,
} from "../queries/supplierQueries";
import { BatchWaybillImportModal } from "../components/console/BatchWaybillImportModal";
import { formatShanghaiDate } from "../domain/dateTime";
import { configuredBase, getAuthToken } from "../services/apiCore";
import { formatClientError, httpClient } from "../services/httpClient";
import type {
  FulfillmentDispatchItem,
  LiveUser,
  SupplierShipmentItem,
  ToastMessage,
  Workspace,
} from "../types";
import { classifyQueryError } from "../utils/queryError";
import { resolveCarrierCode } from "../constants/trackingSources";
import { copyTextToClipboard } from "../utils/clipboard";
import { printMergedPickingSheet } from "../utils/printSheets";
import { SupplierCorrectTrackingModal } from "./supplier/SupplierCorrectTrackingModal";
import { SupplierPortalContentCard } from "./supplier/SupplierPortalTables";
import { SupplierPortalHeader, SupplierPortalToolbar } from "./supplier/SupplierPortalToolbar";
import { SupplierShipModal } from "./supplier/SupplierShipModal";
import {
  INITIAL_CORRECT_MODAL_STATE,
  INITIAL_SHIP_MODAL_STATE,
  INITIAL_VIEW_STATE,
  createOpenCorrectModalState,
  createOpenShipModalState,
  exportPortalStatementCsv,
  filterSupplierDispatches,
  filterSupplierShipments,
  formatDispatchReceiverText,
  validateDispatchShipQuantities,
  type CorrectModalState,
  type PortalViewState,
  type ShipModalState,
} from "./supplier/supplierPortalModel";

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
  const suppliers = useMemo(() => liveUser.suppliers ?? [], [liveUser.suppliers]);
  const [selectedSupplierId, setSelectedSupplierId] = useState(() => suppliers[0]?.id ?? "");
  const [view, setView] = useState<PortalViewState>(INITIAL_VIEW_STATE);
  const [shipState, setShipState] = useState<ShipModalState>(INITIAL_SHIP_MODAL_STATE);
  const [correctState, setCorrectState] = useState<CorrectModalState>(INITIAL_CORRECT_MODAL_STATE);
  const [trackingTarget, setTrackingTarget] = useState<SupplierShipmentItem | null>(null);
  const [batchImportOpen, setBatchImportOpen] = useState(false);
  const [costExportBusy, setCostExportBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const copyTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (suppliers.length > 0 && !suppliers.some((s) => s.id === selectedSupplierId)) {
      setSelectedSupplierId(suppliers[0]?.id ?? "");
    }
  }, [selectedSupplierId, suppliers]);

  useEffect(() => {
    setShipState(INITIAL_SHIP_MODAL_STATE);
    setCorrectState(INITIAL_CORRECT_MODAL_STATE);
    setTrackingTarget(null);
    setModalError("");
  }, [selectedSupplierId]);

  const patchView = (patch: Partial<PortalViewState>) => setView((p) => ({ ...p, ...patch }));
  const patchShip = (patch: Partial<ShipModalState>) => setShipState((p) => ({ ...p, ...patch }));
  const patchCorrect = (patch: Partial<CorrectModalState>) =>
    setCorrectState((p) => ({ ...p, ...patch }));

  const healthQuery = useSupplierHealthQuery();
  const dispatchesQuery = useSupplierDispatchesQuery(liveUser.id, selectedSupplierId);
  const shipmentsQuery = useSupplierShipmentsQuery(liveUser.id, selectedSupplierId);
  const trackingQuery = useSupplierShipmentTrackingQuery(
    liveUser.id,
    selectedSupplierId,
    trackingTarget?.id ?? null,
  );

  const dispatches = useMemo(
    () => flattenInfinitePages(dispatchesQuery.data?.pages),
    [dispatchesQuery.data?.pages],
  );
  const shipments = useMemo(
    () => flattenInfinitePages(shipmentsQuery.data?.pages),
    [shipmentsQuery.data?.pages],
  );

  const rawError = dispatchesQuery.error ?? shipmentsQuery.error;
  const loadError = useMemo(
    () =>
      rawError ? classifyQueryError(rawError, "读取代发派单与包裹记录失败，请稍后重试") : null,
    [rawError],
  );
  const loading =
    Boolean(selectedSupplierId) &&
    (dispatchesQuery.isLoading ||
      shipmentsQuery.isLoading ||
      (dispatchesQuery.isRefetching && dispatches.length === 0));

  const handleRefresh = useCallback(() => {
    if (!selectedSupplierId) return;
    void Promise.all([dispatchesQuery.refetch(), shipmentsQuery.refetch()]);
  }, [selectedSupplierId, dispatchesQuery, shipmentsQuery]);

  const waybillMutation = useIssueSupplierWaybillMutation({
    onSuccess: (res, vars) => {
      setShipState((prev) =>
        prev.item?.id === vars.dispatchId
          ? { ...prev, trackingNo: res.trackingNo, issuedWaybill: res }
          : prev,
      );
      onNotify(
        res.provider === "SIMULATOR"
          ? `已生成模拟电子面单 ${res.trackingNo}`
          : `已获取电子面单 ${res.trackingNo}`,
        "success",
      );
    },
    onError: (cause) =>
      setModalError(formatClientError(cause, "supplier", "获取电子面单失败，请手动输入运单号")),
  });

  const shipMutation = useSupplierShipDispatchMutation(liveUser.id, selectedSupplierId, {
    onSuccess: () => {
      onNotify("代发包裹已成功录入并发货", "success");
      setShipState(INITIAL_SHIP_MODAL_STATE);
      setModalError("");
    },
    onError: (cause) => setModalError(formatClientError(cause, "supplier", "代发录单发货失败")),
  });

  const correctMutation = useSupplierCorrectTrackingMutation(liveUser.id, selectedSupplierId, {
    onSuccess: () => {
      onNotify("物流单号更正成功", "success");
      setCorrectState(INITIAL_CORRECT_MODAL_STATE);
      setModalError("");
    },
    onError: (cause) => setModalError(formatClientError(cause, "supplier", "更正物流单号失败")),
  });

  const shipDirty = Boolean(shipState.item && shipState.trackingNo.trim().length > 0);
  const correctDirty = Boolean(
    correctState.item &&
      (correctState.reason.trim().length > 0 ||
        correctState.trackingNo.trim() !== (correctState.item.trackingNo ?? "") ||
        correctState.carrier.trim() !== (correctState.item.carrier ?? "")),
  );

  const requestCloseShipModal = useCallback(() => {
    if (shipMutation.isPending || waybillMutation.isPending) return;
    if (shipDirty) {
      setShipState((prev) => ({ ...prev, dirtyConfirm: true }));
      return;
    }
    setShipState(INITIAL_SHIP_MODAL_STATE);
    setModalError("");
  }, [shipMutation.isPending, waybillMutation.isPending, shipDirty]);

  const requestCloseCorrectModal = useCallback(() => {
    if (correctMutation.isPending) return;
    if (correctDirty) {
      setCorrectState((prev) => ({ ...prev, dirtyConfirm: true }));
      return;
    }
    setCorrectState(INITIAL_CORRECT_MODAL_STATE);
    setModalError("");
  }, [correctMutation.isPending, correctDirty]);

  const handleCopyAddress = async (d: FulfillmentDispatchItem) => {
    const ok = await copyTextToClipboard(formatDispatchReceiverText(d));
    if (!ok) {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
      return;
    }
    patchView({ copiedId: d.id });
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      patchView({ copiedId: null });
    }, 1500);
    onNotify("收件人地址与电话已复制", "success");
  };

  const handleIssueDispatchWaybill = () => {
    const target = shipState.item;
    if (!target || shipMutation.isLocked()) return;
    setModalError("");
    waybillMutation.submit({
      supplierId: target.supplierId,
      dispatchId: target.id,
      carrierCode: resolveCarrierCode(shipState.carrier.trim()) || "SF",
      shippedQuantity: Object.values(target.shipped ?? {}).reduce((t, q) => t + q, 0),
    });
  };

  const submitShip = (event: FormEvent) => {
    event.preventDefault();
    const target = shipState.item;
    if (!target || waybillMutation.isLocked()) return;
    if (!shipState.carrier.trim() || !shipState.trackingNo.trim()) {
      setModalError("请选择快递公司并填写运单号");
      return;
    }
    const { quantities, error } = validateDispatchShipQuantities(target, shipState.lineQtys);
    if (error) {
      setModalError(error);
      return;
    }
    setModalError("");
    const resolvedCarrier = shipState.carrier.trim();
    shipMutation.submit({
      dispatchId: target.id,
      carrier: resolvedCarrier,
      carrierCode: resolveCarrierCode(resolvedCarrier) || null,
      trackingNo: shipState.trackingNo.trim(),
      quantities,
    });
  };

  const submitCorrectTracking = (event: FormEvent) => {
    event.preventDefault();
    const target = correctState.item;
    if (!target) return;
    if (!correctState.carrier.trim() || !correctState.trackingNo.trim() || !correctState.reason.trim()) {
      setModalError("请填写快递公司、新运单号及更正原因");
      return;
    }
    setModalError("");
    const resolvedCarrier = correctState.carrier.trim();
    correctMutation.submit({
      shipmentId: target.id,
      carrier: resolvedCarrier,
      carrierCode: resolveCarrierCode(resolvedCarrier) || null,
      trackingNo: correctState.trackingNo.trim(),
      reason: correctState.reason.trim(),
    });
  };

  const currentSupplier = suppliers.find((s) => s.id === selectedSupplierId);
  const pendingCount = dispatches.filter((d) => d.state === "PENDING").length;
  const partialCount = dispatches.filter(
    (d) => d.state === "PARTIALLY_SHIPPED" || d.state === "PARTIAL",
  ).length;
  const shippedDispatchCount = dispatches.filter((d) => d.state === "SHIPPED").length;

  const actionableDispatches = useMemo(
    () =>
      dispatches.filter(
        (d) =>
          d.state === "PENDING" ||
          d.state === "PARTIALLY_SHIPPED" ||
          d.state === "PARTIAL",
      ),
    [dispatches],
  );

  const handleDownloadCostCsv = async () => {
    if (!selectedSupplierId || costExportBusy) return;
    setCostExportBusy(true);
    try {
      const token = getAuthToken();
      const headers = token
        ? new Headers({ Authorization: `Bearer ${token}` })
        : undefined;
      const response = await fetch(
        `${configuredBase}/api/reports/supplier-reconciliation?supplierId=${encodeURIComponent(selectedSupplierId)}&format=csv`,
        { headers, credentials: "include" },
      );
      if (!response.ok) {
        throw new Error(`导出失败（HTTP ${response.status}）`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${currentSupplier?.name ?? "供应商"}-成本结算对账单-${formatShanghaiDate()}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      onNotify("供应商成本结算对账单 CSV 已下载", "success");
    } catch (err) {
      onNotify(
        formatClientError(err, "supplier", "下载成本对账单失败，请稍后重试"),
        "warning",
      );
    } finally {
      setCostExportBusy(false);
    }
  };

  const handlePrintPickingSheet = () => {
    if (actionableDispatches.length === 0) {
      onNotify("当前暂无待发货派单", "info");
      return;
    }
    printMergedPickingSheet(
      `${currentSupplier?.name ?? "源头工厂"} · 合并拣货单`,
      actionableDispatches.map((d) => ({
        refId: d.id,
        orderId: d.orderId,
        receiver: d.receiver || "收件客户",
        phone: d.phone ?? undefined,
        address: d.address ?? undefined,
        lines: d.lines.map((l) => ({
          title: l.title,
          skuCode: l.supplierSkuCode ?? undefined,
          qty: d.shippableQty?.[l.lineId] ?? 0,
        })),
      })),
    );
  };

  return (
    <div className="supplier-portal-shell min-h-screen bg-canvas-console">
      <SupplierPortalHeader
        currentSupplierName={currentSupplier?.name}
        suppliers={suppliers}
        selectedSupplierId={selectedSupplierId}
        availableWorkspaces={availableWorkspaces}
        marketLink={
          <a
            href="#market"
            className="storefront-jump-link is-merchant inline-flex items-center gap-1.5 rounded-md border border-brand-merchant-border bg-brand-merchant-soft px-3 py-1 text-dense font-medium text-brand-merchant no-underline transition hover:bg-brand-merchant hover:text-white"
          >
            <Icon name="cart" size={15} />
            <span>逛采购商城</span>
          </a>
        }
        onSelectSupplier={setSelectedSupplierId}
        onWorkspaceChange={onWorkspaceChange}
        onLogout={onLogout}
      />

      <main className="supplier-portal-main mx-auto max-w-7xl px-6 py-5">
        <SupplierPortalToolbar
          loading={loading}
          loadError={loadError}
          dispatches={dispatches}
          shipments={shipments}
          pendingCount={pendingCount}
          partialCount={partialCount}
          shippedDispatchCount={shippedDispatchCount}
          view={view}
          costExportBusy={costExportBusy}
          onExportCsv={() => {
            exportPortalStatementCsv(currentSupplier?.name ?? "供应商", dispatches, shipments);
            onNotify("派单明细 CSV 已导出", "success");
          }}
          onDownloadCostCsv={() => void handleDownloadCostCsv()}
          onOpenBatchImport={() => setBatchImportOpen(true)}
          onPrintPickingSheet={handlePrintPickingSheet}
          onRefresh={handleRefresh}
          onPatchView={patchView}
        />

        <SupplierPortalContentCard
          view={view}
          loading={loading}
          loadingMoreDispatches={dispatchesQuery.isFetchingNextPage}
          loadingMoreShipments={shipmentsQuery.isFetchingNextPage}
          loadError={loadError}
          dispatches={dispatches}
          filteredDispatches={filterSupplierDispatches(dispatches, view.dispatchFilter, view.query)}
          shipments={shipments}
          filteredShipments={filterSupplierShipments(shipments, view.query)}
          hasMoreDispatches={Boolean(dispatchesQuery.hasNextPage)}
          hasMoreShipments={Boolean(shipmentsQuery.hasNextPage)}
          trackingTarget={trackingTarget}
          trackingData={trackingQuery.data}
          trackingLoading={trackingQuery.isLoading}
          trackingError={
            trackingQuery.error
              ? formatClientError(trackingQuery.error, "supplier", "当前环境暂未开通实时物流轨迹查询")
              : ""
          }
          onPatchView={patchView}
          onRetry={handleRefresh}
          onCopyAddress={(d) => void handleCopyAddress(d)}
          onOpenShipModal={(item) => {
            setModalError("");
            setShipState(createOpenShipModalState(item));
          }}
          onOpenCorrectModal={(item) => {
            setModalError("");
            setCorrectState(createOpenCorrectModalState(item));
          }}
          onOpenTrackingDrawer={setTrackingTarget}
          onCloseTrackingDrawer={() => setTrackingTarget(null)}
          onLoadMoreDispatches={() => {
            if (dispatchesQuery.hasNextPage && !dispatchesQuery.isFetchingNextPage) {
              void dispatchesQuery.fetchNextPage();
            }
          }}
          onLoadMoreShipments={() => {
            if (shipmentsQuery.hasNextPage && !shipmentsQuery.isFetchingNextPage) {
              void shipmentsQuery.fetchNextPage();
            }
          }}
        />
      </main>

      <SupplierShipModal
        shipState={shipState}
        shipDirty={shipDirty}
        busy={shipMutation.isPending}
        waybillBusy={waybillMutation.isPending}
        modalError={modalError}
        copiedId={view.copiedId}
        health={healthQuery.data ?? null}
        onPatch={patchShip}
        onToggleSplitLines={() => setShipState((p) => ({ ...p, splitLines: !p.splitLines }))}
        onLineQtyChange={(lineId, val) =>
          setShipState((p) => ({ ...p, lineQtys: { ...p.lineQtys, [lineId]: val } }))
        }
        onCopyAddress={(d) => void handleCopyAddress(d)}
        onIssueWaybill={handleIssueDispatchWaybill}
        onRequestClose={requestCloseShipModal}
        onDiscardClose={() => {
          if (shipMutation.isPending || waybillMutation.isPending) return;
          setShipState(INITIAL_SHIP_MODAL_STATE);
          setModalError("");
        }}
        onSubmit={submitShip}
      />

      <SupplierCorrectTrackingModal
        correctState={correctState}
        correctDirty={correctDirty}
        busy={correctMutation.isPending}
        modalError={modalError}
        onPatch={patchCorrect}
        onRequestClose={requestCloseCorrectModal}
        onDiscardClose={() => {
          setCorrectState(INITIAL_CORRECT_MODAL_STATE);
          setModalError("");
        }}
        onSubmit={submitCorrectTracking}
      />

      <BatchWaybillImportModal
        open={batchImportOpen}
        mode="dispatch"
        title="批量导入代发运单（CSV）"
        resolveMatch={(targetId) => {
          const found = actionableDispatches.find(
            (d) => d.id === targetId || d.orderId === targetId,
          );
          if (!found) {
            return { matched: false, hint: "未找到待发派单（或已发完）" };
          }
          const totalShippable = Object.values(found.shippableQty ?? {}).reduce(
            (sum, q) => sum + q,
            0,
          );
          if (totalShippable <= 0) {
            return { matched: false, hint: "可发数量为 0" };
          }
          return {
            matched: true,
            hint: `匹配派单 ${found.id}（将发 ${totalShippable} 件）`,
          };
        }}
        onExecuteRow={async (row) => {
          const found = actionableDispatches.find(
            (d) => d.id === row.targetId || d.orderId === row.targetId,
          );
          if (!found) {
            throw new Error("未找到匹配待发派单");
          }
          const quantities: Record<string, number> = {};
          for (const line of found.lines) {
            const qty = found.shippableQty?.[line.lineId] ?? 0;
            if (qty > 0) quantities[line.lineId] = qty;
          }
          if (Object.keys(quantities).length === 0) {
            throw new Error("该派单当前可发数量为 0");
          }
          await httpClient.command(
            "dispatch.ship",
            {
              dispatchId: found.id,
              carrier: row.carrier,
              carrierCode: resolveCarrierCode(row.carrier) || null,
              trackingNo: row.trackingNo,
              quantities,
            },
            { surface: "supplier" },
          );
        }}
        onCompleted={({ succeeded, failed }) => {
          handleRefresh();
          onNotify(
            `批量回传完成：成功 ${succeeded} 单${failed > 0 ? `，失败 ${failed} 单` : ""}`,
            failed > 0 ? "warning" : "success",
          );
        }}
        onClose={() => setBatchImportOpen(false)}
      />
    </div>
  );
}
