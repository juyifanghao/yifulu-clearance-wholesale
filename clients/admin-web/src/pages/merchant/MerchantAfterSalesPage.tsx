import { formatMoneyFromCents, parseYuanToCents } from "../../domain/money";
import { type AccessContext, ANONYMOUS_ACCESS, hasPermission } from "../../domain/accessControl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ImageLightbox } from "../../components/Overlays";
import {
  CopyId,
  EmptyState,
  Icon,
  QueryErrorBanner,
  shortCode,
} from "../../components/ui";
import { MERCHANT_ACTOR_ROLE_LABEL } from "../../constants/domainLabels";
import { api } from "../../services/api";
import type { AfterSalesItem, ToastMessage } from "../../types";
import {
  classifyQueryError,
  useRequestEpoch,
  type QueryErrorInfo,
} from "../../utils/useRequestEpoch";
import {
  fetchAuthorizedEvidenceUrl,
  formatMerchantError,
  inspectMerchantReturn,
  isAbortError,
  loadMerchantAfterSales,
  loadMerchantStorefront,
  requestMerchantRefund,
  reviewMerchantAfterSales,
  type MerchantAfterSalesDetail,
  type MerchantStorefrontView,
} from "./merchantApi";
import {
  SupplierDrawer,
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  copyTextToClipboard,
} from "./shared";

type AfterSalesTab =
  | "ALL"
  | "PENDING"
  | "RETURN"
  | "APPROVED"
  | "REFUND"
  | "DONE";

const STATE_META: Record<
  string,
  {
    label: string;
    tone: "orange" | "blue" | "green" | "red" | "gray";
    tab: Exclude<AfterSalesTab, "ALL">;
  }
> = {
  APPLIED: { label: "待商家初审", tone: "orange", tab: "PENDING" },
  RETURN_REQUIRED: { label: "待买家退货", tone: "blue", tab: "RETURN" },
  RETURN_IN_TRANSIT: { label: "退货待验货", tone: "orange", tab: "RETURN" },
  APPROVED: { label: "待发起退款", tone: "blue", tab: "APPROVED" },
  DISPUTED: { label: "平台仲裁中", tone: "red", tab: "PENDING" },
  REJECTED: { label: "商家已驳回", tone: "gray", tab: "DONE" },
  REFUNDING: { label: "退款处理中", tone: "blue", tab: "REFUND" },
  REFUNDED: { label: "已退款完结", tone: "green", tab: "DONE" },
  CLOSED: { label: "已关闭", tone: "gray", tab: "DONE" },
};

const TIMELINE_ACTION_LABEL: Record<string, string> = {
  OPENED: "提交售后申请",
  MERCHANT_APPROVED: "初审同意处理",
  MERCHANT_REJECTED: "驳回售后申请",
  PLATFORM_ARBITRATED_APPROVE: "平台裁决支持买家",
  PLATFORM_ARBITRATED_REJECT: "平台裁决维持驳回",
  BUYER_DISPUTED: "申请平台介入",
  BUYER_WITHDREW: "主动撤回申请",
  RETURN_SHIPPED: "寄出退货包裹",
  RETURN_INSPECTED: "确认退货验货通过",
  REFUND_REQUESTED: "生成正式退款单",
  REFUND_CONFIRMED: "确认退款到账",
};

const APPROVE_PRESETS_REFUND = [
  "核实属实，同意处理",
  "协商一致，同意按申请金额退款",
];
const APPROVE_PRESETS_RETURN = [
  "同意退货，请寄回并填写单号",
  "核实属实，请包装完好寄回仓库",
];
const REJECT_PRESETS = [
  "商品完好无质量问题",
  "清仓已明示瑕疵不支持退换",
  "签收超期不符售后条件",
];
const INSPECT_PRESETS = [
  "退货包裹已拆箱核验无误，同意退款",
  "退回商品数量与成色核对一致",
];

const formatTimelineNote = (note: string): string => {
  if (!note) return "";
  if (note.startsWith("refund_")) {
    return `关联退款单 #${shortCode(note, 8)}`;
  }
  return note;
};

const fallbackMockDetails = (
  items: AfterSalesItem[],
  merchantId: string,
): MerchantAfterSalesDetail[] => {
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
};

export function MerchantAfterSalesPage({
  merchantId,
  fallbackItems,
  access = ANONYMOUS_ACCESS,
  onRefreshAfterSales,
  onNotify,
}: {
  merchantId?: string;
  fallbackItems: AfterSalesItem[];
  access?: AccessContext;
  onRefreshAfterSales?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const effectiveMerchantId = merchantId || "m-001";
  const canReview =
    hasPermission(access, "merchant.aftersales.review");
  const canRefundRequest =
    hasPermission(access, "merchant.refund.request");

  const [cases, setCases] = useState<MerchantAfterSalesDetail[]>(() =>
    api.isLive() ? [] : fallbackMockDetails(fallbackItems, effectiveMerchantId),
  );
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [storefront, setStorefront] = useState<MerchantStorefrontView | null>(
    null,
  );
  const [loading, setLoading] = useState(() => api.isLive());
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<QueryErrorInfo | null>(null);
  const [tab, setTab] = useState<AfterSalesTab>("ALL");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { nextEpoch, isCurrent } = useRequestEpoch(effectiveMerchantId);

  useEffect(() => {
    setSelectedId(null);
    setNextCursor(null);
    setStorefront(null);
    setLoadError(null);
    if (api.isLive()) {
      setCases([]);
      setLoading(true);
    } else {
      setCases(fallbackMockDetails(fallbackItems, effectiveMerchantId));
      setLoading(false);
    }
  }, [effectiveMerchantId, fallbackItems]);

  const reload = useCallback(async () => {
    if (!api.isLive() || !effectiveMerchantId) {
      setLoading(false);
      return;
    }
    const { epoch, signal } = nextEpoch();
    setLoading(true);
    setLoadError(null);
    try {
      const page = await loadMerchantAfterSales(effectiveMerchantId, {
        signal,
      });
      if (!isCurrent(epoch)) return;
      setCases(page.items);
      setNextCursor(page.nextCursor);
      setLoadError(null);
    } catch (error) {
      if (isAbortError(error) || !isCurrent(epoch)) return;
      setCases([]);
      setNextCursor(null);
      setLoadError(
        classifyQueryError(error, "读取售后工单失败，请检查网络后重试"),
      );
    } finally {
      if (isCurrent(epoch)) {
        setLoading(false);
      }
    }
  }, [effectiveMerchantId, nextEpoch, isCurrent]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    loadMerchantStorefront(effectiveMerchantId, undefined, undefined, {
      signal: controller.signal,
    })
      .then((view) => {
        if (!cancelled) setStorefront(view);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [effectiveMerchantId]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore || !effectiveMerchantId) return;
    const activeMerchant = effectiveMerchantId;
    setLoadingMore(true);
    try {
      const more = await loadMerchantAfterSales(activeMerchant, {
        cursor: nextCursor,
      });
      if (activeMerchant !== effectiveMerchantId) return;
      setCases((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...more.items.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(more.nextCursor);
    } catch (error) {
      onNotify(formatMerchantError(error, "加载更多售后工单失败"), "warning");
    } finally {
      setLoadingMore(false);
    }
  };

  const counts = useMemo(() => {
    const result = {
      ALL: cases.length,
      PENDING: 0,
      RETURN: 0,
      APPROVED: 0,
      REFUND: 0,
      DONE: 0,
    };
    for (const c of cases) {
      const meta = STATE_META[c.state] ?? STATE_META.APPLIED;
      result[meta.tab] += 1;
    }
    return result;
  }, [cases]);

  const filtered = cases.filter((item) => {
    const meta = STATE_META[item.state] ?? STATE_META.APPLIED;
    if (tab !== "ALL" && meta.tab !== tab) return false;
    if (query) {
      const hay = `${item.id}${item.orderId}${item.buyerDisplay ?? ""}${item.orderLinesSummary}${item.reason}`;
      if (!hay.toLowerCase().includes(query.trim().toLowerCase())) return false;
    }
    return true;
  });

  const selectedCase = selectedId
    ? (cases.find((item) => item.id === selectedId) ?? null)
    : null;

  return (
    <div className="supplier-list-page merchant-aftersales-page">
      <SupplierPageHeading
        title="售后服务处理"
        action={
          <button
            type="button"
            className="supplier-outline-button"
            disabled={loading}
            onClick={() => void reload()}
          >
            <Icon name="refresh" size={15} />
            刷新
          </button>
        }
      />

      <SupplierKpiStrip
        className="offers-kpis"
        items={[
          {
            label: "全部售后单",
            value: loadError ? "—" : counts.ALL,
            active: tab === "ALL",
            onClick: () => setTab("ALL"),
          },
          {
            label: "待初审 / 仲裁",
            value: loadError ? "—" : counts.PENDING,
            dot: !loadError && counts.PENDING > 0 ? "orange" : "gray",
            active: tab === "PENDING",
            onClick: () => setTab("PENDING"),
          },
          {
            label: "退货待验货",
            value: loadError ? "—" : counts.RETURN,
            dot: "blue",
            active: tab === "RETURN",
            onClick: () => setTab("RETURN"),
          },
          {
            label: "待发起退款",
            value: loadError ? "—" : counts.APPROVED,
            dot: !loadError && counts.APPROVED > 0 ? "red" : "gray",
            active: tab === "APPROVED",
            onClick: () => setTab("APPROVED"),
          },
          {
            label: "退款中 / 已完结",
            value: loadError ? "—" : counts.REFUND + counts.DONE,
            dot: "green",
            active: tab === "REFUND" || tab === "DONE",
            onClick: () => setTab(counts.REFUND > 0 ? "REFUND" : "DONE"),
          },
        ]}
      />

      <div className="shipping-workspace">
        <section className="supplier-table-card shipping-table-card">
          <SupplierTabs
            value={tab}
            onChange={setTab}
            items={[
              { value: "ALL", label: "全部", count: counts.ALL },
              { value: "PENDING", label: "待初审", count: counts.PENDING },
              { value: "RETURN", label: "退货验货", count: counts.RETURN },
              { value: "APPROVED", label: "待发起退款", count: counts.APPROVED },
              { value: "REFUND", label: "退款中", count: counts.REFUND },
              { value: "DONE", label: "已完结", count: counts.DONE },
            ]}
          />
          <div className="shipping-filter-row">
            <label className="supplier-search">
              <Icon name="search" size={17} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索售后单号 / 订单号 / 买家 / 商品 / 原因"
                aria-label="搜索售后单"
              />
            </label>
            {query && (
              <button
                type="button"
                className="supplier-outline-button"
                onClick={() => setQuery("")}
              >
                清空
              </button>
            )}
          </div>
          {loadError && (
            <div className="supplier-card-error-pad">
              <QueryErrorBanner
                error={loadError}
                onRetry={() => void reload()}
              />
            </div>
          )}
          {loading ? (
            <SupplierTableSkeleton rows={5} />
          ) : loadError ? null : (
            <>
              <div className="supplier-table aftersales-merchant-table">
                <div className="supplier-table-head">
                  <span>售后单 / 关联订单</span>
                  <span>售后类型</span>
                  <span>涉及商品与原因</span>
                  <span>申请退款金额</span>
                  <span>状态</span>
                  <span>申请时间</span>
                  <span>操作</span>
                </div>
                {filtered.map((item) => {
                  const meta = STATE_META[item.state] ?? STATE_META.APPLIED;
                  return (
                    <div
                      className={`supplier-table-row ${
                        selectedCase?.id === item.id ? "is-selected" : ""
                      }`}
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <span>
                        <CopyId id={item.id} />
                        <small>
                          订单 <CopyId id={item.orderId} />
                        </small>
                      </span>
                      <span>
                        <i
                          className={`supplier-source-tag ${
                            item.type === "RETURN_REFUND" ? "is-blue" : ""
                          }`}
                        >
                          {item.type === "RETURN_REFUND" ? "退货退款" : "仅退款"}
                        </i>
                      </span>
                      <span>
                        <b>{item.orderLinesSummary}</b>
                        <small>{item.reason}</small>
                      </span>
                      <span className="shipping-amount">
                        {formatMoneyFromCents(item.totalRefundCents)}
                      </span>
                      <span>
                        <i className={`supplier-status-pill tone-${meta.tone}`}>
                          {meta.label}
                        </i>
                      </span>
                      <span>
                        {item.createdAt.replace("T", " ").slice(0, 16) || "—"}
                      </span>
                      <span className="shipping-row-actions">
                        <button
                          type="button"
                          className={
                            ["APPLIED", "RETURN_IN_TRANSIT", "APPROVED"].includes(
                              item.state,
                            )
                              ? "is-primary"
                              : ""
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(item.id);
                          }}
                        >
                          {item.state === "APPLIED"
                            ? "处理售后"
                            : item.state === "RETURN_IN_TRANSIT"
                              ? "退货验货"
                              : item.state === "APPROVED"
                                ? "发起退款"
                                : "查看详情"}
                        </button>
                      </span>
                    </div>
                  );
                })}
                {filtered.length === 0 && (
                  <EmptyState
                    title="当前没有匹配的售后工单"
                    desc="买家提交退款或退货申请后会实时展示在此列表中"
                  />
                )}
              </div>
              {(cases.length > 0 || nextCursor) && (
                <div className="supplier-table-footer">
                  <div>
                    <span>已加载 {cases.length} 条售后工单</span>
                  </div>
                  <div className="supplier-pagination">
                    <span>当前筛选 {filtered.length} 条</span>
                    {nextCursor && (
                      <button
                        type="button"
                        className="supplier-outline-button"
                        disabled={loadingMore}
                        onClick={() => void handleLoadMore()}
                      >
                        {loadingMore ? "加载中…" : "加载更多"}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {selectedCase && (
          <AfterSalesCaseDrawer
            key={`${selectedCase.id}-${selectedCase.state}-${selectedCase.version}`}
            detail={selectedCase}
            storefront={storefront}
            canReview={canReview}
            canRefundRequest={canRefundRequest}
            onMockMutate={(nextState, reasonText) => {
              if (api.isLive()) return;
              setCases((prev) =>
                prev.map((item) =>
                  item.id === selectedCase.id
                    ? {
                        ...item,
                        state: nextState,
                        decisionReason: reasonText || item.decisionReason,
                        version: item.version + 1,
                      }
                    : item,
                ),
              );
            }}
            onChanged={async () => {
              await reload();
              await onRefreshAfterSales?.();
            }}
            onNotify={onNotify}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>
    </div>
  );
}

function AfterSalesCaseDrawer({
  detail,
  storefront,
  canReview,
  canRefundRequest,
  onMockMutate,
  onChanged,
  onNotify,
  onClose,
}: {
  detail: MerchantAfterSalesDetail;
  storefront: MerchantStorefrontView | null;
  canReview: boolean;
  canRefundRequest: boolean;
  onMockMutate: (nextState: string, reasonText?: string) => void;
  onChanged: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}) {
  // Start EMPTY to eliminate accidental pre-filled approve text on reject!
  const [reviewNote, setReviewNote] = useState("");
  const [inspectNote, setInspectNote] = useState(
    "退货包裹已拆箱核验无误，同意退款",
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [evidenceUrls, setEvidenceUrls] = useState<Record<string, string>>({});
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [copiedReturnAddr, setCopiedReturnAddr] = useState(false);

  // Auto-load buyer evidence thumbnails on drawer open
  useEffect(() => {
    if (!api.isLive() || detail.evidenceIds.length === 0) return;
    let cancelled = false;
    void Promise.all(
      detail.evidenceIds.map(async (evId) => {
        const url = await fetchAuthorizedEvidenceUrl(evId);
        return [evId, url] as const;
      }),
    ).then((entries) => {
      if (cancelled) return;
      const loaded: Record<string, string> = {};
      for (const [id, url] of entries) {
        if (url) loaded[id] = url;
      }
      if (Object.keys(loaded).length > 0) {
        setEvidenceUrls((prev) => ({ ...prev, ...loaded }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [detail.evidenceIds]);

  const approvePresets =
    detail.type === "RETURN_REFUND"
      ? APPROVE_PRESETS_RETURN
      : APPROVE_PRESETS_REFUND;

  const returnAddressSummary = useMemo(() => {
    if (!storefront) return "";
    const parts = [
      storefront.shopName,
      storefront.servicePhone,
      storefront.pickupAddress,
    ].filter(Boolean);
    return parts.join(" · ");
  }, [storefront]);

  const handleCopyReturnAddress = async () => {
    if (!returnAddressSummary) return;
    const ok = await copyTextToClipboard(returnAddressSummary);
    if (ok) {
      setCopiedReturnAddr(true);
      window.setTimeout(() => setCopiedReturnAddr(false), 1500);
      onNotify("本店退货收件地址已复制", "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  const handleReview = async (approve: boolean, alsoRequestRefund = false) => {
    if (!canReview) {
      setError("当前岗位无售后审核权限");
      return;
    }
    if (!approve && !reviewNote.trim()) {
      setError("驳回售后申请必须选择或填写明确的驳回原因");
      return;
    }
    const effectiveReason =
      reviewNote.trim() ||
      (detail.type === "RETURN_REFUND"
        ? "同意退货，请包装完好寄回并填写单号"
        : "核实属实，同意处理");

    setError("");
    setBusyAction(
      alsoRequestRefund ? "approve-refund" : approve ? "approve" : "reject",
    );
    try {
      if (api.isLive()) {
        await reviewMerchantAfterSales({
          afterSalesId: detail.id,
          approve,
          reason: effectiveReason,
        });
        if (approve && alsoRequestRefund && canRefundRequest) {
          await requestMerchantRefund(detail.id);
        }
      } else {
        onMockMutate(
          !approve
            ? "REJECTED"
            : detail.type === "RETURN_REFUND"
              ? "RETURN_REQUIRED"
              : alsoRequestRefund
                ? "REFUNDING"
                : "APPROVED",
          effectiveReason,
        );
      }
      await onChanged();
      onNotify(
        !approve
          ? "已驳回该售后申请"
          : detail.type === "RETURN_REFUND"
            ? "已同意退货申请，等待买家寄回商品"
            : alsoRequestRefund
              ? "已同意售后并生成正式退款单，移交财务打款"
              : "售后初审已通过，可继续发起退款申请",
        "success",
      );
    } catch (cause) {
      setError(formatMerchantError(cause, "售后审核提交失败"));
    } finally {
      setBusyAction(null);
    }
  };

  const handleInspect = async (decision: "accept" | "reject" | "acceptAndRefund") => {
    const alsoRequestRefund = decision === "acceptAndRefund";
    if (!canReview) {
      setError("当前岗位无退货验货权限");
      return;
    }
    if (!inspectNote.trim()) {
      setError("请填写退货实物验收记录");
      return;
    }
    setError("");
    setBusyAction(alsoRequestRefund ? "inspect-refund" : "inspect");
    try {
      if (api.isLive()) {
        await inspectMerchantReturn({
          afterSalesId: detail.id,
          approved: decision !== "reject",
          note: inspectNote.trim(),
        });
        if (alsoRequestRefund && canRefundRequest) {
          await requestMerchantRefund(detail.id);
        }
      } else {
        onMockMutate(decision === "reject" ? "REJECTED" : alsoRequestRefund ? "REFUNDING" : "APPROVED", inspectNote);
      }
      await onChanged();
      onNotify(
        decision === "reject" ? "已记录验货拒收，买家可提交申诉" : alsoRequestRefund
          ? "验货通过并已生成正式退款单"
          : "退货验货已完成，现在可发起退款申请",
        "success",
      );
    } catch (cause) {
      setError(formatMerchantError(cause, "退货验货提交失败"));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefundRequest = async () => {
    if (!canRefundRequest) {
      setError("当前岗位无发起退款申请权限");
      return;
    }
    setError("");
    setBusyAction("refund");
    try {
      if (api.isLive()) {
        await requestMerchantRefund(detail.id);
      } else {
        onMockMutate("REFUNDING");
      }
      await onChanged();
      onNotify("退款申请已提交，等待平台财务执行退回", "success");
    } catch (cause) {
      setError(formatMerchantError(cause, "发起退款申请失败"));
    } finally {
      setBusyAction(null);
    }
  };

  const meta = STATE_META[detail.state] ?? STATE_META.APPLIED;
  const dirty = Boolean(detail.state === "APPLIED" && reviewNote.trim());

  return (
    <SupplierDrawer
      title="售后工单详情"
      subtitle={`#${shortCode(detail.id)} · ${meta.label}`}
      dirty={dirty}
      busy={busyAction !== null}
      onClose={onClose}
      className="order-drawer aftersales-drawer"
    >
      <div className="order-drawer-scroll">
        <dl className="order-info-list">
          <div>
            <dt>关联订单</dt>
            <dd>
              <CopyId id={detail.orderId} />
            </dd>
          </div>
          <div>
            <dt>申请买家</dt>
            <dd>{detail.buyerDisplay || <CopyId id={detail.ownerId} />}</dd>
          </div>
          <div>
            <dt>售后类型</dt>
            <dd>{detail.type === "RETURN_REFUND" ? "退货退款" : "仅退款"}</dd>
          </div>
          <div>
            <dt>涉及商品</dt>
            <dd>{detail.orderLinesSummary}</dd>
          </div>
          <div>
            <dt>申请退款金额</dt>
            <dd className="is-price">
              {formatMoneyFromCents(detail.totalRefundCents)}
              {detail.freightCents > 0
                ? `（含运费 ${formatMoneyFromCents(detail.freightCents)}）`
                : ""}
            </dd>
          </div>
          <div>
            <dt>当前状态</dt>
            <dd>
              <i className={`supplier-status-pill tone-${meta.tone}`}>
                {meta.label}
              </i>
            </dd>
          </div>
        </dl>

        <div className="order-section-title">买家申请原因与举证图片</div>
        <div className="merchant-reason-box">
          <p>{detail.reason}</p>
          {detail.evidenceIds.length > 0 && (
            <div className="aftersales-evidence-grid">
              {detail.evidenceIds.map((evId, idx) => (
                <button
                  type="button"
                  key={evId}
                  className="aftersales-evidence-thumb"
                  onClick={() => {
                    if (evidenceUrls[evId]) {
                      setZoomUrl(evidenceUrls[evId]);
                    }
                  }}
                  title="点击放大查看买家举证"
                >
                  {evidenceUrls[evId] ? (
                    <img
                      src={evidenceUrls[evId]}
                      alt={`买家举证 ${idx + 1}`}
                    />
                  ) : (
                    <span>举证图 {idx + 1}</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {detail.type === "RETURN_REFUND" && returnAddressSummary && (
          <div className="return-address-helper">
            <div>
              <span>本店默认退货收件地址</span>
              <b>{returnAddressSummary}</b>
            </div>
            <button
              type="button"
              className="copy-action-btn"
              onClick={() => void handleCopyReturnAddress()}
            >
              {copiedReturnAddr ? "已复制地址" : "复制退货地址"}
            </button>
          </div>
        )}

        {(detail.returnCarrier || detail.returnTracking) && (
          <>
            <div className="order-section-title">买家退货物流单号</div>
            <div className="merchant-reason-box">
              <b>
                {detail.returnCarrier} · {detail.returnTracking}
              </b>
            </div>
          </>
        )}

        {detail.state === "APPLIED" && (
          <div className="quote-editor-section">
            <div className="order-section-title">商家初审处理</div>

            <div className="preset-chip-section">
              <small>同意常用语：</small>
              <div className="quick-pill-bar">
                {approvePresets.map((preset) => (
                  <button
                    type="button"
                    key={preset}
                    className={`quick-pill ${
                      reviewNote === preset ? "is-active" : ""
                    }`}
                    onClick={() => {
                      setError("");
                      setReviewNote(preset);
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="preset-chip-section mt-8">
              <small>驳回常用原因：</small>
              <div className="quick-pill-bar">
                {REJECT_PRESETS.map((preset) => (
                  <button
                    type="button"
                    key={preset}
                    className={`quick-pill is-reject-pill ${
                      reviewNote === preset ? "is-active" : ""
                    }`}
                    onClick={() => {
                      setError("");
                      setReviewNote(preset);
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <label className="supplier-form-field mt-10">
              <span>处理说明 / 驳回原因（驳回必填，买家可见）</span>
              <textarea
                className="merchant-textarea"
                rows={3}
                value={reviewNote}
                onChange={(e) => {
                  setError("");
                  setReviewNote(e.target.value);
                }}
                placeholder="点选上方快捷原因，或手动填写处理说明（驳回时必须填写原因）"
                aria-label="售后审核意见"
              />
            </label>

            <div className="merchant-action-pair">
              <button
                type="button"
                className="supplier-outline-button is-danger-outline"
                disabled={!canReview || busyAction !== null}
                onClick={() => void handleReview(false, false)}
              >
                {busyAction === "reject" ? "提交中…" : "驳回售后申请"}
              </button>

              {detail.type === "REFUND_ONLY" && canRefundRequest ? (
                <button
                  type="button"
                  className="supplier-primary-button"
                  disabled={!canReview || busyAction !== null}
                  onClick={() => void handleReview(true, true)}
                >
                  {busyAction === "approve-refund"
                    ? "处理中…"
                    : "同意并立即退款"}
                </button>
              ) : (
                <button
                  type="button"
                  className="supplier-primary-button"
                  disabled={!canReview || busyAction !== null}
                  onClick={() => void handleReview(true, false)}
                >
                  {busyAction === "approve"
                    ? "提交中…"
                    : detail.type === "RETURN_REFUND"
                      ? "同意退货申请"
                      : "同意退款"}
                </button>
              )}
            </div>
          </div>
        )}

        {detail.state === "RETURN_REQUIRED" && (
          <div className="supplier-readonly-note">
            <Icon name="truck" size={16} />
            <span>待买家寄回退货</span>
          </div>
        )}

        {detail.state === "RETURN_IN_TRANSIT" && (
          <div className="quote-editor-section">
            <div className="order-section-title">退货拆箱验货</div>
            <div className="quick-pill-bar mb-10">
              {INSPECT_PRESETS.map((preset) => (
                <button
                  type="button"
                  key={preset}
                  className={`quick-pill ${
                    inspectNote === preset ? "is-active" : ""
                  }`}
                  onClick={() => setInspectNote(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
            <label className="supplier-form-field">
              <span>
                实物验收记录 <em>*</em>
              </span>
              <textarea
                className="merchant-textarea"
                rows={2}
                value={inspectNote}
                onChange={(e) => setInspectNote(e.target.value)}
                placeholder="记录退回商品数量、外观与包装完好情况"
                aria-label="退货验货记录"
              />
            </label>
            <div className="merchant-action-pair">
              <button
                type="button"
                className="supplier-outline-button"
                disabled={!canReview || busyAction !== null}
                onClick={() => void handleInspect("accept")}
              >
                {busyAction === "inspect" ? "提交中…" : "仅确认验货通过"}
              </button>
              <button type="button" className="supplier-outline-button"
                disabled={!canReview || busyAction !== null} onClick={() => void handleInspect("reject")}>
                拒收并记录原因
              </button>
              {canRefundRequest && (
                <button
                  type="button"
                  className="supplier-primary-button"
                  disabled={!canReview || busyAction !== null}
                  onClick={() => void handleInspect("acceptAndRefund")}
                >
                  {busyAction === "inspect-refund"
                    ? "处理中…"
                    : "验货通过并立即退款"}
                </button>
              )}
            </div>
          </div>
        )}

        {detail.state === "APPROVED" && (
          <div className="quote-editor-section">
            <div className="order-section-title">发起退款单</div>
            <div className="supplier-readonly-note mb-12">
              <Icon name="coins" size={16} />
              <span>
                应退金额 <b>{formatMoneyFromCents(detail.totalRefundCents)}</b>
                ，确认后提交财务打款。
              </span>
            </div>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canRefundRequest || busyAction !== null}
              title={
                canRefundRequest ? undefined : "当前岗位无发起退款申请权限"
              }
              onClick={() => void handleRefundRequest()}
            >
              {busyAction === "refund" ? "提交中…" : "立即发起退款"}
            </button>
          </div>
        )}

        {detail.state === "DISPUTED" && (
          <div className="supplier-readonly-note">
            <Icon name="shield" size={16} />
            <span>买家已申请平台介入，平台客服处理中。</span>
          </div>
        )}

        {(detail.state === "REFUNDING" || detail.state === "REFUNDED") && (
          <div className="supplier-readonly-note">
            <Icon name="check" size={16} />
            <span>
              {detail.refundId ? `退款单 #${shortCode(detail.refundId)} · ` : ""}
              {detail.state === "REFUNDED"
                ? "款项已原路退回，售后已完结。"
                : "已提交财务执行退款。"}
            </span>
          </div>
        )}

        {detail.timeline.length > 0 && (
          <>
            <div className="order-section-title">处理进度时间线</div>
            <div className="merchant-timeline">
              {detail.timeline.map((entry, idx) => (
                <div className="merchant-timeline-item" key={idx}>
                  <div>
                    <b>
                      [
                      {MERCHANT_ACTOR_ROLE_LABEL[entry.actorRole] ??
                        entry.actorRole}
                      ]{" "}
                      {TIMELINE_ACTION_LABEL[entry.action] ??
                        STATE_META[entry.targetState]?.label ??
                        "状态更新"}
                    </b>
                    <small>
                      {(entry.occurredAt ?? "").replace("T", " ").slice(0, 19)}
                    </small>
                  </div>
                  {entry.note && <p>{formatTimelineNote(entry.note)}</p>}
                </div>
              ))}
            </div>
          </>
        )}

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>

      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          disabled={busyAction !== null}
          onClick={onClose}
        >
          关闭
        </button>
      </div>

      <ImageLightbox
        src={zoomUrl}
        alt="买家售后举证大图"
        onClose={() => setZoomUrl(null)}
      />
    </SupplierDrawer>
  );
}
