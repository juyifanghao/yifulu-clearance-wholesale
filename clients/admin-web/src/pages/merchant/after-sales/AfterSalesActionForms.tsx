import { Alert, Button, Form, Input, Space, Tag } from "antd";
import { formatMoneyFromCents } from "../../../domain/money";
import type { MerchantAfterSalesDetail } from "../../../queries/merchantQueries";
import { shortCode } from "../../../utils/format";
import {
  INSPECT_PRESETS,
  REJECT_PRESETS,
  getApprovePresets,
  isAmountBasedResolutionMode,
  type AfterSalesInspectDecision,
} from "./afterSalesModel";

export interface AfterSalesActionFormsProps {
  detail: MerchantAfterSalesDetail;
  canReview: boolean;
  canRefundRequest: boolean;
  reviewNote: string;
  inspectNote: string;
  counterAmountsYuan?: Record<string, string>;
  busyAction: string | null;
  onReviewNoteChange: (note: string) => void;
  onInspectNoteChange: (note: string) => void;
  onCounterLineAmountYuanChange?: (lineId: string, value: string) => void;
  onClearError: () => void;
  onReview: (approve: boolean, alsoRequestRefund: boolean) => void;
  onCounterOffer?: () => void;
  onInspect: (decision: AfterSalesInspectDecision) => void;
  onRefundRequest: () => void;
}

/** 商家售后抽屉按工单状态渲染的处置表单与只读提示块（Ant Design v6 Form / Tag / Alert） */
export function AfterSalesActionForms({
  detail,
  canReview,
  canRefundRequest,
  reviewNote,
  inspectNote,
  counterAmountsYuan = {},
  busyAction,
  onReviewNoteChange,
  onInspectNoteChange,
  onCounterLineAmountYuanChange,
  onClearError,
  onReview,
  onCounterOffer,
  onInspect,
  onRefundRequest,
}: AfterSalesActionFormsProps) {
  const approvePresets = getApprovePresets(detail.type);
  const isAmountBased = isAmountBasedResolutionMode(detail.resolutionMode);
  const counterTotalCents = Object.values(
    detail.counterLineAmountsCents ?? {},
  ).reduce((sum, val) => sum + Number(val ?? 0), 0);

  return (
    <div className="space-y-3">
      {detail.state === "APPLIED" && (
        <Form
          layout="vertical"
          component="div"
          className="space-y-3 rounded-lg border border-line bg-surface p-3.5"
        >
          <div className="text-console font-semibold text-ink-primary">
            商家初审处理
          </div>

          <div className="space-y-1.5">
            <div className="text-caption text-ink-muted">同意常用语：</div>
            <Space size={[6, 6]} wrap>
              {approvePresets.map((preset) => (
                <Tag
                  key={preset}
                  color={reviewNote === preset ? "orange" : "default"}
                  className="m-0 cursor-pointer select-none"
                  onClick={() => {
                    onClearError();
                    onReviewNoteChange(preset);
                  }}
                >
                  {preset}
                </Tag>
              ))}
            </Space>
          </div>

          <div className="space-y-1.5">
            <div className="text-caption text-ink-muted">驳回常用原因：</div>
            <Space size={[6, 6]} wrap>
              {REJECT_PRESETS.map((preset) => (
                <Tag
                  key={preset}
                  color={reviewNote === preset ? "error" : "default"}
                  className="m-0 cursor-pointer select-none"
                  onClick={() => {
                    onClearError();
                    onReviewNoteChange(preset);
                  }}
                >
                  {preset}
                </Tag>
              ))}
            </Space>
          </div>

          <Form.Item
            label="处理说明 / 驳回原因（驳回必填，买家可见）"
            className="mb-0"
          >
            <Input.TextArea
              rows={3}
              maxLength={1000}
              value={reviewNote}
              onChange={(e) => {
                onClearError();
                onReviewNoteChange(e.target.value);
              }}
              placeholder="点选上方快捷原因，或手动填写处理说明（驳回时必须填写原因）"
              aria-label="售后审核意见"
            />
          </Form.Item>

          {isAmountBased && onCounterOffer && (
            <div className="space-y-2 rounded-lg border border-line bg-canvas-subtle p-3">
              <div className="text-dense font-semibold text-ink-primary">
                定额协商还价（可选，须低于原申请总额 {formatMoneyFromCents(detail.totalRefundCents)}）
              </div>
              {Object.entries(detail.lineCents ?? {}).map(([lineId, origCents]) => {
                const lineTitle =
                  detail.lineTitles?.[lineId]?.trim() ||
                  `商品行 #${shortCode(lineId, 6)}`;
                return (
                  <div
                    key={lineId}
                    className="flex items-center justify-between gap-2 text-dense"
                  >
                    <div className="min-w-0 flex-1">
                      <div
                        className="truncate font-medium text-ink-primary"
                        title={lineTitle}
                      >
                        {lineTitle}
                      </div>
                      <div className="text-caption text-ink-secondary">
                        原申请 {formatMoneyFromCents(origCents)}
                      </div>
                    </div>
                    <Input
                      value={counterAmountsYuan[lineId] ?? ""}
                      onChange={(e) => {
                        onClearError();
                        onCounterLineAmountYuanChange?.(lineId, e.target.value);
                      }}
                      prefix="¥"
                      placeholder="还价金额（元）"
                      className="shrink-0"
                      style={{ width: 160 }}
                      aria-label={`协商还价金额 ${lineTitle}`}
                    />
                  </div>
                );
              })}
              <Button
                loading={busyAction === "counter-offer"}
                disabled={!canReview || busyAction !== null}
                onClick={onCounterOffer}
              >
                {busyAction === "counter-offer" ? "发送中…" : "发起协商还价"}
              </Button>
            </div>
          )}

          <Space wrap>
            <Button
              danger
              loading={busyAction === "reject"}
              disabled={!canReview || busyAction !== null}
              onClick={() => onReview(false, false)}
            >
              {busyAction === "reject" ? "提交中…" : "驳回售后申请"}
            </Button>

            {detail.type === "REFUND_ONLY" && canRefundRequest ? (
              <Button
                type="primary"
                loading={busyAction === "approve-refund"}
                disabled={!canReview || busyAction !== null}
                onClick={() => onReview(true, true)}
              >
                {busyAction === "approve-refund"
                  ? "处理中…"
                  : "同意并立即退款"}
              </Button>
            ) : (
              <Button
                type="primary"
                loading={busyAction === "approve"}
                disabled={!canReview || busyAction !== null}
                onClick={() => onReview(true, false)}
              >
                {busyAction === "approve"
                  ? "提交中…"
                  : detail.type === "RETURN_REFUND"
                    ? "同意退货申请"
                    : "同意退款"}
              </Button>
            )}
          </Space>
        </Form>
      )}

      {detail.state === "COUNTER_OFFERED" && (
        <Alert
          type="info"
          showIcon
          title={`已向买家发出协商还价方案（${formatMoneyFromCents(counterTotalCents)}），等待买家确认接受或拒绝。`}
        />
      )}

      {detail.state === "RETURN_REQUIRED" && (
        <Alert
          type="info"
          showIcon
          title="待买家寄回退货商品，买家录入退货物流单号后即可在此执行拆箱验货。"
        />
      )}

      {detail.state === "RETURN_IN_TRANSIT" && (
        <Form
          layout="vertical"
          component="div"
          className="space-y-3 rounded-lg border border-line bg-surface p-3.5"
        >
          <div className="text-console font-semibold text-ink-primary">
            退货拆箱验货
          </div>

          <Space size={[6, 6]} wrap>
            {INSPECT_PRESETS.map((preset) => (
              <Tag
                key={preset}
                color={inspectNote === preset ? "orange" : "default"}
                className="m-0 cursor-pointer select-none"
                onClick={() => {
                  onClearError();
                  onInspectNoteChange(preset);
                }}
              >
                {preset}
              </Tag>
            ))}
          </Space>

          <Form.Item label="实物验收记录" required className="mb-0">
            <Input.TextArea
              rows={2}
              maxLength={1000}
              value={inspectNote}
              onChange={(e) => {
                onClearError();
                onInspectNoteChange(e.target.value);
              }}
              placeholder="记录退回商品数量、外观与包装完好情况"
              aria-label="退货验货记录"
            />
          </Form.Item>

          <Space wrap>
            <Button
              loading={busyAction === "inspect-accept"}
              disabled={!canReview || busyAction !== null}
              onClick={() => onInspect("accept")}
            >
              {busyAction === "inspect-accept" ? "提交中…" : "仅确认验货通过"}
            </Button>
            <Button
              danger
              loading={busyAction === "inspect-reject"}
              disabled={!canReview || busyAction !== null}
              onClick={() => onInspect("reject")}
            >
              {busyAction === "inspect-reject" ? "提交中…" : "拒收并记录原因"}
            </Button>
            {canRefundRequest && (
              <Button
                type="primary"
                loading={busyAction === "inspect-refund"}
                disabled={!canReview || busyAction !== null}
                onClick={() => onInspect("acceptAndRefund")}
              >
                {busyAction === "inspect-refund"
                  ? "处理中…"
                  : "验货通过并立即退款"}
              </Button>
            )}
          </Space>
        </Form>
      )}

      {detail.state === "APPROVED" && (
        <div className="space-y-3 rounded-lg border border-line bg-surface p-3.5">
          <div className="text-console font-semibold text-ink-primary">
            发起退款单
          </div>
          <Alert
            type="warning"
            showIcon
            title={`应退金额 ${formatMoneyFromCents(detail.totalRefundCents)}，确认后提交平台财务执行打款。`}
          />
          <Button
            type="primary"
            loading={busyAction === "refund"}
            disabled={!canRefundRequest || busyAction !== null}
            title={canRefundRequest ? undefined : "当前岗位无发起退款申请权限"}
            onClick={onRefundRequest}
          >
            {busyAction === "refund" ? "提交中…" : "立即发起退款"}
          </Button>
        </div>
      )}

      {detail.state === "DISPUTED" && (
        <Alert
          type="warning"
          showIcon
          title="买家已申请平台介入，平台客服仲裁处理中。"
        />
      )}

      {(detail.state === "REFUNDING" || detail.state === "REFUNDED") && (
        <Alert
          type={detail.state === "REFUNDED" ? "success" : "info"}
          showIcon
          title={`${
            detail.refundId ? `退款单 #${shortCode(detail.refundId)} · ` : ""
          }${
            detail.state === "REFUNDED"
              ? "款项已原路退回，售后已完结。"
              : "已提交财务执行退款。"
          }`}
        />
      )}
    </div>
  );
}
