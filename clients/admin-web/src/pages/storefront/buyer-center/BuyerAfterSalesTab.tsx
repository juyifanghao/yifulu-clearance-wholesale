import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { Image as ImageIcon } from "lucide-react";
import { QueryErrorBanner } from "../../../components/ui/LayoutPrimitives";
import { formatAfterSalesTimelineNote } from "../../../domain/afterSalesTimeline";
import { api } from "../../../services/api";
import type { QueryErrorInfo } from "../../../utils/queryError";
import {
  SF_ALERT_ERROR,
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY_SM,
  SF_INPUT,
  SF_STATE_BOX,
  StorefrontDialog,
} from "../StorefrontPrimitives";
import { InlinePopconfirm } from "../StorefrontWidgets";
import { storefrontApi, translateStorefrontError } from "../storefrontApi";
import {
  afterSalesResolutionModeLabelOf,
  afterSalesStateInfo,
  afterSalesTimelineLabel,
  afterSalesTypeLabelOf,
  deriveReturnShipmentDeadlineIso,
  formatDateTime,
  formatYuan,
  shortDocNo,
} from "../storefrontFormat";
import { buildBuyerOrderHash } from "../storefrontRouting";
import type { BuyerAfterSales } from "../storefrontTypes";
import type { KeyedActionGate } from "./buyerCenterGuards";
import { allocationYuan, storefrontToneBadgeClass } from "./buyerCenterModels";

interface ReturnDraft {
  carrier: string;
  tracking: string;
}

type AfterSalesFilterBucket = "ALL" | "PENDING" | "RETURN" | "DISPUTED" | "DONE";

const TERMINAL_AFTERSALES_STATES = new Set([
  "REFUNDED",
  "WITHDRAWN",
  "CLOSED",
]);

function resolveAfterSalesFilterBucket(
  state: string | undefined | null,
): Exclude<AfterSalesFilterBucket, "ALL"> {
  const normalized = (state ?? "").trim().toUpperCase();
  if (normalized === "RETURN_REQUIRED") return "RETURN";
  if (normalized === "DISPUTED") return "DISPUTED";
  if (TERMINAL_AFTERSALES_STATES.has(normalized)) return "DONE";
  return "PENDING";
}

const DEFAULT_RETURN_DRAFT: ReturnDraft = {
  carrier: "顺丰速运",
  tracking: "",
};

function BuyerAfterSalesEvidenceStrip({
  evidenceIds,
  onPreview,
}: {
  evidenceIds: readonly string[];
  onPreview: (url: string, label: string) => void;
}) {
  const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (evidenceIds.length === 0) return;
    let cancelled = false;
    for (const evId of evidenceIds) {
      if (!evId) continue;
      const cached = api.getCachedEvidenceUrl(evId);
      if (cached) {
        setUrls((prev) => (prev[evId] ? prev : { ...prev, [evId]: cached }));
        continue;
      }
      void api
        .fetchEvidenceObjectUrl(evId)
        .then((url) => {
          if (cancelled) {
            URL.revokeObjectURL(url);
            return;
          }
          api.cacheEvidenceUrl(evId, url);
          setUrls((prev) => ({ ...prev, [evId]: url }));
        })
        .catch(() => {
          // 静默降级为占位标签，不阻断售后卡片展示
        });
    }
    return () => {
      cancelled = true;
    };
  }, [evidenceIds]);

  if (evidenceIds.length === 0) return null;

  return (
    <div className="space-y-1.5 pt-1">
      <div className="text-caption font-semibold text-ink-muted">
        已上传举证照片（{evidenceIds.length} 张）
      </div>
      <div className="flex flex-wrap gap-2">
        {evidenceIds.map((evId, idx) => {
          const src = urls[evId];
          const label = `售后举证图 ${idx + 1}`;
          return (
            <button
              key={evId}
              type="button"
              disabled={!src}
              onClick={() => src && onPreview(src, label)}
              className="group relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg border border-line bg-canvas-subtle transition-colors hover:border-brand-storefront disabled:cursor-default"
              aria-label={`查看${label}`}
            >
              {src ? (
                <img
                  src={src}
                  alt={label}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="flex flex-col items-center gap-0.5 text-2xs text-ink-muted">
                  <ImageIcon size={14} />
                  <span>图 {idx + 1}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function BuyerAfterSalesTab({
  actionGateRef,
  afterSales,
  afterSalesError,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onReload,
  onOpenOrder,
  onBackToOrders,
  onNotify,
}: {
  actionGateRef: MutableRefObject<KeyedActionGate>;
  afterSales: BuyerAfterSales[];
  afterSalesError: QueryErrorInfo | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onReload: () => Promise<void>;
  onOpenOrder?: (orderId: string) => void;
  onBackToOrders?: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [statusFilter, setStatusFilter] =
    useState<AfterSalesFilterBucket>("ALL");
  const [returnTargetId, setReturnTargetId] = useState("");
  const [returnDrafts, setReturnDrafts] = useState<Record<string, ReturnDraft>>(
    {},
  );
  const [returnFormErrors, setReturnFormErrors] = useState<
    Record<string, string>
  >({});
  const [disputeTargetId, setDisputeTargetId] = useState("");
  const [disputeDrafts, setDisputeDrafts] = useState<Record<string, string>>(
    {},
  );
  const [disputeFormErrors, setDisputeFormErrors] = useState<
    Record<string, string>
  >({});
  const [previewEvidence, setPreviewEvidence] = useState<{
    url: string;
    label: string;
  } | null>(null);
  const [pendingCounterConfirm, setPendingCounterConfirm] = useState<{
    afId: string;
    accept: boolean;
    requestedYuan: string;
    counterYuan: string;
  } | null>(null);
  const [actionBusyId, setActionBusyId] = useState("");
  const tabMountedRef = useRef(true);

  useEffect(() => {
    tabMountedRef.current = true;
    return () => {
      tabMountedRef.current = false;
    };
  }, []);

  const clearReturnFormState = useCallback((afId: string) => {
    setReturnTargetId((prev) => (prev === afId ? "" : prev));
    setReturnDrafts((prev) => {
      if (!(afId in prev)) return prev;
      const next = { ...prev };
      delete next[afId];
      return next;
    });
    setReturnFormErrors((prev) => {
      if (!(afId in prev)) return prev;
      const next = { ...prev };
      delete next[afId];
      return next;
    });
  }, []);

  const clearDisputeFormState = useCallback((afId: string) => {
    setDisputeTargetId((prev) => (prev === afId ? "" : prev));
    setDisputeDrafts((prev) => {
      if (!(afId in prev)) return prev;
      const next = { ...prev };
      delete next[afId];
      return next;
    });
    setDisputeFormErrors((prev) => {
      if (!(afId in prev)) return prev;
      const next = { ...prev };
      delete next[afId];
      return next;
    });
  }, []);

  useEffect(() => {
    if (disputeTargetId) {
      const target = afterSales.find((item) => item.id === disputeTargetId);
      if (!target || target.state !== "REJECTED") {
        clearDisputeFormState(disputeTargetId);
      }
    }
    if (returnTargetId) {
      const target = afterSales.find((item) => item.id === returnTargetId);
      if (!target || target.state !== "RETURN_REQUIRED") {
        clearReturnFormState(returnTargetId);
      }
    }
  }, [
    afterSales,
    clearDisputeFormState,
    clearReturnFormState,
    disputeTargetId,
    returnTargetId,
  ]);

  const getReturnDraft = (afId: string): ReturnDraft =>
    returnDrafts[afId] ?? DEFAULT_RETURN_DRAFT;

  const updateReturnDraft = (afId: string, patch: Partial<ReturnDraft>) => {
    setReturnDrafts((prev) => ({
      ...prev,
      [afId]: { ...(prev[afId] ?? DEFAULT_RETURN_DRAFT), ...patch },
    }));
    setReturnFormErrors((prev) =>
      prev[afId] ? { ...prev, [afId]: "" } : prev,
    );
  };

  const updateDisputeDraft = (afId: string, value: string) => {
    setDisputeDrafts((prev) => ({ ...prev, [afId]: value }));
    setDisputeFormErrors((prev) =>
      prev[afId] ? { ...prev, [afId]: "" } : prev,
    );
  };

  const jumpToOrder = (orderId: string) => {
    const cleanId = orderId.trim();
    if (!cleanId) return;
    if (onOpenOrder) {
      onOpenOrder(cleanId);
      return;
    }
    if (typeof window !== "undefined") {
      window.location.hash = buildBuyerOrderHash(cleanId);
    }
  };

  const jumpToOrdersTab = () => {
    if (onBackToOrders) {
      onBackToOrders();
      return;
    }
    if (typeof window !== "undefined") {
      window.location.hash = "#market/buyer/orders";
    }
  };

  const bucketCounts = useMemo(() => {
    const counts: Record<AfterSalesFilterBucket, number> = {
      ALL: afterSales.length,
      PENDING: 0,
      RETURN: 0,
      DISPUTED: 0,
      DONE: 0,
    };
    for (const af of afterSales) {
      counts[resolveAfterSalesFilterBucket(af.state)] += 1;
    }
    return counts;
  }, [afterSales]);

  const filteredAfterSales = useMemo(() => {
    if (statusFilter === "ALL") return afterSales;
    return afterSales.filter(
      (af) => resolveAfterSalesFilterBucket(af.state) === statusFilter,
    );
  }, [afterSales, statusFilter]);

  const filterOptions: ReadonlyArray<
    readonly [AfterSalesFilterBucket, string, number]
  > = [
    ["ALL", "全部", bucketCounts.ALL],
    ["PENDING", "待处理/协商中", bucketCounts.PENDING],
    ["RETURN", "待退货寄回", bucketCounts.RETURN],
    ["DISPUTED", "平台介入中", bucketCounts.DISPUTED],
    ["DONE", "已完结", bucketCounts.DONE],
  ];

  const runLocked = (
    lockKey: string,
    busyId: string,
    task: (epoch: number) => Promise<void>,
  ) =>
    actionGateRef.current.runExclusive(lockKey, task, (busy) => {
      if (!tabMountedRef.current) return;
      setActionBusyId((prev) => (busy ? busyId : prev === busyId ? "" : prev));
    });

  const handleConfirmCounter = (afId: string, accept: boolean) =>
    runLocked(`aftersales:${afId}`, afId, async (epoch) => {
      try {
        await storefrontApi.confirmAfterSalesCounter(afId, accept);
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify(
          accept
            ? "已确认接受商家协商赔偿金额，进入退款流程"
            : "已拒绝商家协商方案，您可在 7 天内申请平台客服介入",
          accept ? "success" : "info",
        );
        await onReload();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause), "warning");
        }
      }
    });

  const handleWithdrawAfterSales = (afId: string) =>
    runLocked(`aftersales:${afId}`, afId, async (epoch) => {
      try {
        await storefrontApi.withdrawAfterSales(afId);
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("已撤回售后申请", "info");
        if (tabMountedRef.current) {
          clearDisputeFormState(afId);
          clearReturnFormState(afId);
        }
        await onReload();
      } catch (cause) {
        if (actionGateRef.current.isCurrent(epoch)) {
          onNotify(translateStorefrontError(cause), "warning");
        }
      }
    });

  const handleReturnAfterSales = (afId: string) =>
    runLocked(`aftersales:${afId}`, afId, async (epoch) => {
      const draft = getReturnDraft(afId);
      const carrier = draft.carrier.trim();
      const tracking = draft.tracking.trim();
      if (!carrier) {
        setReturnFormErrors((prev) => ({
          ...prev,
          [afId]: "请填写退货快递公司",
        }));
        return;
      }
      if (carrier.length > 80) {
        setReturnFormErrors((prev) => ({
          ...prev,
          [afId]: "快递公司名称最多 80 个字符",
        }));
        return;
      }
      if (!tracking) {
        setReturnFormErrors((prev) => ({
          ...prev,
          [afId]: "请填写退货运单号",
        }));
        return;
      }
      if (tracking.length > 100) {
        setReturnFormErrors((prev) => ({
          ...prev,
          [afId]: "退货运单号最多 100 个字符",
        }));
        return;
      }

      setReturnFormErrors((prev) => ({ ...prev, [afId]: "" }));
      try {
        await storefrontApi.returnAfterSales(afId, carrier, tracking);
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("退货物流单号已提交", "success");
        if (tabMountedRef.current) {
          clearReturnFormState(afId);
        }
        await onReload();
      } catch (cause) {
        if (!actionGateRef.current.isCurrent(epoch)) return;
        const message = translateStorefrontError(cause);
        if (tabMountedRef.current) {
          setReturnFormErrors((prev) => ({ ...prev, [afId]: message }));
        }
        const code = (cause as { code?: string })?.code;
        if (
          code === "RETURN_SHIPMENT_WINDOW_EXPIRED" ||
          code === "INVALID_AFTERSALES_STATE"
        ) {
          void onReload();
        }
      }
    });

  const handleDisputeAfterSales = (afId: string) =>
    runLocked(`aftersales:${afId}`, afId, async (epoch) => {
      const reason = (disputeDrafts[afId] ?? "").trim();
      if (!reason) {
        setDisputeFormErrors((prev) => ({
          ...prev,
          [afId]: "请填写补充申诉说明",
        }));
        return;
      }
      if (reason.length > 1000) {
        setDisputeFormErrors((prev) => ({
          ...prev,
          [afId]: "补充申诉说明最多 1000 个字符",
        }));
        return;
      }

      setDisputeFormErrors((prev) => ({ ...prev, [afId]: "" }));
      try {
        await storefrontApi.disputeAfterSales(afId, reason);
        if (!actionGateRef.current.isCurrent(epoch)) return;
        onNotify("已提交平台客服仲裁", "success");
        if (tabMountedRef.current) {
          clearDisputeFormState(afId);
        }
        await onReload();
      } catch (cause) {
        if (!actionGateRef.current.isCurrent(epoch)) return;
        const message = translateStorefrontError(cause);
        if (tabMountedRef.current) {
          setDisputeFormErrors((prev) => ({ ...prev, [afId]: message }));
        }
      }
    });

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-3.5 shadow-card">
        <h2 className="m-0 text-base font-bold text-ink-storefront">
          售后与退款
        </h2>
        <div
          role="group"
          aria-label="售后状态筛选"
          className="flex flex-wrap items-center gap-1.5"
        >
          {filterOptions.map(([bucket, label, cnt]) => {
            const active = statusFilter === bucket;
            return (
              <button
                key={bucket}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(bucket)}
                className={`rounded-full px-3 py-1 text-caption font-semibold transition-colors ${
                  active
                    ? "bg-brand-storefront text-white shadow-xs"
                    : "border border-line bg-surface text-ink-secondary hover:border-brand-storefront hover:text-brand-storefront"
                }`}
              >
                {label} ({cnt})
              </button>
            );
          })}
        </div>
      </div>

      {afterSalesError && (
        <QueryErrorBanner
          error={afterSalesError}
          title="售后退款记录加载失败"
          onRetry={() => void onReload()}
        />
      )}

      {afterSalesError && afterSales.length === 0 ? null : afterSales.length ===
        0 ? (
        <div className={SF_STATE_BOX}>
          <h3 className="text-base font-bold text-ink-storefront">
            暂无售后与退款记录
          </h3>
          <p className="max-w-md text-dense text-ink-muted">
            签收发现货损、缺件或清仓子资产异常，可在对应采购订单卡片直接发起退货退款或局部折价赔付
          </p>
          <button
            type="button"
            className={SF_BTN_PRIMARY_SM}
            onClick={jumpToOrdersTab}
          >
            前往我的订单
          </button>
        </div>
      ) : filteredAfterSales.length === 0 ? (
        <div className={SF_STATE_BOX}>
          <h3 className="text-base font-bold text-ink-storefront">
            当前筛选状态下暂无售后记录
          </h3>
          <button
            type="button"
            className={SF_BTN_OUTLINE_SM}
            onClick={() => setStatusFilter("ALL")}
          >
            查看全部售后
          </button>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredAfterSales.map((af) => {
            const st = afterSalesStateInfo(af.state);
            const timeline = af.timeline ?? [];
            const returnDeadlineIso = deriveReturnShipmentDeadlineIso(
              af.state,
              af.timeline,
            );
            const returnDraft = getReturnDraft(af.id);
            const returnError = returnFormErrors[af.id] ?? "";
            const disputeDraft = disputeDrafts[af.id] ?? "";
            const disputeError = disputeFormErrors[af.id] ?? "";
            const counterTotalCents = af.counterLineAmountsCents
              ? Object.values(af.counterLineAmountsCents).reduce(
                  (sum, v) => sum + Number(v ?? 0),
                  0,
                )
              : 0;
            const isAmountBasedMode =
              af.resolutionMode === "NEGOTIATED_COMPENSATION" ||
              af.resolutionMode === "PARTIAL_ASSET_RETURN";

            const showActiveCounter =
              af.state === "COUNTER_OFFERED" && counterTotalCents > 0;
            const amountLabel =
              af.state === "REFUNDED"
                ? "已退金额："
                : af.state === "APPROVED" ||
                    af.state === "REFUNDING" ||
                    af.state === "RETURN_REQUIRED" ||
                    af.state === "RETURN_IN_TRANSIT"
                  ? "核定退款金额："
                  : "申请退款金额：";

            return (
              <article
                key={af.id}
                className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas-subtle px-4 py-2.5 text-dense">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="font-bold text-ink-storefront">
                      {af._shopName?.trim() || "交易店铺"}
                    </b>
                    <span className="font-mono text-caption text-ink-muted">
                      售后单 {shortDocNo(af.id)} ·{" "}
                      <button
                        type="button"
                        onClick={() => jumpToOrder(af.orderId)}
                        className="font-mono text-caption font-semibold text-brand-storefront underline-offset-2 hover:underline"
                      >
                        关联订单 {shortDocNo(af.orderId)} ›
                      </button>
                    </span>
                  </div>
                  <span className={storefrontToneBadgeClass(st.tone)}>
                    {st.label}
                  </span>
                </div>

                <div className="flex flex-wrap items-start justify-between gap-4 p-4">
                  <div className="min-w-0 flex-1 space-y-1.5 text-console text-ink-secondary">
                    <p>
                      <b className="text-ink-storefront">服务类型：</b>
                      {afterSalesTypeLabelOf(af.type)}
                      {isAmountBasedMode && (
                        <span className="ml-1.5 inline-flex items-center rounded-md border border-brand-storefront-border bg-brand-storefront-soft px-1.5 py-0.5 text-2xs font-semibold text-brand-storefront">
                          {afterSalesResolutionModeLabelOf(af.resolutionMode)}
                        </span>
                      )}{" "}
                      · <b className="text-ink-storefront">{amountLabel}</b>
                      <span className="font-bold text-brand-storefront tabular-nums">
                        ¥{allocationYuan(af)}
                      </span>
                    </p>
                    {showActiveCounter && (
                      <p className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-dense text-ink-storefront">
                        <b>商家协商还价金额：</b>
                        <span className="font-bold text-brand-storefront tabular-nums">
                          ¥{formatYuan(counterTotalCents)}
                        </span>
                      </p>
                    )}
                    {af.assetClaims && af.assetClaims.length > 0 && (
                      <p>
                        <b className="text-ink-storefront">受损子资产明细：</b>
                        {af.assetClaims
                          .map(
                            (claim) =>
                              `${claim.assetRef} × ${claim.damagedQty}（¥${formatYuan(claim.agreedAmountCents)}）`,
                          )
                          .join("、")}
                      </p>
                    )}
                    <p>
                      <b className="text-ink-storefront">申请原因：</b>
                      {af.reason}
                    </p>
                    {af.returnTracking && (
                      <p>
                        <b className="text-ink-storefront">退货物流：</b>
                        {af.returnCarrier} {af.returnTracking}
                      </p>
                    )}
                    {returnDeadlineIso && (
                      <p>
                        <b className="text-ink-storefront">最晚寄回截止：</b>
                        {formatDateTime(returnDeadlineIso)}
                      </p>
                    )}
                    {af.state === "REJECTED" && af.reviewDeadline && (
                      <p>
                        <b className="text-ink-storefront">
                          平台介入申诉截止：
                        </b>
                        {formatDateTime(af.reviewDeadline)}
                        （驳回后 7 天内可申请平台客服介入）
                      </p>
                    )}
                    {af.decisionReason && (
                      <p className="rounded-lg border border-brand-storefront-border bg-brand-storefront-soft px-3 py-1.5 text-dense">
                        <b className="text-ink-storefront">审核说明：</b>
                        {af.decisionReason}
                      </p>
                    )}
                    {af.evidenceIds && af.evidenceIds.length > 0 && (
                      <BuyerAfterSalesEvidenceStrip
                        evidenceIds={af.evidenceIds}
                        onPreview={(url, label) =>
                          setPreviewEvidence({ url, label })
                        }
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {af.state === "COUNTER_OFFERED" && (
                      <>
                        <button
                          type="button"
                          className={SF_BTN_PRIMARY_SM}
                          disabled={actionBusyId === af.id}
                          onClick={() =>
                            setPendingCounterConfirm({
                              afId: af.id,
                              accept: true,
                              requestedYuan: allocationYuan(af),
                              counterYuan: formatYuan(counterTotalCents),
                            })
                          }
                        >
                          {actionBusyId === af.id
                            ? "提交中…"
                            : `接受协商金额（¥${formatYuan(counterTotalCents)}）`}
                        </button>
                        <button
                          type="button"
                          className={SF_BTN_OUTLINE_SM}
                          disabled={actionBusyId === af.id}
                          onClick={() =>
                            setPendingCounterConfirm({
                              afId: af.id,
                              accept: false,
                              requestedYuan: allocationYuan(af),
                              counterYuan: formatYuan(counterTotalCents),
                            })
                          }
                        >
                          拒绝并可申诉
                        </button>
                      </>
                    )}
                    {(af.state === "APPLIED" ||
                      af.state === "COUNTER_OFFERED" ||
                      af.state === "REJECTED" ||
                      af.state === "DISPUTED" ||
                      af.state === "RETURN_REQUIRED" ||
                      af.state === "APPROVED") && (
                      <InlinePopconfirm
                        prompt="确认撤回售后？"
                        disabled={actionBusyId === af.id}
                        triggerClassName={SF_BTN_GHOST_SM}
                        onConfirm={() => void handleWithdrawAfterSales(af.id)}
                      >
                        撤回申请
                      </InlinePopconfirm>
                    )}
                    {af.state === "RETURN_REQUIRED" && (
                      <button
                        type="button"
                        className={SF_BTN_PRIMARY_SM}
                        onClick={() => {
                          setReturnTargetId(af.id);
                          setReturnFormErrors((prev) =>
                            prev[af.id] ? { ...prev, [af.id]: "" } : prev,
                          );
                        }}
                      >
                        填写退货运单号
                      </button>
                    )}
                    {af.state === "REJECTED" && (
                      <button
                        type="button"
                        className={SF_BTN_OUTLINE_SM}
                        onClick={() => {
                          setDisputeTargetId(af.id);
                          setDisputeFormErrors((prev) =>
                            prev[af.id] ? { ...prev, [af.id]: "" } : prev,
                          );
                        }}
                      >
                        申请平台客服介入
                      </button>
                    )}
                  </div>
                </div>

                {timeline.length > 0 && (
                  <div className="border-t border-line bg-canvas-subtle px-4 py-3">
                    <span className="mb-2 block text-caption font-bold text-ink-muted">
                      协商处理记录
                    </span>
                    <ul className="space-y-1.5 text-dense">
                      {timeline.map((item, idx) => {
                        const { actorLabel, actionLabel } =
                          afterSalesTimelineLabel(item.actorRole, item.action);
                        const formattedNote = formatAfterSalesTimelineNote(
                          item.note,
                          item.action,
                        );
                        return (
                          <li
                            key={`${item.occurredAt}-${idx}`}
                            className="flex flex-wrap items-center gap-2 text-ink-secondary"
                          >
                            <span className="rounded bg-surface px-1.5 py-0.5 text-2xs font-semibold text-ink-muted">
                              {actorLabel}
                            </span>
                            <b className="font-semibold text-ink-storefront">
                              {actionLabel}
                            </b>
                            {formattedNote && <span>{formattedNote}</span>}
                            <time className="ml-auto text-caption text-ink-muted tabular-nums">
                              {formatDateTime(item.occurredAt)}
                            </time>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {returnTargetId === af.id && af.state === "RETURN_REQUIRED" && (
                  <form
                    className="space-y-3 border-t border-line bg-canvas-subtle p-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleReturnAfterSales(af.id);
                    }}
                  >
                    {returnError && (
                      <div
                        className={`${SF_ALERT_ERROR} flex flex-wrap items-center justify-between gap-2`}
                        role="alert"
                      >
                        <span>{returnError}</span>
                        <button
                          type="button"
                          className={SF_BTN_GHOST_SM}
                          onClick={() => void onReload()}
                        >
                          刷新售后状态
                        </button>
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-dense font-medium text-ink-secondary">
                          快递公司 *
                        </span>
                        <input
                          type="text"
                          maxLength={80}
                          value={returnDraft.carrier}
                          onChange={(e) =>
                            updateReturnDraft(af.id, {
                              carrier: e.target.value,
                            })
                          }
                          className={SF_INPUT}
                          required
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-dense font-medium text-ink-secondary">
                          退货运单号 *
                        </span>
                        <input
                          type="text"
                          maxLength={100}
                          value={returnDraft.tracking}
                          onChange={(e) =>
                            updateReturnDraft(af.id, {
                              tracking: e.target.value,
                            })
                          }
                          className={SF_INPUT}
                          placeholder="请输入快递单号"
                          required
                        />
                      </label>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        className={SF_BTN_GHOST_SM}
                        onClick={() => {
                          clearReturnFormState(af.id);
                        }}
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className={SF_BTN_PRIMARY_SM}
                        disabled={actionBusyId === af.id}
                      >
                        {actionBusyId === af.id ? "提交中…" : "提交退货物流"}
                      </button>
                    </div>
                  </form>
                )}

                {disputeTargetId === af.id && af.state === "REJECTED" && (
                  <form
                    className="space-y-3 border-t border-line bg-canvas-subtle p-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleDisputeAfterSales(af.id);
                    }}
                  >
                    {disputeError && (
                      <div className={SF_ALERT_ERROR} role="alert">
                        {disputeError}
                      </div>
                    )}
                    <label className="block space-y-1">
                      <span className="text-dense font-medium text-ink-secondary">
                        补充申诉说明 *
                      </span>
                      <input
                        type="text"
                        maxLength={1000}
                        value={disputeDraft}
                        onChange={(e) =>
                          updateDisputeDraft(af.id, e.target.value)
                        }
                        className={SF_INPUT}
                        placeholder="说明需平台核实的情况"
                        required
                      />
                    </label>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        className={SF_BTN_GHOST_SM}
                        onClick={() => {
                          clearDisputeFormState(af.id);
                        }}
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className={SF_BTN_PRIMARY_SM}
                        disabled={actionBusyId === af.id}
                      >
                        {actionBusyId === af.id ? "提交中…" : "确认提交介入"}
                      </button>
                    </div>
                  </form>
                )}
              </article>
            );
          })}
          {hasMore && onLoadMore && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                className={SF_BTN_OUTLINE_SM}
                disabled={loadingMore}
                onClick={onLoadMore}
              >
                {loadingMore ? "正在加载更多…" : "加载更多售后单"}
              </button>
            </div>
          )}
        </div>
      )}

      <StorefrontDialog
        open={Boolean(pendingCounterConfirm)}
        onClose={() => setPendingCounterConfirm(null)}
        ariaLabel={
          pendingCounterConfirm?.accept
            ? "确认接受商家协商赔偿方案"
            : "确认拒绝商家协商赔偿方案"
        }
        title={
          pendingCounterConfirm?.accept
            ? "确认接受商家协商赔偿方案"
            : "确认拒绝商家协商赔偿方案"
        }
        maxWidthClass="max-w-md"
      >
        {pendingCounterConfirm && (
          <div className="space-y-4 p-5">
            {pendingCounterConfirm.accept ? (
              <div className="space-y-2 text-console text-ink-secondary">
                <p>
                  您即将接受商家提出的协商赔偿金额{" "}
                  <strong className="text-brand-storefront tabular-nums">
                    ¥{pendingCounterConfirm.counterYuan}
                  </strong>
                  （原申请金额 ¥{pendingCounterConfirm.requestedYuan}）。
                </p>
                <p className="rounded-lg border border-brand-storefront-border bg-brand-storefront-soft px-3 py-2 text-dense text-ink-storefront">
                  确认后将立即按 ¥{pendingCounterConfirm.counterYuan}{" "}
                  进入退款流程，原申请差额冻结额度将自动释放，该操作不可撤销。
                </p>
              </div>
            ) : (
              <div className="space-y-2 text-console text-ink-secondary">
                <p>
                  您即将拒绝商家提出的协商赔偿金额{" "}
                  <strong className="text-brand-storefront tabular-nums">
                    ¥{pendingCounterConfirm.counterYuan}
                  </strong>
                  。
                </p>
                <p className="rounded-lg border border-line bg-canvas-subtle px-3 py-2 text-dense text-ink-storefront">
                  确认拒绝后本单将转为「商家已驳回」状态，您可在 7
                  天内申请平台客服介入仲裁，该操作不可撤销。
                </p>
              </div>
            )}
            <div className="flex justify-end gap-2.5 border-t border-line pt-3.5">
              <button
                type="button"
                className={SF_BTN_GHOST_SM}
                onClick={() => setPendingCounterConfirm(null)}
              >
                取消
              </button>
              <button
                type="button"
                className={SF_BTN_PRIMARY_SM}
                onClick={() => {
                  const target = pendingCounterConfirm;
                  setPendingCounterConfirm(null);
                  void handleConfirmCounter(target.afId, target.accept);
                }}
              >
                {pendingCounterConfirm.accept ? "确认接受并退款" : "确认拒绝协商"}
              </button>
            </div>
          </div>
        )}
      </StorefrontDialog>

      <StorefrontDialog
        open={Boolean(previewEvidence)}
        onClose={() => setPreviewEvidence(null)}
        ariaLabel={previewEvidence?.label ?? "举证图片预览"}
        title={previewEvidence?.label ?? "举证图片预览"}
        maxWidthClass="max-w-2xl"
      >
        {previewEvidence && (
          <div className="flex items-center justify-center bg-canvas-subtle p-4">
            <img
              src={previewEvidence.url}
              alt={previewEvidence.label}
              className="max-h-[70vh] max-w-full rounded-lg object-contain"
            />
          </div>
        )}
      </StorefrontDialog>
    </section>
  );
}
