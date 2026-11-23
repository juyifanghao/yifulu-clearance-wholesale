import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../services/api";
import type {
  AfterSalesItem,
  PlatformSection,
  ToastMessage,
} from "../../types";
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
import {
  AFTERSALES_RAW_LABEL,
  AFTERSALES_STATE_EXPLAIN,
  ACTOR_ROLE_LABEL,
} from "../../constants/domainLabels";

export function AfterSalesPage({
  isPlatform,
  items: liveItems,
  permissions,
  liveUserId,
  memberMerchantIds = [],
  onAfterSalesUpdated,
  onNavigate,
  onNotify,
}: {
  isPlatform: boolean;
  items?: AfterSalesItem[];
  permissions?: string[];
  liveUserId?: string;
  memberMerchantIds?: string[];
  onAfterSalesUpdated?: (item: AfterSalesItem) => void;
  onNavigate?: (section: PlatformSection) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部");
  const [activeCase, setActiveCase] = useState<AfterSalesItem | null>(null);
  const [decisionApprove, setDecisionApprove] = useState(true);
  const [decisionReason, setDecisionReason] = useState("");
  const [caseBusy, setCaseBusy] = useState(false);
  const [caseError, setCaseError] = useState("");
  const [evidenceUrls, setEvidenceUrls] = useState<string[]>([]);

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

  useEffect(() => {
    if (!activeCase || !api.isLive() || !activeCase.evidenceIds?.length) {
      setEvidenceUrls([]);
      return;
    }
    let cancelled = false;
    const urls: string[] = [];
    Promise.all(
      activeCase.evidenceIds.map((id) =>
        api.fetchEvidenceObjectUrl(id).catch(() => ""),
      ),
    ).then((loaded) => {
      const valid = loaded.filter(Boolean);
      urls.push(...valid);
      if (!cancelled) setEvidenceUrls(valid);
      else valid.forEach((u) => URL.revokeObjectURL(u));
    });
    return () => {
      cancelled = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [activeCase]);

  const canDecide =
    !permissions || permissions.includes("platform.aftersales.decide");
  const canRequestPlatformRefund =
    !permissions || permissions.includes("platform.payment.verify");
  const canGoFinance = canSeeSection("platform", "finance", permissions);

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
  const visible = items.filter(
    (item) => tab === "全部" || item.status === tab,
  );

  const openCaseModal = (item: AfterSalesItem) => {
    setCaseError("");
    setDecisionApprove(true);
    setDecisionReason("");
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
        const raw = await api.runCommand<"aftersales.review", any>(
          "aftersales.review",
          {
            afterSalesId: activeCase.id,
            approve: decisionApprove,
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
          ? activeCase.type === "RETURN_REFUND"
            ? "RETURN_REQUIRED"
            : "APPROVED"
          : "REJECTED";
        updated = {
          ...activeCase,
          rawState: nextState,
          status: "处理中",
          decisionReason: decisionReason.trim(),
        };
      }
      setActiveCase(updated);
      onAfterSalesUpdated?.(updated);
      onNotify?.(
        decisionApprove
          ? updated.rawState === "APPROVED"
            ? "平台仲裁通过，现可发起退款单"
            : "平台仲裁通过，等待买家寄回退货"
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
          .resource<any>("aftersales", activeCase.id)
          .catch(() => null);
        updated = refreshed
          ? { ...api.mapAfterSalesRecord(refreshed), item: activeCase.item }
          : { ...activeCase, rawState: "REFUNDING", status: "处理中" };
      } else {
        updated = { ...activeCase, rawState: "REFUNDING", status: "处理中" };
      }
      setActiveCase(updated);
      onAfterSalesUpdated?.(updated);
      onNotify?.(
        "退款申请单已生成，请财务执行退款",
        "success",
      );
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
          <small>等待商家响应</small>
        </div>
        <div>
          <span>平台介入待裁决</span>
          <b className={disputed > 0 ? "danger-text" : undefined}>{disputed}</b>
          <small>买家已发起申诉</small>
        </div>
        <div>
          <span>涉及退款金额</span>
          <b>{totalAmount > 0 ? money(totalAmount) : "¥0"}</b>
          <small>申请退款总额</small>
        </div>
        <div>
          <span>处理中 / 已完结</span>
          <b>
            {inProgress} / {resolved}
          </b>
          <small>含退货与已退款</small>
        </div>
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
            title="暂无售后数据"
            desc={
              api.isLive()
                ? "当前筛选条件下没有售后案件"
                : "暂无演示案件"
            }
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
                    {item.type === "RETURN_REFUND" ? "退货退款" : "仅退款"} ·{" "}
                    {AFTERSALES_RAW_LABEL[item.rawState ?? ""] ??
                      item.rawState ??
                      item.status}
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
                      处理说明：{item.decisionReason}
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
                      {item.rawState === "DISPUTED" ||
                      item.rawState === "APPROVED"
                        ? "去处理"
                        : "查看"}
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
      </div>

      {/* Platform After-Sales Arbitration & Detail Modal */}
      {activeCase && (
        <div className="modal-backdrop" onClick={() => setActiveCase(null)}>
          <div
            className="editor-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2>
                  售后单详情 ·{" "}
                  {AFTERSALES_RAW_LABEL[activeCase.rawState ?? ""] ??
                    activeCase.status}
                </h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setActiveCase(null)}
                aria-label="关闭售后处理弹窗"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <div className="editor-body">
              <div className="section-tip">
                <Icon name="shield" size={17} />
                <span>
                  {AFTERSALES_STATE_EXPLAIN[activeCase.rawState ?? ""] ??
                    "查看当前售后单状态、退款额度与操作轨迹。"}
                </span>
              </div>

              <dl className="detail-kv-grid">
                <div>
                  <dt>售后单编号</dt>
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
                  <dt>售后类型</dt>
                  <dd>
                    {activeCase.type === "RETURN_REFUND"
                      ? "退货退款"
                      : "仅退款"}
                  </dd>
                </div>
                <div>
                  <dt>申请退款金额</dt>
                  <dd>
                    {activeCase.amount != null ? money(activeCase.amount) : "—"}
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
                    <dt>买家退货物流</dt>
                    <dd>
                      {activeCase.returnCarrier} · {activeCase.returnTracking}
                    </dd>
                  </div>
                )}
                {evidenceUrls.length > 0 && (
                  <div className="full">
                    <dt>售后举证图片</dt>
                    <dd className="voucher-preview-row">
                      {evidenceUrls.map((url, idx) => (
                        <img
                          key={url}
                          src={url}
                          alt={`售后举证 ${idx + 1}`}
                          className="voucher-preview-img"
                        />
                      ))}
                    </dd>
                  </div>
                )}
              </dl>

              {isPlatform && activeCase.rawState === "DISPUTED" && (
                <form
                  className="arbitration-box"
                  onSubmit={submitPlatformArbitration}
                >
                  <div className="form-section-title section-title-top">
                    平台争议裁决
                  </div>
                  {isSelfArbitration(activeCase) && (
                    <div className="section-tip tip-orange">
                      <Icon name="alert" size={17} />
                      <span>
                        提示：当前账号与本笔订单存在关联，不能自行裁决，请由其他客服处理。
                      </span>
                    </div>
                  )}
                  <div className="segmented modal-segmented">
                    <button
                      type="button"
                      className={decisionApprove ? "selected" : ""}
                      onClick={() => setDecisionApprove(true)}
                    >
                      支持买家诉求（裁决通过）
                    </button>
                    <button
                      type="button"
                      className={!decisionApprove ? "selected" : ""}
                      onClick={() => setDecisionApprove(false)}
                    >
                      驳回争议申诉（维持驳回）
                    </button>
                  </div>
                  <label className="form-field mt-12">
                    <span>
                      平台裁决依据与处理意见 <em>*</em>
                    </span>
                    <textarea
                      rows={3}
                      value={decisionReason}
                      onChange={(e) => setDecisionReason(e.target.value)}
                      placeholder="请填写核查举证材料后的明确裁决理由"
                    />
                  </label>
                  <div className="category-form-actions">
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={caseBusy || !canDecide}
                      title={
                        canDecide
                          ? undefined
                          : "需争议裁决权限方可处理该案件"
                      }
                    >
                      {caseBusy
                        ? "提交裁决中…"
                        : decisionApprove
                          ? "确认裁决通过"
                          : "确认驳回争议"}
                    </button>
                  </div>
                </form>
              )}

              {isPlatform && activeCase.rawState === "APPROVED" && (
                <div className="arbitration-box">
                  <div className="form-section-title section-title-top">
                    发起退款执行
                  </div>
                  <p className="arbitration-desc">
                    当前售后申请已通过，财务人员可直接生成退款单，随后在「财务与对账」中执行原路退回。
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
                      {caseBusy ? "生成中…" : "生成退款申请单"}
                    </button>
                  </div>
                </div>
              )}

              {isPlatform && activeCase.rawState === "REFUNDING" && (
                <div className="arbitration-box">
                  <div className="form-section-title section-title-top">
                    退款处理中
                  </div>
                  <p className="arbitration-desc">
                    退款单已就绪，请由财务人员在「财务与对账」模块完成退款确认。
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
                <>
                  <div className="form-section-title">售后处理记录</div>
                  <div className="timeline-list">
                    {activeCase.timeline.map((entry, idx) => (
                      <div className="timeline-item" key={idx}>
                        <span className="timeline-dot" />
                        <div>
                          <b>
                            [{ACTOR_ROLE_LABEL[entry.actorRole] ?? entry.actorRole}]{" "}
                            {AFTERSALES_RAW_LABEL[entry.targetState] ??
                              entry.targetState}
                          </b>
                          {entry.note && <span>{entry.note}</span>}
                          <small>{entry.occurredAt}</small>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="modal-footer">
              <span />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setActiveCase(null)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
