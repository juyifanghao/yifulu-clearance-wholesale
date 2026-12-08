import { Icon, shortCode } from "../../../components/ui";
import { formatMoneyFromCents } from "../../../domain/money";
import type { MerchantAfterSalesDetail } from "../api/merchantAfterSalesApi";
import {
  INSPECT_PRESETS,
  REJECT_PRESETS,
  getApprovePresets,
  type AfterSalesInspectDecision,
} from "./afterSalesModel";

export interface AfterSalesActionFormsProps {
  detail: MerchantAfterSalesDetail;
  canReview: boolean;
  canRefundRequest: boolean;
  reviewNote: string;
  inspectNote: string;
  busyAction: string | null;
  onReviewNoteChange: (note: string) => void;
  onInspectNoteChange: (note: string) => void;
  onClearError: () => void;
  onReview: (approve: boolean, alsoRequestRefund: boolean) => void;
  onInspect: (decision: AfterSalesInspectDecision) => void;
  onRefundRequest: () => void;
}

/** 商家售后抽屉按工单状态渲染的处置表单与只读提示块 */
export function AfterSalesActionForms({
  detail,
  canReview,
  canRefundRequest,
  reviewNote,
  inspectNote,
  busyAction,
  onReviewNoteChange,
  onInspectNoteChange,
  onClearError,
  onReview,
  onInspect,
  onRefundRequest,
}: AfterSalesActionFormsProps) {
  const approvePresets = getApprovePresets(detail.type);

  return (
    <>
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
                    onClearError();
                    onReviewNoteChange(preset);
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
                    onClearError();
                    onReviewNoteChange(preset);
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
                onClearError();
                onReviewNoteChange(e.target.value);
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
              onClick={() => onReview(false, false)}
            >
              {busyAction === "reject" ? "提交中…" : "驳回售后申请"}
            </button>

            {detail.type === "REFUND_ONLY" && canRefundRequest ? (
              <button
                type="button"
                className="supplier-primary-button"
                disabled={!canReview || busyAction !== null}
                onClick={() => onReview(true, true)}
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
                onClick={() => onReview(true, false)}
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
                onClick={() => onInspectNoteChange(preset)}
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
              onChange={(e) => onInspectNoteChange(e.target.value)}
              placeholder="记录退回商品数量、外观与包装完好情况"
              aria-label="退货验货记录"
            />
          </label>
          <div className="merchant-action-pair">
            <button
              type="button"
              className="supplier-outline-button"
              disabled={!canReview || busyAction !== null}
              onClick={() => onInspect("accept")}
            >
              {busyAction === "inspect" ? "提交中…" : "仅确认验货通过"}
            </button>
            <button
              type="button"
              className="supplier-outline-button"
              disabled={!canReview || busyAction !== null}
              onClick={() => onInspect("reject")}
            >
              拒收并记录原因
            </button>
            {canRefundRequest && (
              <button
                type="button"
                className="supplier-primary-button"
                disabled={!canReview || busyAction !== null}
                onClick={() => onInspect("acceptAndRefund")}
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
            title={canRefundRequest ? undefined : "当前岗位无发起退款申请权限"}
            onClick={onRefundRequest}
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
    </>
  );
}
