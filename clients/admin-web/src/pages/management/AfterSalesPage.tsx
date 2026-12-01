import type { CommandResponsesAfterSalesCase } from "../../generated/contracts";
import { type AccessContext, ANONYMOUS_ACCESS, hasPermission, hasAnyPermission } from "../../domain/accessControl";
import { useState, type FormEvent } from "react";
import { LegacyRestockReview } from "../../components/LegacyRestockReview";
import { HistoricalRefundAttribution } from "../../components/HistoricalRefundAttribution";
import { RefundSourceReview } from "../../components/RefundSourceReview";
import { api } from "../../services/api";
import type { CommandResponsesShipment } from "../../generated/contracts";
import type {
  AfterSalesItem,
  PlatformSection,
  ToastMessage,
} from "../../types";
import {
  Drawer,
  PresetReasonPills,
} from "../../components/Overlays";
import { EvidenceImage } from "../../components/EvidenceImage";
import {
  Avatar,
  CopyId,
  EmptyState,
  Icon,
  PageTitle,
  StatusBadge,
  canSeeSection,
  money,
} from "../../components/ui";
import { resolveAfterSalesTimelineLabel } from "../../domain/afterSalesTimeline";
import { AFTERSALES_RAW_LABEL } from "../../constants/domainLabels";

const ARBITRATE_APPROVE_PRESETS = [
  "经核查双方举证凭证，买家反映的商品问题属实，支持买家售后诉求",
  "商品到货存在明显外观或运输损伤，裁决支持退货退款",
  "商家未能在规定时限内提供有效反证，按平台规则支持买家申诉",
];

const ARBITRATE_REJECT_PRESETS = [
  "买家提交的举证照片不足以证明商品存在质量缺陷，维持原审核结论",
  "该清仓批次下单前已明确披露此项成色瑕疵，不支持以此申请退换",
  "超出交易约定的售后受理范围，驳回本次争议申诉",
];

export function AfterSalesPage({
  isPlatform,
  items: liveItems,
  access = ANONYMOUS_ACCESS,
  liveUserId,
  memberMerchantIds = [],
  hasMoreAfterSales = false,
  loadingMoreAfterSales = false,
  onLoadMoreAfterSales,
  onAfterSalesUpdated,
  onNavigate,
  onNotify,
}: {
  isPlatform: boolean;
  items?: AfterSalesItem[];
  access?: AccessContext;
  liveUserId?: string;
  memberMerchantIds?: string[];
  hasMoreAfterSales?: boolean;
  loadingMoreAfterSales?: boolean;
  onLoadMoreAfterSales?: () => void;
  onAfterSalesUpdated?: (item: AfterSalesItem) => void;
  onNavigate?: (section: PlatformSection) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("全部类型");
  const [activeCase, setActiveCase] = useState<AfterSalesItem | null>(null);
  const [decisionApprove, setDecisionApprove] = useState(true);
  const [returnDisposition, setReturnDisposition] = useState<"ACCEPT_RETURN" | "REQUIRE_RESHIP">("ACCEPT_RETURN");
  const decidingReturnedGoods = activeCase?.type === "RETURN_REFUND" && activeCase.rawState === "DISPUTED" && Boolean(activeCase.returnTracking);
  const [decisionReason, setDecisionReason] = useState("");
  const [caseBusy, setCaseBusy] = useState(false);
  const [caseError, setCaseError] = useState("");

  const items: AfterSalesItem[] = api.isLive()
    ? (liveItems ?? [])
    : [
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

  const canDecide =
    hasPermission(access, "platform.aftersales.decide");
  const canRequestPlatformRefund =
    hasPermission(access, "platform.payment.verify");
  const canGoFinance = canSeeSection("platform", "finance", access);

  const isSelfArbitration = (item: AfterSalesItem) =>
    Boolean(
      (liveUserId && item.ownerId === liveUserId) ||
        (item.merchantId && memberMerchantIds.includes(item.merchantId)),
    );

  const pending = items.filter((item) => item.status === "待处理").length;
  const disputed = items.filter((item) => item.status === "平台介入").length;
  const inProgress = items.filter((item) => item.status === "处理中").length;
  const resolved = items.filter((item) => item.status === "已处理").length;
  const totalAmount = items.reduce((sum, item) => sum + (item.amount ?? 0), 0);
  const visible = items.filter((item) => {
    if (tab !== "全部" && item.status !== tab) return false;
    if (
      typeFilter !== "全部类型" &&
      (typeFilter === "退货退款"
        ? item.type !== "RETURN_REFUND"
        : item.type === "RETURN_REFUND")
    ) {
      return false;
    }
    if (query.trim()) {
      const hay = `${item.id}${item.order}${item.buyer}${item.item}${item.reason}`.toLowerCase();
      if (!hay.includes(query.trim().toLowerCase())) return false;
    }
    return true;
  });

  const openCaseModal = (item: AfterSalesItem) => {
    setCaseError("");
    setDecisionApprove(true);
    setDecisionReason("");
    setReturnDisposition("ACCEPT_RETURN");
    setActiveCase(item);
  };

  const submitPlatformArbitration = async (event: FormEvent) => {
    event.preventDefault();
    if (!activeCase) return;
    if (!decisionReason.trim()) {
      setCaseError("请填写平台裁决意见");
      return;
    }
    setCaseBusy(true);
    setCaseError("");
    try {
      let updated: AfterSalesItem;
      if (api.isLive()) {
        const raw = await api.runCommand<"aftersales.review", CommandResponsesAfterSalesCase>(
          "aftersales.review",
          {
            afterSalesId: activeCase.id,
            approve: decisionApprove,
            ...(decisionApprove && decidingReturnedGoods ? { returnDisposition } : {}),
            reason: decisionReason.trim(),
          },
        );
        const mapped = api.mapAfterSalesRecord(raw);
        updated = {
          ...mapped,
          item: activeCase.item,
        };
      } else {
        const nextState = decisionApprove
          ? activeCase.type === "RETURN_REFUND" && !(decidingReturnedGoods && returnDisposition === "ACCEPT_RETURN")
            ? "RETURN_REQUIRED"
            : "APPROVED"
          : activeCase.rawState === "DISPUTED"
            ? "CLOSED"
            : "REJECTED";
        updated = {
          ...activeCase,
          rawState: nextState,
          status: nextState === "CLOSED" ? "已处理" : "处理中",
          decisionReason: decisionReason.trim(),
        };
      }
      setActiveCase(updated);
      onAfterSalesUpdated?.(updated);
      onNotify?.(
        decisionApprove
          ? updated.rawState === "APPROVED"
            ? "平台仲裁通过，现可生成退款申请单"
            : "平台仲裁通过，等待买家寄回退货商品"
          : "平台仲裁已驳回该争议申诉",
        decisionApprove ? "success" : "info",
      );
      setDecisionReason("");
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "售后争议裁决失败";
      setCaseError(msg);
      onNotify?.(msg, "warning");
    } finally {
      setCaseBusy(false);
    }
  };

  const submitRequestRefund = async () => {
    if (!activeCase) return;
    setCaseBusy(true);
    setCaseError("");
    try {
      let updated: AfterSalesItem;
      if (api.isLive()) {
        await api.runCommand("refund.request", {
          afterSalesId: activeCase.id,
        });
        const refreshed = await api
          .resource<CommandResponsesAfterSalesCase>("aftersales", activeCase.id)
          .catch(() => null);
        updated = refreshed
          ? { ...api.mapAfterSalesRecord(refreshed), item: activeCase.item }
          : { ...activeCase, rawState: "REFUNDING", status: "处理中" };
      } else {
        updated = { ...activeCase, rawState: "REFUNDING", status: "处理中" };
      }
      setActiveCase(updated);
      onAfterSalesUpdated?.(updated);
      onNotify?.("退款申请单已生成，请财务执行退款", "success");
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "生成退款单失败";
      setCaseError(msg);
      onNotify?.(msg, "warning");
    } finally {
      setCaseBusy(false);
    }
  };

  return (
    <div className="list-page">
      <PageTitle
        title={isPlatform ? "售后与纠纷仲裁" : "售后服务"}
        action={
          isPlatform ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setTab("平台介入")}
            >
              <Icon name="shield" size={16} />
              待仲裁争议（{disputed}）
            </button>
          ) : undefined
        }
      />
      <div className="after-sales-cards">
        <div>
          <span>待商家初审</span>
          <b>{pending}</b>
        </div>
        <div>
          <span>平台介入待裁决</span>
          <b className={disputed > 0 ? "danger-text" : undefined}>{disputed}</b>
        </div>
        <div>
          <span>申请退款总额</span>
          <b>{totalAmount > 0 ? money(totalAmount) : "¥0"}</b>
        </div>
        <div>
          <span>处理中 / 已完结</span>
          <b>
            {inProgress} / {resolved}
          </b>
        </div>
      </div>

      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索售后单号、订单号、买家或商品名称"
          />
          {query && (
            <button
              type="button"
              className="quick-search-clear"
              onClick={() => setQuery("")}
              aria-label="清空搜索"
            >
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="按售后类型筛选"
        >
          <option value="全部类型">全部售后类型</option>
          <option value="仅退款">仅退款</option>
          <option value="退货退款">退货退款</option>
        </select>
      </div>

      <div className="table-card">
        <div className="table-tabs large-tabs">
          {[
            { label: "全部", count: items.length },
            { label: "待处理", count: pending },
            { label: "平台介入", count: disputed },
            { label: "处理中", count: inProgress },
            { label: "已处理", count: resolved },
          ].map((entry) => (
            <button
              type="button"
              key={entry.label}
              className={tab === entry.label ? "active" : ""}
              onClick={() => setTab(entry.label)}
            >
              {entry.label} <em>{entry.count}</em>
            </button>
          ))}
        </div>
        {visible.length === 0 ? (
          <EmptyState
            title="暂无匹配的售后工单"
            desc="调整状态标签或搜索关键词后再试"
          />
        ) : (
          <div className="data-table aftersales-table">
            <div className="data-thead">
              <span>售后单与类型</span>
              <span>收货买家 / 订单</span>
              <span>商品与退款额</span>
              <span>申请原因</span>
              <span>状态</span>
              <span>申请时间</span>
              <span>操作</span>
            </div>
            {visible.map((item) => (
              <div className="data-tr" key={item.id}>
                <span>
                  <CopyId id={item.id} />
                  <small>
                    {item.type === "RETURN_REFUND" ? "退货退款" : "仅退款"}
                  </small>
                </span>
                <span className="buyer-cell">
                  <Avatar text={item.buyer} />
                  <span>
                    <b>{item.buyer}</b>
                    <small>
                      <CopyId id={item.order} />
                    </small>
                  </span>
                </span>
                <span>
                  <b>{item.item}</b>
                  {item.amount != null && (
                    <small className="price-text">
                      申请退款：{money(item.amount)}
                    </small>
                  )}
                </span>
                <span>
                  {item.reason}
                  {item.decisionReason && (
                    <small className="muted-text">
                      裁决说明：{item.decisionReason}
                    </small>
                  )}
                </span>
                <span>
                  <StatusBadge status={item.status} />
                </span>
                <span className="muted-text">{item.time}</span>
                <span className="row-actions">
                  {isPlatform ? (
                    <button
                      type="button"
                      className={
                        item.rawState === "DISPUTED"
                          ? "link-button link-red"
                          : item.rawState === "APPROVED"
                            ? "link-button link-green"
                            : "link-button"
                      }
                      onClick={() => openCaseModal(item)}
                    >
                      {item.rawState === "DISPUTED"
                        ? "仲裁裁决"
                        : item.rawState === "APPROVED"
                          ? "发起退款"
                          : "查看工单"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => openCaseModal(item)}
                    >
                      查看详情
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
        {hasMoreAfterSales && onLoadMoreAfterSales && (
          <div className="table-load-more-bar">
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={loadingMoreAfterSales}
              onClick={onLoadMoreAfterSales}
            >
              {loadingMoreAfterSales ? "正在加载…" : "加载更多售后工单"}
            </button>
          </div>
        )}
      </div>

      {/* Platform After-Sales Arbitration & Detail Drawer */}
      <Drawer
        open={Boolean(activeCase)}
        width="lg"
        dirty={Boolean(decisionReason.trim())}
        busy={caseBusy}
        title="售后详情"
        badge={
          activeCase ? (
            <StatusBadge
              status={
                AFTERSALES_RAW_LABEL[activeCase.rawState ?? ""] ??
                activeCase.status
              }
            />
          ) : null
        }
        subtitle={
          activeCase
            ? `${activeCase.type === "RETURN_REFUND" ? "退货退款" : "仅退款"} · 买家：${activeCase.buyer}`
            : undefined
        }
        onClose={() => !caseBusy && setActiveCase(null)}
        footer={
          <>
            <span />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={caseBusy}
              onClick={() => setActiveCase(null)}
            >
              关闭
            </button>
          </>
        }
      >
        {activeCase && (
          <>
            <dl className="detail-kv-grid">
              <div>
                <dt>售后工单编号</dt>
                <dd>
                  <CopyId id={activeCase.id} />
                </dd>
              </div>
              <div>
                <dt>关联交易订单</dt>
                <dd>
                  <CopyId id={activeCase.order} />
                </dd>
              </div>
              <div>
                <dt>涉及商品</dt>
                <dd>{activeCase.item}</dd>
              </div>
              <div>
                <dt>申请退款金额</dt>
                <dd>
                  <strong className="price-text">
                    {activeCase.amount != null ? money(activeCase.amount) : "—"}
                  </strong>
                </dd>
              </div>
              <div>
                <dt>买家诉求原因</dt>
                <dd>{activeCase.reason}</dd>
              </div>
              <div>
                <dt>最近审核 / 申诉说明</dt>
                <dd>{activeCase.decisionReason || "—"}</dd>
              </div>
              {activeCase.returnTracking && (
                <div className="full">
                  <dt>买家退货物流信息</dt>
                  <dd>
                    {activeCase.returnCarrier} · {activeCase.returnTracking}
                  </dd>
                </div>
              )}
            </dl>

            {api.isLive() && isPlatform && hasAnyPermission(access, ["platform.order.read", "platform.aftersales.decide"]) && (
              <OrderPackages key={activeCase.order} orderId={activeCase.order} />
            )}
            {activeCase.evidenceIds && activeCase.evidenceIds.length > 0 && (
              <div className="drawer-sub-section">
                <div className="form-section-title">
                  买家举证照片（{activeCase.evidenceIds.length} 张）
                </div>
                <div className="evidence-gallery-grid">
                  {activeCase.evidenceIds.map((evId, idx) => (
                    <EvidenceImage
                      key={evId}
                      evidenceId={evId}
                      alt={`售后举证凭证 ${idx + 1}`}
                      compact
                    />
                  ))}
                </div>
              </div>
            )}

            {api.isLive() && isPlatform && canDecide && !isSelfArbitration(activeCase) &&
              !!activeCase.legacyRestockLines?.length && <LegacyRestockReview key={activeCase.id}
                afterSalesId={activeCase.id} orderId={activeCase.order} lines={activeCase.legacyRestockLines} />}
            {api.isLive() && isPlatform && canDecide && !isSelfArbitration(activeCase) &&
              activeCase.type === "REFUND_ONLY" && activeCase.rawState === "REFUNDED" && (
                <div key={activeCase.id}>
                  <RefundSourceReview orderId={activeCase.order} afterSalesId={activeCase.id}
                    evidenceIds={activeCase.evidenceIds ?? []} />
                  <HistoricalRefundAttribution orderId={activeCase.order} afterSalesId={activeCase.id} />
                </div>
            )}

            {isPlatform && activeCase.rawState === "DISPUTED" && (
              <form
                className="arbitration-box mt-14"
                onSubmit={submitPlatformArbitration}
              >
                <div className="form-section-title section-title-top">
                  平台争议裁决
                </div>
                {isSelfArbitration(activeCase) && (
                  <div className="section-tip tip-orange">
                    <Icon name="alert" size={17} />
                    <span>
                      当前账号与本单存在关联，请由其他客服处理。
                    </span>
                  </div>
                )}
                <div className="segmented modal-segmented">
                  <button
                    type="button"
                    className={decisionApprove ? "selected" : ""}
                    onClick={() => {
                      setDecisionApprove(true);
                      setDecisionReason("");
                    }}
                  >
                    支持买家
                  </button>
                  <button
                    type="button"
                    className={!decisionApprove ? "selected" : ""}
                    onClick={() => {
                      setDecisionApprove(false);
                      setDecisionReason("");
                    }}
                  >
                    驳回申诉
                  </button>
                </div>
                {decisionApprove && decidingReturnedGoods && (
                  <label className="form-field mt-10">
                    <span>退货裁决</span>
                    <select value={returnDisposition} onChange={(event) =>
                      setReturnDisposition(event.target.value === "REQUIRE_RESHIP" ? "REQUIRE_RESHIP" : "ACCEPT_RETURN")
                    }>
                      <option value="ACCEPT_RETURN">认定原退货有效，允许退款</option>
                      <option value="REQUIRE_RESHIP">要求买家在七天内重新寄回</option>
                    </select>
                  </label>
                )}
                <div className="mt-12">
                  <PresetReasonPills
                    options={
                      decisionApprove
                        ? ARBITRATE_APPROVE_PRESETS
                        : ARBITRATE_REJECT_PRESETS
                    }
                    value={decisionReason}
                    onSelect={setDecisionReason}
                    label="常用裁决依据："
                  />
                  <label className="form-field mt-10">
                    <span>
                      裁决说明 <em>*</em>
                    </span>
                    <textarea
                      rows={3}
                      value={decisionReason}
                      onChange={(e) => setDecisionReason(e.target.value)}
                      placeholder="填写裁决依据"
                    />
                  </label>
                </div>
                <div className="category-form-actions">
                  <button
                    type="submit"
                    className={`btn ${decisionApprove ? "btn-primary" : "btn-danger"}`}
                    disabled={
                      caseBusy || !canDecide || isSelfArbitration(activeCase)
                    }
                    title={
                      !canDecide
                        ? "需争议裁决权限"
                        : isSelfArbitration(activeCase)
                          ? "当前账号与本单存在关联，请由其他客服处理"
                          : undefined
                    }
                  >
                    {caseBusy
                      ? "提交中…"
                      : decisionApprove
                        ? "确认支持买家"
                        : "确认驳回申诉"}
                  </button>
                </div>
              </form>
            )}

            {isPlatform && activeCase.rawState === "APPROVED" && (
              <div className="arbitration-box mt-14">
                <div className="form-section-title section-title-top">
                  发起售后退款
                </div>
                <p className="arbitration-desc">
                  审核已通过，生成退款单后将由财务执行原路退回。
                </p>
                <div className="category-form-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={
                      caseBusy ||
                      !canRequestPlatformRefund ||
                      isSelfArbitration(activeCase)
                    }
                    title={
                      !canRequestPlatformRefund
                        ? "需财务核验权限，请由所属商家或平台财务生成退款单"
                        : isSelfArbitration(activeCase)
                          ? "不能为本人或所属商家生成平台退款单，请由独立财务处理"
                          : undefined
                    }
                    onClick={() => void submitRequestRefund()}
                  >
                    {caseBusy ? "生成中…" : "生成退款单"}
                  </button>
                </div>
              </div>
            )}

            {isPlatform && activeCase.rawState === "REFUNDING" && (
              <div className="arbitration-box mt-14">
                <div className="form-section-title section-title-top">
                  待财务打款
                </div>
                <p className="arbitration-desc">
                  已生成退款单，请前往「财务与对账」完成打款。
                </p>
                {onNavigate && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!canGoFinance}
                    title={
                      canGoFinance
                        ? undefined
                        : "需财务核验权限方可进入财务与对账工作台"
                    }
                    onClick={() => {
                      setActiveCase(null);
                      onNavigate("finance");
                    }}
                  >
                    前往财务与对账
                  </button>
                )}
              </div>
            )}

            {caseError && (
              <div className="form-error">
                <Icon name="alert" size={15} />
                <span>{caseError}</span>
              </div>
            )}

            {activeCase.timeline && activeCase.timeline.length > 0 && (
              <div className="drawer-sub-section">
                <div className="form-section-title">售后协商与裁决记录</div>
                <div className="timeline-list">
                  {activeCase.timeline.map((entry, idx) => {
                    const { actorLabel, actionLabel } = resolveAfterSalesTimelineLabel(
                      entry.actorRole,
                      entry.action,
                      "platform",
                      AFTERSALES_RAW_LABEL[entry.targetState] ?? entry.targetState,
                    );
                    return (
                      <div className="timeline-item" key={idx}>
                        <span className="timeline-dot" />
                        <div>
                          <b>
                            [{actorLabel}] {actionLabel}
                          </b>
                          {entry.note && <span>{entry.note}</span>}
                          <small>{entry.occurredAt}</small>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </Drawer>
    </div>
  );
}

function OrderPackages({ orderId }: { orderId: string }) {
  const [ids, setIds] = useState<string[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [detail, setDetail] = useState<CommandResponsesShipment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load(shipmentId?: string) {
    setBusy(true);
    setDetail(null);
    setError("");
    try {
      if (shipmentId) {
        setDetail(await api.resource<CommandResponsesShipment>("shipments", shipmentId));
      } else {
        const page = await api.query<CommandResponsesShipment>("shipments", "platform", undefined,
          undefined, undefined, { orderId, cursor: cursor ?? undefined });
        setIds(previous => [...previous, ...page.items.map(shipment => shipment.id)]);
        setCursor(page.nextCursor);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "包裹读取失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="drawer-sub-section">
      <h3 className="form-section-title">订单发货包裹</h3>
      {ids.map(id => <button className="link-button" type="button" key={id} disabled={busy}
        onClick={() => void load(id)}>{id}</button>)}
      {cursor !== null && <button className="link-button" type="button" disabled={busy}
        onClick={() => void load()}>{cursor ? "更多包裹" : "查询包裹"}</button>}
      {cursor === null && ids.length === 0 && <p>暂无发货包裹</p>}
      {error && <p role="alert">{error}</p>}
      {detail && <dl className="detail-kv-grid">
        <div><dt>包裹编号</dt><dd><CopyId id={detail.id} /></dd></div>
        <div><dt>发货件数</dt><dd>{Object.values(detail.quantities).reduce((sum, qty) => sum + qty, 0)}</dd></div>
        {detail.method === "PICKUP"
          ? <div><dt>自提地点</dt><dd>{detail.pickupLocation}</dd></div>
          : <div><dt>承运商及运单号</dt><dd>{detail.carrier} · {detail.trackingNo}</dd></div>}
      </dl>}
    </section>
  );
}
