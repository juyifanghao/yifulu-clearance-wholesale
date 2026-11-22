import { useCallback, useEffect, useMemo, useState } from "react";
import { CopyId, EmptyState, Icon, shortCode } from "../../components/ui";
import { api } from "../../services/api";
import type { AfterSalesItem, ToastMessage } from "../../types";
import {
  fetchAuthorizedEvidenceUrl,
  formatMerchantError,
  inspectMerchantReturn,
  loadMerchantAfterSalesDetails,
  requestMerchantRefund,
  reviewMerchantAfterSales,
  type MerchantAfterSalesDetail,
} from "./merchantApi";
import {
  SupplierDrawer,
  SupplierKpiStrip,
  SupplierPageHeading,
  SupplierTableSkeleton,
  SupplierTabs,
  price,
} from "./shared";

type AfterSalesTab = "ALL" | "PENDING" | "RETURN" | "APPROVED" | "REFUND" | "DONE";

const STATE_META: Record<
  string,
  {
    label: string;
    tone: "orange" | "blue" | "green" | "red" | "gray";
    tab: Exclude<AfterSalesTab, "ALL">;
  }
> = {
  APPLIED: { label: "待商家审核", tone: "orange", tab: "PENDING" },
  RETURN_REQUIRED: { label: "待买家退货", tone: "blue", tab: "RETURN" },
  RETURN_IN_TRANSIT: { label: "退货待验货", tone: "orange", tab: "RETURN" },
  APPROVED: { label: "待发起退款", tone: "blue", tab: "APPROVED" },
  DISPUTED: { label: "平台仲裁中", tone: "red", tab: "PENDING" },
  REJECTED: { label: "商家已驳回", tone: "gray", tab: "DONE" },
  REFUNDING: { label: "退款处理中", tone: "blue", tab: "REFUND" },
  REFUNDED: { label: "已退款完结", tone: "green", tab: "DONE" },
  CLOSED: { label: "已撤回关闭", tone: "gray", tab: "DONE" },
};

const TIMELINE_ACTOR_LABEL: Record<string, string> = {
  BUYER: "采购买家",
  MERCHANT: "本店客服",
  PLATFORM: "平台仲裁",
  FINANCE: "平台财务",
  SYSTEM: "系统",
};

const fallbackMockDetails = (
  items: AfterSalesItem[],
  merchantId: string,
): MerchantAfterSalesDetail[] =>
  items.map((item) => ({
    id: item.id,
    version: 0,
    ownerId: item.buyer,
    merchantId,
    orderId: item.order,
    type: "REFUND_ONLY",
    quantities: { line_1: 1 },
    lineCents: { line_1: 15000 },
    freightCents: 0,
    totalRefundCents: 15000,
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
    orderTotalCents: 15000,
  }));

export function MerchantAfterSalesPage({
  merchantId,
  fallbackItems,
  permissions,
  onRefreshAfterSales,
  onNotify,
}: {
  merchantId?: string;
  fallbackItems: AfterSalesItem[];
  permissions?: string[];
  onRefreshAfterSales?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const effectiveMerchantId = merchantId || "m-001";
  const canReview =
    !permissions || permissions.includes("merchant.aftersales.review");
  const canRefundRequest =
    !permissions || permissions.includes("merchant.refund.request");

  const [cases, setCases] = useState<MerchantAfterSalesDetail[]>(() =>
    api.isLive() ? [] : fallbackMockDetails(fallbackItems, effectiveMerchantId),
  );
  const [loading, setLoading] = useState(() => api.isLive());
  const [tab, setTab] = useState<AfterSalesTab>("ALL");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!api.isLive()) return;
    try {
      const list = await loadMerchantAfterSalesDetails(effectiveMerchantId);
      setCases(list);
      setSelectedId((prev) =>
        prev && list.some((item) => item.id === prev)
          ? prev
          : (list[0]?.id ?? null),
      );
    } catch (error) {
      onNotify(formatMerchantError(error, "读取售后工单失败"), "warning");
    } finally {
      setLoading(false);
    }
  }, [effectiveMerchantId, onNotify]);

  useEffect(() => {
    if (!api.isLive()) {
      setCases(fallbackMockDetails(fallbackItems, effectiveMerchantId));
    }
  }, [fallbackItems, effectiveMerchantId]);

  useEffect(() => {
    void reload();
  }, [reload]);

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
      const hay = `${item.id}${item.orderId}${item.ownerId}${item.orderLinesSummary}${item.reason}`;
      if (!hay.toLowerCase().includes(query.trim().toLowerCase())) return false;
    }
    return true;
  });

  const selectedCase =
    cases.find((item) => item.id === selectedId) ?? filtered[0] ?? null;

  return (
    <div className="supplier-list-page merchant-aftersales-page">
      <SupplierPageHeading
        title="售后服务处理"
        action={
          <button
            className="supplier-outline-button"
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
            value: counts.ALL,
            onClick: () => setTab("ALL"),
          },
          {
            label: "待审核 / 仲裁",
            value: counts.PENDING,
            dot: "orange",
            onClick: () => setTab("PENDING"),
          },
          {
            label: "退货待验货",
            value: counts.RETURN,
            dot: "blue",
            onClick: () => setTab("RETURN"),
          },
          {
            label: "待发起退款",
            value: counts.APPROVED,
            dot: "red",
            onClick: () => setTab("APPROVED"),
          },
          {
            label: "退款中 / 已完结",
            value: counts.REFUND + counts.DONE,
            dot: "green",
            onClick: () =>
              setTab(counts.REFUND > 0 ? "REFUND" : "DONE"),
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
              { value: "PENDING", label: "待审核", count: counts.PENDING },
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
                placeholder="搜索售后单号 / 订单号 / 商品 / 原因"
                aria-label="搜索售后单"
              />
            </label>
          </div>
          {loading ? (
            <SupplierTableSkeleton rows={5} />
          ) : (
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
                      {price(item.totalRefundCents / 100)}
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
                          ? "审核售后"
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
                  desc="买方提交售后申请后会实时展示在此列表中"
                />
              )}
            </div>
          )}
        </section>

        {selectedCase ? (
          <AfterSalesCaseDrawer
            key={`${selectedCase.id}-${selectedCase.state}-${selectedCase.version}`}
            detail={selectedCase}
            canReview={canReview}
            canRefundRequest={canRefundRequest}
            onChanged={async () => {
              await reload();
              await onRefreshAfterSales?.();
            }}
            onNotify={onNotify}
            onClose={() => setSelectedId(null)}
          />
        ) : (
          <aside className="supplier-drawer shipping-empty-drawer">
            <EmptyState
              title="选择一条售后单"
              desc="在左侧选择售后工单后查看详情并执行审核、验货或退款申请"
            />
          </aside>
        )}
      </div>
    </div>
  );
}

function AfterSalesCaseDrawer({
  detail,
  canReview,
  canRefundRequest,
  onChanged,
  onNotify,
  onClose,
}: {
  detail: MerchantAfterSalesDetail;
  canReview: boolean;
  canRefundRequest: boolean;
  onChanged: () => Promise<void>;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}) {
  const [reviewNote, setReviewNote] = useState("核实买方反馈属实，同意按申请金额处理");
  const [inspectNote, setInspectNote] = useState("退货包裹已拆箱核验无误，同意退款");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [evidenceUrls, setEvidenceUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    return () => {
      Object.values(evidenceUrls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [evidenceUrls]);

  const previewEvidence = async (evidenceId: string) => {
    if (evidenceUrls[evidenceId]) return;
    const url = await fetchAuthorizedEvidenceUrl(evidenceId);
    if (url) {
      setEvidenceUrls((prev) => ({ ...prev, [evidenceId]: url }));
    } else {
      onNotify("暂无法加载该凭证图片预览", "warning");
    }
  };

  const handleReview = async (approve: boolean) => {
    if (!canReview) {
      setError("当前岗位无售后审核权限");
      return;
    }
    if (!reviewNote.trim()) {
      setError(approve ? "请填写审核处理意见" : "驳回售后必须填写明确驳回原因");
      return;
    }
    setError("");
    setBusyAction(approve ? "approve" : "reject");
    try {
      if (api.isLive()) {
        await reviewMerchantAfterSales({
          afterSalesId: detail.id,
          approve,
          reason: reviewNote.trim(),
        });
      }
      await onChanged();
      onNotify(
        approve
          ? detail.type === "RETURN_REFUND"
            ? "已同意退货申请，等待买家寄回商品"
            : "售后审核已通过，请继续点击发起退款申请"
          : "已驳回该售后申请",
        "success",
      );
    } catch (cause) {
      setError(formatMerchantError(cause, "售后审核提交失败"));
    } finally {
      setBusyAction(null);
    }
  };

  const handleInspect = async () => {
    if (!canReview) {
      setError("当前岗位无退货验货权限");
      return;
    }
    if (!inspectNote.trim()) {
      setError("请填写退货实物验收记录说明");
      return;
    }
    setError("");
    setBusyAction("inspect");
    try {
      if (api.isLive()) {
        await inspectMerchantReturn({
          afterSalesId: detail.id,
          note: inspectNote.trim(),
        });
      }
      await onChanged();
      onNotify("退货验货已完成，现在可发起退款申请", "success");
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
      }
      await onChanged();
      onNotify("退款申请已提交，等待平台财务核验执行退款", "success");
    } catch (cause) {
      setError(formatMerchantError(cause, "发起退款申请失败"));
    } finally {
      setBusyAction(null);
    }
  };

  const meta = STATE_META[detail.state] ?? STATE_META.APPLIED;

  return (
    <SupplierDrawer
      title="售后工单详情"
      subtitle={`${shortCode(detail.id)} · ${meta.label}`}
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
            <dt>收货买家</dt>
            <dd>{detail.buyerDisplay || <CopyId id={detail.ownerId} />}</dd>
          </div>
          <div>
            <dt>售后类型</dt>
            <dd>
              {detail.type === "RETURN_REFUND"
                ? "退货退款"
                : "仅退款"}
            </dd>
          </div>
          <div>
            <dt>涉及商品</dt>
            <dd>{detail.orderLinesSummary}</dd>
          </div>
          <div>
            <dt>冻结退款总额</dt>
            <dd className="is-price">
              {price(detail.totalRefundCents / 100)}
              {detail.freightCents > 0
                ? `（含运费 ${price(detail.freightCents / 100)}）`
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

        <div className="order-section-title">买方申请原因与举证</div>
        <div className="merchant-reason-box">
          <p>{detail.reason}</p>
          {detail.evidenceIds.length > 0 && (
            <div className="merchant-chip-row">
              {detail.evidenceIds.map((evId, idx) => (
                <span key={evId} className="merchant-evidence-item">
                  {evidenceUrls[evId] ? (
                    <img
                      src={evidenceUrls[evId]}
                      alt={`售后举证 ${idx + 1}`}
                      className="merchant-evidence-preview"
                    />
                  ) : (
                    <button
                      type="button"
                      className="supplier-outline-button"
                      onClick={() => void previewEvidence(evId)}
                    >
                      查看举证图 {idx + 1}
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>

        {(detail.returnCarrier || detail.returnTracking) && (
          <>
            <div className="order-section-title">买方退货物流信息</div>
            <div className="merchant-reason-box">
              <b>
                {detail.returnCarrier} · {detail.returnTracking}
              </b>
            </div>
          </>
        )}

        {detail.state === "APPLIED" && (
          <div className="quote-editor-section">
            <div className="order-section-title">商家初审裁决</div>
            <label className="supplier-form-field">
              <span>
                审核意见 / 驳回原因 <em>*</em>
              </span>
              <textarea
                className="merchant-textarea"
                rows={3}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="请填写明确的处理说明，驳回时买方可见并可在窗口期内发起平台仲裁"
                aria-label="售后审核意见"
              />
            </label>
            <div className="merchant-action-pair">
              <button
                type="button"
                className="supplier-outline-button"
                disabled={!canReview || busyAction !== null}
                onClick={() => void handleReview(false)}
              >
                {busyAction === "reject" ? "提交中…" : "驳回售后申请"}
              </button>
              <button
                type="button"
                className="supplier-primary-button"
                disabled={!canReview || busyAction !== null}
                onClick={() => void handleReview(true)}
              >
                {busyAction === "approve"
                  ? "提交中…"
                  : detail.type === "RETURN_REFUND"
                    ? "同意退货"
                    : "同意退款"}
              </button>
            </div>
          </div>
        )}

        {detail.state === "RETURN_REQUIRED" && (
          <div className="supplier-readonly-note">
            <Icon name="truck" size={16} />
            <span>
              已同意退货申请，正在等待买方在小程序端回填退货物流公司与运单号。
            </span>
          </div>
        )}

        {detail.state === "RETURN_IN_TRANSIT" && (
          <div className="quote-editor-section">
            <div className="order-section-title">退货收货验货</div>
            <label className="supplier-form-field">
              <span>
                实物验收记录 <em>*</em>
              </span>
              <textarea
                className="merchant-textarea"
                rows={2}
                value={inspectNote}
                onChange={(e) => setInspectNote(e.target.value)}
                placeholder="请记录退回商品数量、外观与包装完好情况"
                aria-label="退货验货记录"
              />
            </label>
            <button
              type="button"
              className="supplier-primary-button"
              disabled={!canReview || busyAction !== null}
              onClick={() => void handleInspect()}
            >
              {busyAction === "inspect" ? "验货确认中…" : "确认验货通过"}
            </button>
          </div>
        )}

        {detail.state === "APPROVED" && (
          <div className="quote-editor-section">
            <div className="order-section-title">发起退款申请</div>
            <div className="supplier-readonly-note">
              <Icon name="coins" size={16} />
              <span>
                售后已批准，应退总额{" "}
                <b>{price(detail.totalRefundCents / 100)}</b>。点击下方按钮将生成正式退款单并移交平台财务/支付渠道执行退回。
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
              {busyAction === "refund" ? "提交退款申请中…" : "发起退款申请"}
            </button>
          </div>
        )}

        {detail.state === "DISPUTED" && (
          <div className="supplier-readonly-note">
            <Icon name="shield" size={16} />
            <span>
              买家已申请平台介入，平台客服正在核查处理，请耐心等待结果。
            </span>
          </div>
        )}

        {(detail.state === "REFUNDING" || detail.state === "REFUNDED") && (
          <div className="supplier-readonly-note">
            <Icon name="check" size={16} />
            <span>
              {detail.refundId ? `退款单号：${detail.refundId} · ` : ""}
              {detail.state === "REFUNDED"
                ? "退款已由支付渠道/平台财务确认退回买方。"
                : "退款申请已提交，等待平台财务核验打款。"}
            </span>
          </div>
        )}

        {detail.timeline.length > 0 && (
          <>
            <div className="order-section-title">处理时间线</div>
            <div className="merchant-timeline">
              {detail.timeline.map((entry, idx) => (
                <div className="merchant-timeline-item" key={idx}>
                  <div>
                    <b>
                      [{TIMELINE_ACTOR_LABEL[entry.actorRole] ?? entry.actorRole}]{" "}
                      {STATE_META[entry.targetState]?.label ?? entry.targetState}
                    </b>
                    <small>
                      {entry.occurredAt.replace("T", " ").slice(0, 19)}
                    </small>
                  </div>
                  {entry.note && <p>{entry.note}</p>}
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
        <button className="supplier-outline-button" onClick={onClose}>
          关闭
        </button>
      </div>
    </SupplierDrawer>
  );
}
