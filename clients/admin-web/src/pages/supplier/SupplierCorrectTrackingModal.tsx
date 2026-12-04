import type { FormEvent, RefObject } from "react";
import { Icon, shortCode } from "../../components/ui";
import { CARRIER_PRESETS, type CorrectModalState } from "./supplierPortalModel";

export function SupplierCorrectTrackingModal({
  modalRef,
  correctState,
  correctDirty,
  busy,
  modalError,
  onPatch,
  onRequestClose,
  onDiscardClose,
  onSubmit,
}: {
  modalRef: RefObject<HTMLDivElement | null>;
  correctState: CorrectModalState;
  correctDirty: boolean;
  busy: boolean;
  modalError: string;
  onPatch: (patch: Partial<CorrectModalState>) => void;
  onRequestClose: () => void;
  onDiscardClose: () => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const correctModal = correctState.item;
  if (!correctModal) return null;

  return (
    <div
      className="qianniu-modal-backdrop"
      onClick={onRequestClose}
      role="dialog"
      aria-modal="true"
      aria-label="更正物流单号"
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="qianniu-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="qianniu-modal-head">
          <div>
            <h2>更正物流单号 · #{shortCode(correctModal.id)}</h2>
            <p>签收前可更正 1 次</p>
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
        {correctDirty && correctState.dirtyConfirm && (
          <div
            className="overlay-dirty-confirm supplier-dirty-confirm"
            role="alert"
          >
            <div className="overlay-dirty-confirm-text">
              <Icon name="alert" size={16} />
              <span>单号更正信息尚未保存，确认放弃已填写内容吗？</span>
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
            <div className="quick-pill-bar">
              {CARRIER_PRESETS.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`quick-pill ${
                    correctState.carrier === item ? "is-active" : ""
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
                  value={correctState.carrier}
                  onChange={(e) => onPatch({ carrier: e.target.value })}
                  required
                />
              </label>
              <label className="supplier-form-field">
                <span>
                  新运单号 <em>*</em>
                </span>
                <input
                  value={correctState.trackingNo}
                  data-autofocus="true"
                  onChange={(e) => onPatch({ trackingNo: e.target.value })}
                  required
                />
              </label>
              <label className="supplier-form-field supplier-field-span-2">
                <span>
                  更正说明 <em>*</em>
                </span>
                <textarea
                  className="merchant-textarea"
                  rows={2}
                  value={correctState.reason}
                  onChange={(e) => onPatch({ reason: e.target.value })}
                  placeholder="例如：面单重打更换运单号"
                  required
                />
              </label>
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
              {busy ? "提交中…" : "确认更正单号"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
