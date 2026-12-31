import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Card, Descriptions, Drawer, Tag, Timeline } from "antd";
import { ConsoleEvidencePreviewGroup } from "../../../components/console/ConsoleEvidenceUpload";
import { ConsoleStatusTag } from "../../../components/console/ConsoleStatusTag";
import { CopyId } from "../../../components/primitives";
import {
  AFTERSALES_RAW_LABEL,
  AFTERSALES_RESOLUTION_MODE_LABEL,
} from "../../../constants/domainLabels";
import {
  centsToYuanInput,
  formatMoneyFromCents,
  parseYuanToCents,
} from "../../../domain/money";
import { hasAnyPermission, type AccessContext } from "../../../domain/accessControl";
import {
  formatAfterSalesTimelineNote,
  resolveAfterSalesTimelineLabel,
} from "../../../domain/afterSalesTimeline";
import {
  useRequestAfterSalesRefundMutation,
  useReviewAfterSalesMutation,
} from "../../../queries/platform/platformAfterSalesQueries";
import type {
  AfterSalesItem,
  PlatformSection,
  ToastMessage,
} from "../../../types";
import { money } from "../../../utils/format";
import { AfterSalesArbitrationForm } from "./AfterSalesArbitrationForm";
import { OrderPackages } from "./OrderPackages";

export function AfterSalesDetailDrawer({
  activeCase,
  isPlatform,
  liveUserId,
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
  liveUserId?: string;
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
  const [arbitratedAmountsYuan, setArbitratedAmountsYuan] = useState<
    Record<string, string>
  >({});
  const [caseError, setCaseError] = useState("");

  const activeCaseId = activeCase?.id ?? null;
  const isOpen = Boolean(activeCase);
  useEffect(() => {
    setCaseError("");
    setDecisionApprove(true);
    setDecisionReason("");
    setReturnDisposition("ACCEPT_RETURN");
    const initAmounts: Record<string, string> = {};
    for (const [lineId, cents] of Object.entries(activeCase?.lineCents ?? {})) {
      initAmounts[lineId] = cents > 0 ? centsToYuanInput(cents) : "";
    }
    setArbitratedAmountsYuan(initAmounts);
  }, [activeCaseId, isOpen, activeCase?.lineCents]);

  const isAmountBased =
    activeCase?.resolutionMode === "NEGOTIATED_COMPENSATION" ||
    activeCase?.resolutionMode === "PARTIAL_ASSET_RETURN";
  const counterTotalCents = Object.values(
    activeCase?.counterLineAmountsCents ?? {},
  ).reduce((sum, val) => sum + Number(val ?? 0), 0);

  const decidingReturnedGoods =
    activeCase?.type === "RETURN_REFUND" &&
    activeCase.rawState === "DISPUTED" &&
    Boolean(activeCase.returnTracking);

  const reviewMutation = useReviewAfterSalesMutation(liveUserId, {
    onSuccess: (updated, vars) => {
      onActiveCaseChange(updated);
      onAfterSalesUpdated?.(updated);
      onNotify?.(
        vars.approve
          ? updated.rawState === "APPROVED"
            ? "平台仲裁通过，现可生成退款申请单"
            : "平台仲裁通过，等待买家寄回退货商品"
          : "平台仲裁已驳回该争议申诉",
        vars.approve ? "success" : "info",
      );
      setDecisionReason("");
    },
    onError: (cause) => {
      const msg = cause instanceof Error ? cause.message : "售后争议裁决失败";
      setCaseError(msg);
      onNotify?.(msg, "warning");
    },
  });

  const requestRefundMutation = useRequestAfterSalesRefundMutation(liveUserId, {
    onSuccess: (updated) => {
      onActiveCaseChange(updated);
      onAfterSalesUpdated?.(updated);
      onNotify?.("退款申请单已生成，请财务执行退款", "success");
    },
    onError: (cause) => {
      const msg = cause instanceof Error ? cause.message : "生成退款单失败";
      setCaseError(msg);
      onNotify?.(msg, "warning");
    },
  });

  const caseBusy =
    reviewMutation.isPending || requestRefundMutation.isPending;

  const submitPlatformArbitration = (event: FormEvent) => {
    event.preventDefault();
    if (!activeCase) return;
    const trimmedReason = decisionReason.trim();
    if (!trimmedReason) {
      setCaseError("请填写平台裁决意见");
      return;
    }
    if (trimmedReason.length > 1000) {
      setCaseError("平台裁决意见最多 1000 个字符，请精简后再提交");
      return;
    }
    let approvedOrCounterLineAmountsCents: Record<string, number> | undefined;
    if (
      decisionApprove &&
      isAmountBased &&
      activeCase.lineCents &&
      Object.keys(activeCase.lineCents).length > 0
    ) {
      const parsed: Record<string, number> = {};
      for (const [lineId, maxCents] of Object.entries(activeCase.lineCents)) {
        const raw = (arbitratedAmountsYuan[lineId] ?? "").trim();
        if (!raw || !/^\d+(?:\.\d{1,2})?$/.test(raw)) {
          setCaseError("请为每行填写有效的仲裁核定金额（最多两位小数）");
          return;
        }
        const cents = parseYuanToCents(raw);
        if (cents === null || cents <= 0 || cents > maxCents) {
          setCaseError("平台核定金额须大于 0 且不超过原申请冻结金额");
          return;
        }
        parsed[lineId] = cents;
      }
      approvedOrCounterLineAmountsCents = parsed;
    }
    setCaseError("");
    reviewMutation.submit({
      activeCase,
      approve: decisionApprove,
      returnDisposition:
        decisionApprove && decidingReturnedGoods
          ? returnDisposition
          : undefined,
      approvedOrCounterLineAmountsCents,
      reason: trimmedReason,
    });
  };

  const submitRequestRefund = () => {
    if (!activeCase) return;
    setCaseError("");
    requestRefundMutation.submit(activeCase);
  };

  return (
    <Drawer
      open={Boolean(activeCase)}
      size="large"
      destroyOnHidden
      title="售后详情"
      extra={
        activeCase ? (
          <ConsoleStatusTag
            domain="afterSales"
            code={activeCase.rawState}
            labelOverride={
              AFTERSALES_RAW_LABEL[activeCase.rawState ?? ""] ??
              activeCase.status
            }
          />
        ) : null
      }
      closable={!caseBusy}
      keyboard={!caseBusy}
      mask={{ closable: !caseBusy }}
      onClose={() => !caseBusy && onActiveCaseChange(null)}
      footer={
        <div className="flex items-center justify-end">
          <Button
            disabled={caseBusy}
            onClick={() => onActiveCaseChange(null)}
          >
            关闭
          </Button>
        </div>
      }
    >
      {activeCase && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-dense text-ink-muted">
            <span>
              {activeCase.type === "RETURN_REFUND" ? "退货退款" : "仅退款"} ·
              买家：{activeCase.buyer}
            </span>
            {isAmountBased && (
              <Tag color="gold" className="m-0">
                {AFTERSALES_RESOLUTION_MODE_LABEL[
                  activeCase.resolutionMode ?? ""
                ] ?? activeCase.resolutionMode}
              </Tag>
            )}
          </div>

          <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
            <Descriptions.Item label="售后工单编号">
              <CopyId id={activeCase.id} />
            </Descriptions.Item>
            <Descriptions.Item label="关联交易订单">
              <CopyId id={activeCase.order} />
            </Descriptions.Item>
            <Descriptions.Item label="涉及商品">
              {activeCase.item}
            </Descriptions.Item>
            <Descriptions.Item
              label={
                activeCase.rawState === "REFUNDED"
                  ? "已退金额"
                  : activeCase.rawState === "APPROVED" ||
                      activeCase.rawState === "REFUNDING" ||
                      activeCase.rawState === "RETURN_REQUIRED" ||
                      activeCase.rawState === "RETURN_IN_TRANSIT"
                    ? "核定退款金额"
                    : "申请退款金额"
              }
            >
              <strong className="text-status-danger">
                {activeCase.amount != null ? money(activeCase.amount) : "—"}
              </strong>
            </Descriptions.Item>
            {activeCase.rawState === "COUNTER_OFFERED" &&
              counterTotalCents > 0 && (
                <Descriptions.Item label="商家协商还价" span={2}>
                  <strong className="text-brand-merchant">
                    {formatMoneyFromCents(counterTotalCents)}
                  </strong>
                </Descriptions.Item>
              )}
            {activeCase.assetClaims && activeCase.assetClaims.length > 0 && (
              <Descriptions.Item label="受损子资产明细" span={2}>
                {activeCase.assetClaims
                  .map(
                    (claim) =>
                      `${claim.assetRef} × ${claim.damagedQty}（${formatMoneyFromCents(claim.agreedAmountCents)}）`,
                  )
                  .join("、")}
              </Descriptions.Item>
            )}
            <Descriptions.Item label="买家诉求原因">
              {activeCase.reason}
            </Descriptions.Item>
            <Descriptions.Item label="最近审核 / 申诉说明">
              {activeCase.decisionReason || "—"}
            </Descriptions.Item>
            {activeCase.returnTracking && (
              <Descriptions.Item label="买家退货物流信息" span={2}>
                {activeCase.returnCarrier} · {activeCase.returnTracking}
              </Descriptions.Item>
            )}
          </Descriptions>

          {isPlatform &&
            hasAnyPermission(access, [
              "platform.order.read",
              "platform.aftersales.decide",
            ]) && (
              <OrderPackages key={activeCase.order} orderId={activeCase.order} />
            )}

          {activeCase.evidenceIds && activeCase.evidenceIds.length > 0 && (
            <div className="space-y-2">
              <div className="text-console font-semibold text-ink-primary">
                买家举证照片（{activeCase.evidenceIds.length} 张）
              </div>
              <ConsoleEvidencePreviewGroup
                evidenceIds={activeCase.evidenceIds}
                labelPrefix="售后举证凭证"
              />
            </div>
          )}

          {isPlatform && activeCase.rawState === "DISPUTED" && canDecide && (
            <AfterSalesArbitrationForm
              isSelfArbitration={isSelfArbitration(activeCase)}
              canDecide={canDecide}
              caseBusy={caseBusy}
              decidingReturnedGoods={decidingReturnedGoods}
              isAmountBased={isAmountBased}
              requestedLineCents={activeCase.lineCents}
              lineTitles={activeCase.lineTitles}
              arbitratedAmountsYuan={arbitratedAmountsYuan}
              decisionApprove={decisionApprove}
              returnDisposition={returnDisposition}
              decisionReason={decisionReason}
              onSelectApprove={(approve) => {
                setDecisionApprove(approve);
                setDecisionReason("");
                if (caseError) setCaseError("");
              }}
              onReturnDispositionChange={setReturnDisposition}
              onArbitratedLineAmountYuanChange={(lineId, value) => {
                setArbitratedAmountsYuan((prev) => ({
                  ...prev,
                  [lineId]: value,
                }));
                if (caseError) setCaseError("");
              }}
              onReasonChange={(next) => {
                setDecisionReason(next);
                if (caseError) setCaseError("");
              }}
              onSubmit={submitPlatformArbitration}
            />
          )}

          {isPlatform && activeCase.rawState === "DISPUTED" && !canDecide && (
            <Alert
              type="info"
              showIcon
              title="该工单处于平台争议仲裁中，需由具备「售后争议平台裁决」权限的客服处理。"
            />
          )}

          {isPlatform && activeCase.rawState === "APPROVED" && (
            <Card
              size="small"
              title="发起售后退款"
              className="border-line bg-canvas-subtle"
            >
              {(!canRequestPlatformRefund || isSelfArbitration(activeCase)) && (
                <p className="mb-3 text-console text-ink-secondary">
                  {!canRequestPlatformRefund
                    ? "仲裁已通过，当前账号无财务开单权限，请交由平台财务在「财务与对账 → 退款执行」生成并完成退款。"
                    : "不能为本人或所属商家生成平台退款单，请由独立财务处理。"}
                </p>
              )}
              <Button
                type="primary"
                loading={caseBusy}
                disabled={
                  !canRequestPlatformRefund || isSelfArbitration(activeCase)
                }
                title={
                  !canRequestPlatformRefund
                    ? "需财务核验权限，请由所属商家或平台财务生成退款单"
                    : isSelfArbitration(activeCase)
                      ? "不能为本人或所属商家生成平台退款单，请由独立财务处理"
                      : undefined
                }
                onClick={submitRequestRefund}
              >
                生成退款单
              </Button>
            </Card>
          )}

          {isPlatform && activeCase.rawState === "REFUNDING" && (
            <Card
              size="small"
              title="待财务打款"
              className="border-line bg-canvas-subtle"
            >
              {!onNavigate && (
                <p className="mb-0 text-console text-ink-secondary">
                  已生成退款单，待财务打款。
                </p>
              )}
              {onNavigate && (
                <Button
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
                </Button>
              )}
            </Card>
          )}

          {caseError && <Alert type="error" showIcon title={caseError} />}

          {activeCase.timeline && activeCase.timeline.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-console font-semibold text-ink-primary">
                售后协商与裁决记录
              </div>
              <Timeline
                items={activeCase.timeline.map((entry, idx) => {
                  const { actorLabel, actionLabel } =
                    resolveAfterSalesTimelineLabel(
                      entry.actorRole,
                      entry.action,
                      "platform",
                      AFTERSALES_RAW_LABEL[entry.targetState] ??
                        entry.targetState,
                    );
                  return {
                    key: `${entry.occurredAt}-${idx}`,
                    content: (
                      <div className="space-y-0.5">
                        <div className="text-console font-semibold text-ink-primary">
                          [{actorLabel}] {actionLabel}
                        </div>
                        {entry.note && (
                          <div className="text-console text-ink-secondary">
                            {formatAfterSalesTimelineNote(
                              entry.note,
                              entry.action,
                            )}
                          </div>
                        )}
                        <div className="text-caption text-ink-muted">
                          {entry.occurredAt}
                        </div>
                      </div>
                    ),
                  };
                })}
              />
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
