import type { FormEvent, RefObject } from "react";
import { Icon, shortCode } from "../../components/ui";
import { api } from "../../services/api";
import type { FulfillmentDispatchItem, HealthStatus } from "../../types";
import { WaybillPreviewCard } from "../merchant/shared";
import { CARRIER_PRESETS, type ShipModalState } from "./supplierPortalModel";

export function SupplierShipModal({
  modalRef,
  shipState,
  shipDirty,
  busy,
  modalError,
  copiedId,
  health,
  onPatch,
  onToggleSplitLines,
  onLineQtyChange,
  onCopyAddress,
  onIssueWaybill,
  onRequestClose,
  onDiscardClose,
  onSubmit,
}: {
  modalRef: RefObject<HTMLDivElement | null>;
  shipState: ShipModalState;
  shipDirty: boolean;
  busy: boolean;
  modalError: string;
  copiedId: string | null;
  health: HealthStatus | null;
  onPatch: (patch: Partial<ShipModalState>) => void;
  onToggleSplitLines: () => void;
  onLineQtyChange: (lineId: string, value: string) => void;
  onCopyAddress: (d: FulfillmentDispatchItem) => void;
  onIssueWaybill: () => void;
  onRequestClose: () => void;
  onDiscardClose: () => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const shipModal = shipState.item;
  if (!shipModal) return null;

  const remainingTotal = shipModal.lines.reduce(
    (sum, line) => sum + (shipModal.shippableQty?.[line.lineId] ?? 0),
    0,
  );

  return (
    <div
      className="qianniu-modal-backdrop"
      onClick={onRequestClose}
      role="dialog"
      aria-modal="true"
      aria-label="代发录单发货"
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="qianniu-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="qianniu-modal-head">
          <div>
            <h2>代发录单发货 · #{shortCode(shipModal.id)}</h2>
            <p>关联订单 #{shortCode(shipModal.orderId)}</p>
          </div>
          <button
            type="button"
            className="supplier-drawer-close"
            disabled={busy}
            onClick={onRequestClose}
            aria-label="关闭弹窗"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        {shipDirty && shipState.dirtyConfirm && (
          <div
            className="overlay-dirty-confirm supplier-dirty-confirm"
            role="alert"
          >
            <div className="overlay-dirty-confirm-text">
              <Icon name="alert" size={16} />
              <span>运单号尚未提交发货，确认关闭并放弃填写内容吗？</span>
            </div>
            <div className="overlay-dirty-confirm-actions">
              <button
                type="button"
                className="supplier-outline-button supplier-btn-xs"
                onClick={() => onPatch({ dirtyConfirm: false })}
              >
                继续填写
              </button>
              <button
                type="button"
                className="supplier-outline-button is-danger-outline supplier-btn-xs"
                onClick={onDiscardClose}
              >
                放弃关闭
              </button>
            </div>
          </div>
        )}
        <form onSubmit={onSubmit}>
          <div className="qianniu-modal-body">
            <div className="portal-receiver-strip">
              <span>
                收件地址：{shipModal.receiver} {shipModal.phone}{" "}
                {shipModal.address}
              </span>
              <button
                type="button"
                className="copy-action-btn"
                onClick={() => onCopyAddress(shipModal)}
              >
                {copiedId === shipModal.id ? "已复制" : "复制收件信息"}
              </button>
            </div>

            <div className="quick-pill-bar">
              {CARRIER_PRESETS.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`quick-pill ${
                    shipState.carrier === item ? "is-active" : ""
                  }`}
                  onClick={() => onPatch({ carrier: item })}
                >
                  {item}
                </button>
              ))}
            </div>

            <div className="quote-field-grid">
              <label className="supplier-form-field">
                <span>
                  快递物流公司 <em>*</em>
                </span>
                <input
                  value={shipState.carrier}
                  onChange={(e) => onPatch({ carrier: e.target.value })}
                  placeholder="选择或输入快递公司"
                  required
                />
              </label>
              <label className="supplier-form-field">
                <span>
                  快递运单号 <em>*</em>
                </span>
                <input
                  value={shipState.trackingNo}
                  data-autofocus="true"
                  onChange={(e) => onPatch({ trackingNo: e.target.value })}
                  placeholder="粘贴或扫码录入运单号"
                  required
                />
              </label>
            </div>

            {api.isLive() && health?.waybillConfigured && (
              <div className="waybill-action-row">
                <span>
                  {health.waybillProvider === "SIMULATOR"
                    ? "模拟电子面单沙箱"
                    : "在线电子面单"}
                </span>
                <button
                  type="button"
                  className="supplier-outline-button supplier-btn-xs"
                  disabled={shipState.waybillBusy || busy}
                  onClick={onIssueWaybill}
                >
                  {shipState.waybillBusy
                    ? "取号中…"
                    : health.waybillProvider === "SIMULATOR"
                      ? "一键获取模拟电子面单"
                      : "一键获取电子面单"}
                </button>
              </div>
            )}
            {shipState.issuedWaybill && (
              <WaybillPreviewCard waybill={shipState.issuedWaybill} />
            )}

            <div className="split-ship-box">
              <div className="split-ship-summary">
                <span>
                  默认整单齐发：共 <b>{remainingTotal}</b> 件待发商品
                </span>
                <button
                  type="button"
                  className="copy-action-btn"
                  onClick={onToggleSplitLines}
                >
                  {shipState.splitLines ? "收起分批明细" : "拆单分批发货"}
                </button>
              </div>
              {shipState.splitLines && (
                <div className="shipment-quantity-list mt-10">
                  {shipModal.lines.map((line) => {
                    const remaining = shipModal.shippableQty?.[line.lineId] ?? 0;
                    return (
                      <label key={line.lineId}>
                        <span>
                          <b>
                            {line.title}
                            {line.supplierSkuCode
                              ? ` (${line.supplierSkuCode})`
                              : ""}
                          </b>
                          <small>
                            已付待核实{" "}
                            {shipModal.pendingAttributionQty?.[line.lineId] ?? 0}{" "}
                            件（可能占未发{" "}
                            {shipModal.pendingUnshippedQty?.[line.lineId] ?? 0}） ·
                            安全可发 {remaining} 件
                          </small>
                        </span>
                        <div className="supplier-suffix-input">
                          <input
                            type="number"
                            min={0}
                            max={remaining}
                            value={shipState.lineQtys[line.lineId] ?? "0"}
                            onChange={(e) =>
                              onLineQtyChange(line.lineId, e.target.value)
                            }
                          />
                          <i>件</i>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {modalError && (
              <div className="supplier-inline-error">
                <Icon name="alert" size={15} />
                {modalError}
              </div>
            )}
          </div>
          <div className="qianniu-modal-foot">
            <button
              type="button"
              className="supplier-outline-button"
              disabled={busy}
              onClick={onRequestClose}
            >
              取消
            </button>
            <button
              type="submit"
              className="supplier-primary-button"
              disabled={busy}
            >
              {busy ? "提交中…" : "确认发货"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
