import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useOverlayLayer } from "../components/Overlays";
import { Icon } from "../components/ui";
import { api } from "../services/api";
import type { FulfillmentDispatchItem, HealthStatus, LiveUser, SupplierShipmentItem, ToastMessage, Workspace } from "../types";
import { classifyQueryError, useRequestEpoch } from "../utils/useRequestEpoch";
import { formatMerchantError, isAbortError, resolveCarrierCode } from "./merchant/merchantApi";
import { loadSupplierDispatchesPage, loadSupplierShipmentsPage } from "./merchant/api/merchantSupplierApi";
import { copyTextToClipboard } from "./merchant/shared";
import { SupplierCorrectTrackingModal } from "./supplier/SupplierCorrectTrackingModal";
import { SupplierPortalContentCard } from "./supplier/SupplierPortalTables";
import { SupplierPortalHeader, SupplierPortalToolbar } from "./supplier/SupplierPortalToolbar";
import { SupplierShipModal } from "./supplier/SupplierShipModal";
import {
  EMPTY_PORTAL_DATA_FIELDS,
  INITIAL_CORRECT_MODAL_STATE,
  INITIAL_SHIP_MODAL_STATE,
  INITIAL_VIEW_STATE,
  createInitialPortalDataState,
  createOpenCorrectModalState,
  createOpenShipModalState,
  createSupplierWriteGate,
  exportPortalStatementCsv,
  filterSupplierDispatches,
  filterSupplierShipments,
  formatDispatchReceiverText,
  mergeUniqueById,
  validateDispatchShipQuantities,
  type CorrectModalState,
  type PortalDataState,
  type PortalViewState,
  type ShipModalState,
  type SubmitState,
  type SupplierWriteGate,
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
  const [portal, setPortal] = useState<PortalDataState>(() =>
    createInitialPortalDataState(Boolean(api.isLive())),
  );
  const [shipState, setShipState] = useState<ShipModalState>(INITIAL_SHIP_MODAL_STATE);
  const [correctState, setCorrectState] = useState<CorrectModalState>(INITIAL_CORRECT_MODAL_STATE);
  const [submitState, setSubmitState] = useState<SubmitState>({ busy: false, modalError: "" });
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const shipModalRef = useRef<HTMLDivElement | null>(null);
  const correctModalRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const gateRef = useRef<SupplierWriteGate | null>(null);
  const getGate = useCallback(() => (gateRef.current ??= createSupplierWriteGate()), []);

  useEffect(() => {
    const gate = getGate();
    gate.activate();
    return () => {
      gate.dispose();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    };
  }, [getGate]);

  useEffect(() => {
    getGate().syncContext(selectedSupplierId, shipState.item?.id ?? null);
  }, [getGate, selectedSupplierId, shipState.item]);

  const { nextEpoch, isCurrent, resetLoadMore, runLoadMore } =
    useRequestEpoch(selectedSupplierId);
  const setLoadingMore = useCallback(
    (loadingMore: boolean) => setPortal((prev) => ({ ...prev, loadingMore })),
    [],
  );

  useEffect(() => {
    resetLoadMore();
  }, [view.tab, resetLoadMore]);

  const patchView = (patch: Partial<PortalViewState>) => setView((prev) => ({ ...prev, ...patch }));
  const patchShip = (patch: Partial<ShipModalState>) => setShipState((prev) => ({ ...prev, ...patch }));
  const patchCorrect = (patch: Partial<CorrectModalState>) =>
    setCorrectState((prev) => ({ ...prev, ...patch }));

  useEffect(() => {
    if (suppliers.length > 0 && !suppliers.some((s) => s.id === selectedSupplierId)) {
      setSelectedSupplierId(suppliers[0].id);
    }
  }, [selectedSupplierId, suppliers]);

  // Immediately clear cross-tenant state and close modals on supplier switch
  useEffect(() => {
    getGate().resetTenant();
    setPortal((prev) => ({ ...prev, ...EMPTY_PORTAL_DATA_FIELDS, loadError: null }));
    setShipState((prev) => ({ ...prev, item: null, dirtyConfirm: false, waybillBusy: false, issuedWaybill: null }));
    setCorrectState((prev) => ({ ...prev, item: null, dirtyConfirm: false }));
    setSubmitState({ busy: false, modalError: "" });
  }, [getGate, selectedSupplierId]);

  const shipDirty = Boolean(shipState.item && shipState.trackingNo.trim().length > 0);
  const correctDirty = Boolean(
    correctState.item &&
      (correctState.reason.trim().length > 0 ||
        correctState.trackingNo.trim() !== (correctState.item.trackingNo ?? "") ||
        correctState.carrier.trim() !== (correctState.item.carrier ?? "")),
  );

  const requestCloseShipModal = useCallback(() => {
    if (submitState.busy) return;
    if (shipDirty) {
      setShipState((prev) => ({ ...prev, dirtyConfirm: true }));
      return;
    }
    getGate().resetWaybill();
    setShipState((prev) => ({ ...prev, item: null, dirtyConfirm: false, waybillBusy: false }));
  }, [getGate, submitState.busy, shipDirty]);

  const requestCloseCorrectModal = useCallback(() => {
    if (submitState.busy) return;
    setCorrectState((prev) => (correctDirty ? { ...prev, dirtyConfirm: true } : { ...prev, item: null, dirtyConfirm: false }));
  }, [submitState.busy, correctDirty]);

  useOverlayLayer(Boolean(shipState.item), { onEscape: requestCloseShipModal, containerRef: shipModalRef, trapFocus: true });
  useOverlayLayer(Boolean(correctState.item), { onEscape: requestCloseCorrectModal, containerRef: correctModalRef, trapFocus: true });

  const loadPortalData = useCallback(async () => {
    if (!api.isLive() || !selectedSupplierId) {
      setPortal((prev) => ({ ...prev, loading: false }));
      return;
    }
    const { epoch, signal } = nextEpoch();
    setPortal((prev) => ({ ...prev, loading: true, loadError: null }));
    try {
      const [dispPage, shipPage] = await Promise.all([
        loadSupplierDispatchesPage(selectedSupplierId, { signal }),
        loadSupplierShipmentsPage(selectedSupplierId, { signal }),
      ]);
      if (!isCurrent(epoch)) return;
      resetLoadMore();
      setPortal((prev) => ({
        ...prev,
        dispatches: dispPage.items,
        dispatchesNextCursor: dispPage.nextCursor,
        shipments: shipPage.items,
        shipmentsNextCursor: shipPage.nextCursor,
        loadError: null,
      }));
    } catch (cause) {
      if (isAbortError(cause) || !isCurrent(epoch)) return;
      setPortal((prev) => ({
        ...prev,
        ...EMPTY_PORTAL_DATA_FIELDS,
        loadError: classifyQueryError(cause, "读取代发派单与包裹记录失败，请稍后重试"),
      }));
    } finally {
      if (isCurrent(epoch)) setPortal((prev) => ({ ...prev, loading: false }));
    }
  }, [selectedSupplierId, nextEpoch, isCurrent, resetLoadMore]);

  useEffect(() => {
    void loadPortalData();
  }, [loadPortalData]);

  useEffect(() => {
    if (!api.isLive()) return;
    let active = true;
    void api.health().then((h) => { if (active) setHealth(h); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const handleLoadMoreDispatches = () => {
    if (!portal.dispatchesNextCursor || portal.loading || !selectedSupplierId) return;
    const activeId = selectedSupplierId;
    const cursor = portal.dispatchesNextCursor;
    return runLoadMore(
      setLoadingMore,
      async ({ signal, isCurrent: isLoadMoreCurrent }) => {
        const next = await loadSupplierDispatchesPage(activeId, { cursor, signal });
        if (!isLoadMoreCurrent()) return;
        setPortal((prev) => ({
          ...prev,
          dispatches: mergeUniqueById(prev.dispatches, next.items),
          dispatchesNextCursor: next.nextCursor,
        }));
      },
      (cause) => onNotify(formatMerchantError(cause, "加载更多代发派单失败"), "warning"),
    );
  };

  const handleLoadMoreShipments = () => {
    if (!portal.shipmentsNextCursor || portal.loading || !selectedSupplierId) return;
    const activeId = selectedSupplierId;
    const cursor = portal.shipmentsNextCursor;
    return runLoadMore(
      setLoadingMore,
      async ({ signal, isCurrent: isLoadMoreCurrent }) => {
        const next = await loadSupplierShipmentsPage(activeId, { cursor, signal });
        if (!isLoadMoreCurrent()) return;
        setPortal((prev) => ({
          ...prev,
          shipments: mergeUniqueById(prev.shipments, next.items),
          shipmentsNextCursor: next.nextCursor,
        }));
      },
      (cause) => onNotify(formatMerchantError(cause, "加载更多包裹记录失败"), "warning"),
    );
  };

  const handleCopyAddress = async (d: FulfillmentDispatchItem) => {
    const ok = await copyTextToClipboard(formatDispatchReceiverText(d));
    if (!getGate().isMounted()) return;
    if (ok) {
      patchView({ copiedId: d.id });
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (getGate().isMounted()) patchView({ copiedId: null });
      }, 1500);
      onNotify("收件人地址与电话已复制", "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  const openShipModal = (item: FulfillmentDispatchItem) => {
    getGate().resetWaybill();
    setSubmitState((prev) => ({ ...prev, modalError: "" }));
    setShipState(createOpenShipModalState(item));
  };

  const handleIssueDispatchWaybill = async () => {
    const target = shipState.item;
    if (!target || !api.isLive()) return;
    const guard = getGate().beginWaybill(selectedSupplierId, target.id);
    if (!guard) return;
    const resolvedCode = resolveCarrierCode(shipState.carrier.trim()) || "SF";
    setSubmitState((prev) => ({ ...prev, modalError: "" }));
    patchShip({ waybillBusy: true });
    try {
      const shippedTotal = Object.values(target.shipped ?? {}).reduce((t, q) => t + q, 0);
      const res = await api.issueWaybill(
        { supplierId: target.supplierId, dispatchId: target.id, carrierCode: resolvedCode },
        shippedTotal,
      );
      if (!guard.isCurrent()) return;
      patchShip({ trackingNo: res.trackingNo, issuedWaybill: res });
      onNotify(
        res.provider === "SIMULATOR" ? `已生成模拟电子面单 ${res.trackingNo}` : `已获取电子面单 ${res.trackingNo}`,
        "success",
      );
    } catch (cause) {
      if (!guard.isCurrent()) return;
      setSubmitState((prev) => ({ ...prev, modalError: formatMerchantError(cause, "获取电子面单失败，请手动输入运单号") }));
    } finally {
      guard.finish(() => patchShip({ waybillBusy: false }));
    }
  };

  const submitShip = async (event: FormEvent) => {
    event.preventDefault();
    const target = shipState.item;
    if (!target) return;
    if (!shipState.carrier.trim() || !shipState.trackingNo.trim()) {
      setSubmitState((prev) => ({ ...prev, modalError: "请选择快递公司并填写运单号" }));
      return;
    }
    const { quantities, error } = validateDispatchShipQuantities(target, shipState.lineQtys);
    if (error) {
      setSubmitState((prev) => ({ ...prev, modalError: error }));
      return;
    }
    const guard = getGate().beginSubmit(selectedSupplierId, true);
    if (!guard) return;
    const resolvedCarrier = shipState.carrier.trim();
    setSubmitState({ busy: true, modalError: "" });
    try {
      await api.runCommand("dispatch.ship", {
        dispatchId: target.id,
        carrier: resolvedCarrier,
        carrierCode: resolveCarrierCode(resolvedCarrier) || null,
        trackingNo: shipState.trackingNo.trim(),
        quantities,
      });
      if (!guard.isCurrent()) return;
      onNotify("代发包裹已成功录入并发货", "success");
      patchShip({ item: null, dirtyConfirm: false });
      await loadPortalData();
    } catch (cause) {
      if (!guard.isCurrent()) return;
      setSubmitState((prev) => ({ ...prev, modalError: formatMerchantError(cause, "代发录单发货失败") }));
    } finally {
      guard.finish(() => setSubmitState((prev) => ({ ...prev, busy: false })));
    }
  };

  const openCorrectModal = (item: SupplierShipmentItem) => {
    setSubmitState((prev) => ({ ...prev, modalError: "" }));
    setCorrectState(createOpenCorrectModalState(item));
  };

  const submitCorrectTracking = async (event: FormEvent) => {
    event.preventDefault();
    const target = correctState.item;
    if (!target) return;
    if (!correctState.carrier.trim() || !correctState.trackingNo.trim() || !correctState.reason.trim()) {
      setSubmitState((prev) => ({ ...prev, modalError: "请填写快递公司、新运单号及更正原因" }));
      return;
    }
    const guard = getGate().beginSubmit(selectedSupplierId);
    if (!guard) return;
    const resolvedCarrier = correctState.carrier.trim();
    setSubmitState({ busy: true, modalError: "" });
    try {
      await api.runCommand("shipment.correctTracking", {
        shipmentId: target.id,
        carrier: resolvedCarrier,
        carrierCode: resolveCarrierCode(resolvedCarrier) || null,
        trackingNo: correctState.trackingNo.trim(),
        reason: correctState.reason.trim(),
      });
      if (!guard.isCurrent()) return;
      onNotify("物流单号更正成功", "success");
      patchCorrect({ item: null, dirtyConfirm: false });
      await loadPortalData();
    } catch (cause) {
      if (!guard.isCurrent()) return;
      setSubmitState((prev) => ({ ...prev, modalError: formatMerchantError(cause, "更正物流单号失败") }));
    } finally {
      guard.finish(() => setSubmitState((prev) => ({ ...prev, busy: false })));
    }
  };

  const currentSupplier = suppliers.find((s) => s.id === selectedSupplierId);
  const { loading, loadingMore, loadError, dispatches, shipments } = portal;
  const pendingCount = dispatches.filter((d) => d.state === "PENDING").length;
  const partialCount = dispatches.filter(
    (d) => d.state === "PARTIALLY_SHIPPED" || d.state === "PARTIAL",
  ).length;
  const shippedDispatchCount = dispatches.filter((d) => d.state === "SHIPPED").length;
  const filteredDispatches = filterSupplierDispatches(dispatches, view.dispatchFilter, view.query);
  const filteredShipments = filterSupplierShipments(shipments, view.query);

  return (
    <div className="supplier-portal-shell">
      <SupplierPortalHeader
        currentSupplierName={currentSupplier?.name}
        suppliers={suppliers}
        selectedSupplierId={selectedSupplierId}
        availableWorkspaces={availableWorkspaces}
        marketLink={
          <a href="#market" className="storefront-jump-link is-merchant">
            <Icon name="cart" size={15} />
            <span>逛采购商城</span>
          </a>
        }
        onSelectSupplier={setSelectedSupplierId}
        onWorkspaceChange={onWorkspaceChange}
        onLogout={onLogout}
      />

      <main className="supplier-portal-main">
        <SupplierPortalToolbar
          loading={loading}
          loadError={loadError}
          dispatches={dispatches}
          shipments={shipments}
          pendingCount={pendingCount}
          partialCount={partialCount}
          shippedDispatchCount={shippedDispatchCount}
          view={view}
          onExportCsv={() => {
            exportPortalStatementCsv(currentSupplier?.name ?? "供应商", dispatches, shipments);
            onNotify("发货对账单 CSV 已导出", "success");
          }}
          onRefresh={() => void loadPortalData()}
          onPatchView={patchView}
        />

        <SupplierPortalContentCard
          view={view}
          loading={loading}
          loadingMore={loadingMore}
          loadError={loadError}
          dispatches={dispatches}
          filteredDispatches={filteredDispatches}
          shipments={shipments}
          filteredShipments={filteredShipments}
          dispatchesNextCursor={portal.dispatchesNextCursor}
          shipmentsNextCursor={portal.shipmentsNextCursor}
          onPatchView={patchView}
          onRetry={() => void loadPortalData()}
          onCopyAddress={(d) => void handleCopyAddress(d)}
          onOpenShipModal={openShipModal}
          onOpenCorrectModal={openCorrectModal}
          onLoadMoreDispatches={() => void handleLoadMoreDispatches()}
          onLoadMoreShipments={() => void handleLoadMoreShipments()}
        />
      </main>

      <SupplierShipModal
        modalRef={shipModalRef}
        shipState={shipState}
        shipDirty={shipDirty}
        busy={submitState.busy}
        modalError={submitState.modalError}
        copiedId={view.copiedId}
        health={health}
        onPatch={patchShip}
        onToggleSplitLines={() => setShipState((prev) => ({ ...prev, splitLines: !prev.splitLines }))}
        onLineQtyChange={(lineId, value) =>
          setShipState((prev) => ({ ...prev, lineQtys: { ...prev.lineQtys, [lineId]: value } }))
        }
        onCopyAddress={(d) => void handleCopyAddress(d)}
        onIssueWaybill={() => void handleIssueDispatchWaybill()}
        onRequestClose={requestCloseShipModal}
        onDiscardClose={() => {
          if (submitState.busy) return;
          getGate().resetWaybill();
          patchShip({ item: null, dirtyConfirm: false, waybillBusy: false });
        }}
        onSubmit={submitShip}
      />

      <SupplierCorrectTrackingModal
        modalRef={correctModalRef}
        correctState={correctState}
        correctDirty={correctDirty}
        busy={submitState.busy}
        modalError={submitState.modalError}
        onPatch={patchCorrect}
        onRequestClose={requestCloseCorrectModal}
        onDiscardClose={() => patchCorrect({ item: null, dirtyConfirm: false })}
        onSubmit={submitCorrectTracking}
      />
    </div>
  );
}
