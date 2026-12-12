import { useEffect, useMemo, useRef, useState } from "react";
import { CopyOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Space,
  Tag,
  Timeline,
} from "antd";
import { CopyId } from "../../../components/primitives";
import { resolveAfterSalesTimelineLabel } from "../../../domain/afterSalesTimeline";
import { formatShanghaiDateTime } from "../../../domain/dateTime";
import { formatMoneyFromCents } from "../../../domain/money";
import type {
  MerchantAfterSalesDetail,
  MerchantStorefrontView,
} from "../../../queries/merchantQueries";
import type { ToastMessage } from "../../../types";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { shortCode } from "../../../utils/format";
import { AfterSalesActionForms } from "./AfterSalesActionForms";
import { AfterSalesEvidenceGallery } from "./AfterSalesEvidenceGallery";
import {
  STATE_META,
  formatReturnAddressSummary,
  formatTimelineNote,
  isAmountBasedResolutionMode,
  resolveAfterSalesStateMeta,
  resolveResolutionModeLabel,
} from "./afterSalesModel";
import { useAfterSalesDrawerActions } from "./useAfterSalesDrawerActions";

const TONE_TAG_COLOR: Readonly<
  Record<string, "warning" | "processing" | "success" | "error" | "default">
> = {
  orange: "warning",
  blue: "processing",
  green: "success",
  red: "error",
  gray: "default",
};

export interface AfterSalesCaseDrawerProps {
  liveUserId?: string;
  merchantId?: string;
  detail: MerchantAfterSalesDetail;
  storefront: MerchantStorefrontView | null | undefined;
  canReview: boolean;
  canRefundRequest: boolean;
  onChanged?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

/** 商家端售后工单详情与处置抽屉（Ant Design v6 Drawer + Descriptions + Image.PreviewGroup + Timeline + Form） */
export function AfterSalesCaseDrawer({
  liveUserId,
  merchantId,
  detail,
  storefront,
  canReview,
  canRefundRequest,
  onChanged,
  onNotify,
  onClose,
}: AfterSalesCaseDrawerProps) {
  const [copiedReturnAddr, setCopiedReturnAddr] = useState(false);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const actions = useAfterSalesDrawerActions({
    liveUserId,
    merchantId,
    detail,
    canReview,
    canRefundRequest,
    onChanged,
    onNotify,
  });

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const returnAddressSummary = useMemo(
    () => formatReturnAddressSummary(storefront),
    [storefront],
  );

  const handleCopyReturnAddress = async () => {
    if (!returnAddressSummary) return;
    const ok = await copyTextToClipboard(returnAddressSummary);
    if (ok) {
      setCopiedReturnAddr(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(
        () => setCopiedReturnAddr(false),
        1500,
      );
      onNotify("本店退货收件地址已复制", "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  const meta = resolveAfterSalesStateMeta(detail.state);
  const busy = actions.busyAction !== null;
  const isAmountBased = isAmountBasedResolutionMode(detail.resolutionMode);
  const counterTotalCents = Object.values(
    detail.counterLineAmountsCents ?? {},
  ).reduce((sum, val) => sum + Number(val ?? 0), 0);

  const requestClose = () => {
    if (busy) return;
    if (actions.dirty && !dirtyConfirmOpen) {
      setDirtyConfirmOpen(true);
      return;
    }
    setDirtyConfirmOpen(false);
    onClose();
  };

  return (
    <Drawer
      open
      size="large"
      destroyOnHidden
      onClose={requestClose}
      title={
        <div>
          <div className="text-base font-semibold text-ink-primary">
            售后工单详情
          </div>
          <div className="text-caption font-normal text-ink-muted">
            #{shortCode(detail.id)} · {meta.label}
          </div>
        </div>
      }
      footer={
        <div className="flex items-center justify-end">
          <Button disabled={busy} onClick={requestClose}>
            关闭
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {actions.dirty && dirtyConfirmOpen && (
          <Alert
            type="warning"
            showIcon
            title={
              detail.state === "RETURN_IN_TRANSIT"
                ? "当前修改的退货验收记录尚未提交，确认放弃已填写内容吗？"
                : "当前填写的审核说明尚未提交，确认放弃已填写内容吗？"
            }
            action={
              <Space size={6}>
                <Button size="small" onClick={() => setDirtyConfirmOpen(false)}>
                  继续处理
                </Button>
                <Button
                  size="small"
                  danger
                  onClick={() => {
                    setDirtyConfirmOpen(false);
                    onClose();
                  }}
                >
                  放弃修改
                </Button>
              </Space>
            }
          />
        )}

        <Descriptions
          size="small"
          bordered
          column={1}
          items={[
            {
              key: "orderId",
              label: "关联订单",
              children: <CopyId id={detail.orderId} />,
            },
            {
              key: "buyer",
              label: "申请买家",
              children: detail.buyerDisplay || <CopyId id={detail.ownerId} />,
            },
            {
              key: "type",
              label: "售后类型",
              children: (
                <Space size={6} wrap>
                  <Tag
                    color={detail.type === "RETURN_REFUND" ? "blue" : "default"}
                    className="m-0"
                  >
                    {detail.type === "RETURN_REFUND" ? "退货退款" : "仅退款"}
                  </Tag>
                  {isAmountBased && (
                    <Tag color="gold" className="m-0">
                      {resolveResolutionModeLabel(detail.resolutionMode)}
                    </Tag>
                  )}
                </Space>
              ),
            },
            ...(counterTotalCents > 0
              ? [
                  {
                    key: "counterAmount",
                    label: "商家协商还价",
                    children: (
                      <strong className="text-brand-merchant">
                        {formatMoneyFromCents(counterTotalCents)}
                      </strong>
                    ),
                  },
                ]
              : []),
            ...(detail.assetClaims && detail.assetClaims.length > 0
              ? [
                  {
                    key: "assetClaims",
                    label: "受损子资产明细",
                    children: detail.assetClaims
                      .map(
                        (claim) =>
                          `${claim.assetRef} × ${claim.damagedQty}（${formatMoneyFromCents(claim.agreedAmountCents)}）`,
                      )
                      .join("、"),
                  },
                ]
              : []),
            {
              key: "lines",
              label: "涉及商品",
              children: detail.orderLinesSummary,
            },
            {
              key: "refundAmount",
              label: "申请退款金额",
              children: (
                <strong className="text-brand-merchant">
                  {formatMoneyFromCents(detail.totalRefundCents)}
                  {detail.freightCents > 0
                    ? `（含运费 ${formatMoneyFromCents(detail.freightCents)}）`
                    : ""}
                </strong>
              ),
            },
            {
              key: "state",
              label: "当前状态",
              children: (
                <Tag
                  color={TONE_TAG_COLOR[meta.tone] ?? "default"}
                  className="m-0"
                >
                  {meta.label}
                </Tag>
              ),
            },
          ]}
        />

        <AfterSalesEvidenceGallery
          reason={detail.reason}
          evidenceIds={detail.evidenceIds}
        />

        {detail.type === "RETURN_REFUND" && returnAddressSummary && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas-subtle p-3">
            <div className="space-y-0.5">
              <div className="text-caption text-ink-muted">
                本店默认退货收件地址
              </div>
              <div className="text-dense font-medium text-ink-primary">
                {returnAddressSummary}
              </div>
            </div>
            <Button
              size="small"
              icon={<CopyOutlined />}
              onClick={() => void handleCopyReturnAddress()}
            >
              {copiedReturnAddr ? "已复制地址" : "复制退货地址"}
            </Button>
          </div>
        )}

        {(detail.returnCarrier || detail.returnTracking) && (
          <div className="space-y-1.5">
            <div className="text-console font-semibold text-ink-primary">
              买家退货物流单号
            </div>
            <div className="rounded-lg border border-line bg-canvas-subtle px-3.5 py-2.5 text-dense font-semibold text-ink-primary">
              {detail.returnCarrier} · {detail.returnTracking}
            </div>
          </div>
        )}

        <AfterSalesActionForms
          detail={detail}
          canReview={canReview}
          canRefundRequest={canRefundRequest}
          reviewNote={actions.reviewNote}
          inspectNote={actions.inspectNote}
          counterAmountsYuan={actions.counterAmountsYuan}
          busyAction={actions.busyAction}
          onReviewNoteChange={actions.setReviewNote}
          onInspectNoteChange={actions.setInspectNote}
          onCounterLineAmountYuanChange={actions.setCounterLineAmountYuan}
          onClearError={() => actions.setError("")}
          onReview={(approve, alsoRequestRefund) =>
            void actions.handleReview(approve, alsoRequestRefund)
          }
          onCounterOffer={() => void actions.handleCounterOffer()}
          onInspect={(decision) => void actions.handleInspect(decision)}
          onRefundRequest={() => void actions.handleRefundRequest()}
        />

        {actions.error && <Alert type="error" showIcon title={actions.error} />}

        {detail.timeline.length > 0 && (
          <div className="space-y-2.5">
            <div className="text-console font-semibold text-ink-primary">
              处理进度时间线
            </div>
            <div className="rounded-lg border border-line bg-canvas-subtle px-4 pt-4 pb-1">
              <Timeline
                items={detail.timeline.map((entry, idx) => {
                  const { actorLabel, actionLabel } =
                    resolveAfterSalesTimelineLabel(
                      entry.actorRole,
                      entry.action,
                      "merchant",
                      STATE_META[entry.targetState]?.label ?? "状态更新",
                    );
                  return {
                    key: `${entry.occurredAt}-${idx}`,
                    color:
                      idx === detail.timeline.length - 1 ? "orange" : "gray",
                    content: (
                      <div className="space-y-0.5 text-dense">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong className="text-ink-primary">
                            [{actorLabel}] {actionLabel}
                          </strong>
                          <span className="text-caption text-ink-muted">
                            {formatShanghaiDateTime(entry.occurredAt, true)}
                          </span>
                        </div>
                        {entry.note && (
                          <div className="text-caption text-ink-secondary">
                            {formatTimelineNote(entry.note, entry.action)}
                          </div>
                        )}
                      </div>
                    ),
                  };
                })}
              />
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
