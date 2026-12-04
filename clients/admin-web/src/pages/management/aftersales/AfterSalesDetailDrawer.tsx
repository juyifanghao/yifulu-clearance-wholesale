import { useEffect, useState, type FormEvent } from "react";
import type { CommandResponsesAfterSalesCase } from "../../../generated/contracts";
import {
  type AccessContext,
  hasAnyPermission,
} from "../../../domain/accessControl";
import { LegacyRestockReview } from "../../../components/LegacyRestockReview";
import { HistoricalRefundAttribution } from "../../../components/HistoricalRefundAttribution";
import { RefundSourceReview } from "../../../components/RefundSourceReview";
import { api } from "../../../services/api";
import type {
  AfterSalesItem,
  PlatformSection,
  ToastMessage,
} from "../../../types";
import { Drawer } from "../../../components/Overlays";
import { EvidenceImage } from "../../../components/EvidenceImage";
import { CopyId, Icon, StatusBadge, money } from "../../../components/ui";
import { resolveAfterSalesTimelineLabel } from "../../../domain/afterSalesTimeline";
import { AFTERSALES_RAW_LABEL } from "../../../constants/domainLabels";
import { AfterSalesArbitrationForm } from "./AfterSalesArbitrationForm";
import { OrderPackages } from "./OrderPackages";

export function AfterSalesDetailDrawer({
  activeCase,
  isPlatform,
  access,
  canDecide,
  canRequestPlatformRefund,
  canGoFinance,
  isSelfArbitration,
  onActiveCaseChange,
  onAfterSalesUpdated,
  onNavigate,
  onNotify,
}: {
  activeCase: AfterSalesItem | null;
  isPlatform: boolean;
  access: AccessContext;
  canDecide: boolean;
  canRequestPlatformRefund: boolean;
  canGoFinance: boolean;
  isSelfArbitration: (item: AfterSalesItem) => boolean;
  onActiveCaseChange: (next: AfterSalesItem | null) => void;
  onAfterSalesUpdated?: (item: AfterSalesItem) => void;
  onNavigate?: (section: PlatformSection) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [decisionApprove, setDecisionApprove] = useState(true);
  const [returnDisposition, setReturnDisposition] = useState<
    "ACCEPT_RETURN" | "REQUIRE_RESHIP"
  >("ACCEPT_RETURN");
  const [decisionReason, setDecisionReason] = useState("");
  const [caseBusy, setCaseBusy] = useState(false);
  const [caseError, setCaseError] = useState("");

  const activeCaseId = activeCase?.id ?? null;
  const isOpen = Boolean(activeCase);
  useEffect(() => {
    setCaseError("");
    setDecisionApprove(true);
    setDecisionReason("");
    setReturnDisposition("ACCEPT_RETURN");
  }, [activeCaseId, isOpen]);

  const decidingReturnedGoods =
    activeCase?.type === "RETURN_REFUND" &&
    activeCase.rawState === "DISPUTED" &&
    Boolean(activeCase.returnTracking);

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
        const raw = await api.runCommand<
          "aftersales.review",
          CommandResponsesAfterSalesCase
        >("aftersales.review", {
          afterSalesId: activeCase.id,
          approve: decisionApprove,
          ...(decisionApprove && decidingReturnedGoods
            ? { returnDisposition }
            : {}),
          reason: decisionReason.trim(),
        });
        const mapped = api.mapAfterSalesRecord(raw);
        updated = {
          ...mapped,
          item: activeCase.item,
        };
      } else {
        const nextState = decisionApprove
          ? activeCase.type === "RETURN_REFUND" &&
            !(decidingReturnedGoods && returnDisposition === "ACCEPT_RETURN")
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
      onActiveCaseChange(updated);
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
      onActiveCaseChange(updated);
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
      onClose={() => !caseBusy && onActiveCaseChange(null)}
      footer={
        <>
          <span />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={caseBusy}
            onClick={() => onActiveCaseChange(null)}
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

          {api.isLive() &&
            isPlatform &&
            hasAnyPermission(access, [
              "platform.order.read",
              "platform.aftersales.decide",
            ]) && (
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

          {api.isLive() &&
            isPlatform &&
            canDecide &&
            !isSelfArbitration(activeCase) &&
            !!activeCase.legacyRestockLines?.length && (
              <LegacyRestockReview
                key={activeCase.id}
                afterSalesId={activeCase.id}
                orderId={activeCase.order}
                lines={activeCase.legacyRestockLines}
              />
            )}
          {api.isLive() &&
            isPlatform &&
            canDecide &&
            !isSelfArbitration(activeCase) &&
            activeCase.type === "REFUND_ONLY" &&
            activeCase.rawState === "REFUNDED" && (
              <div key={activeCase.id}>
                <RefundSourceReview
                  orderId={activeCase.order}
                  afterSalesId={activeCase.id}
                  evidenceIds={activeCase.evidenceIds ?? []}
                />
                <HistoricalRefundAttribution
                  orderId={activeCase.order}
                  afterSalesId={activeCase.id}
                />
              </div>
            )}

          {isPlatform && activeCase.rawState === "DISPUTED" && (
            <AfterSalesArbitrationForm
              isSelfArbitration={isSelfArbitration(activeCase)}
              canDecide={canDecide}
              caseBusy={caseBusy}
              decidingReturnedGoods={decidingReturnedGoods}
              decisionApprove={decisionApprove}
              returnDisposition={returnDisposition}
              decisionReason={decisionReason}
              onSelectApprove={(approve) => {
                setDecisionApprove(approve);
                setDecisionReason("");
              }}
              onReturnDispositionChange={setReturnDisposition}
              onReasonChange={setDecisionReason}
              onSubmit={submitPlatformArbitration}
            />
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
                    onActiveCaseChange(null);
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
                  const { actorLabel, actionLabel } =
                    resolveAfterSalesTimelineLabel(
                      entry.actorRole,
                      entry.action,
                      "platform",
                      AFTERSALES_RAW_LABEL[entry.targetState] ??
                        entry.targetState,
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
  );
}
