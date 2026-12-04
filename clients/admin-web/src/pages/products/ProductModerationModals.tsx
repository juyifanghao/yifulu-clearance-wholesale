import { useState, type FormEvent } from "react";
import { ModalDialog, PresetReasonPills } from "../../components/Overlays";
import { Icon, formatCategory, modeLabel } from "../../components/ui";
import { api } from "../../services/api";
import type { Product, ToastMessage } from "../../types";
import { REJECT_PRESETS, SUSPEND_PRESETS } from "./productHelpers";

export type ProductActionModalState =
  | { kind: "reject"; product: Product }
  | { kind: "suspend"; product: Product }
  | { kind: "batchSuspend" }
  | null;

export function ProductRejectModal({
  product,
  onClose,
  onProductUpdated,
  onNotify,
}: {
  product: Product;
  onClose: () => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submitRejectListing = async (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) {
      setError("请填写明确的商品驳回修改意见");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const updated = await api.rejectListing(product, reason);
      onProductUpdated?.(updated);
      onNotify?.("商品已驳回，修改意见已同步商家", "info");
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "商品驳回操作失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open
      title={`驳回商品审核 · ${product.title}`}
      subtitle={`${product.merchantName} · ${modeLabel[product.mode]} · ${formatCategory(product.category)}`}
      dirty={Boolean(reason.trim())}
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={submitRejectListing}>
        <PresetReasonPills
          options={REJECT_PRESETS}
          value={reason}
          onSelect={setReason}
          label="点击常用意见快速填入："
        />
        <label className="form-field mt-10">
          <span>
            驳回修改意见 <em>*</em>
          </span>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="请说明需补充的图片、成色说明或价格调整原因"
          />
        </label>
        {error && (
          <div className="form-error">
            <Icon name="alert" size={15} />
            <span>{error}</span>
          </div>
        )}
        <div className="modal-form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-danger" disabled={busy}>
            {busy ? "提交中…" : "确认驳回商品"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

export function ProductSuspendModal({
  product,
  onClose,
  onProductUpdated,
  onNotify,
}: {
  product: Product;
  onClose: () => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submitSuspendListing = async (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) {
      setError("请填写商品下架原因");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const updated = await api.suspendListingWithReason(product, reason);
      onProductUpdated?.(updated);
      onNotify?.("商品已执行下架", "info");
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "商品下架操作失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open
      title={`强制下架商品 · ${product.title}`}
      subtitle={product.merchantName}
      dirty={Boolean(reason.trim())}
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={submitSuspendListing}>
        <PresetReasonPills
          options={SUSPEND_PRESETS}
          value={reason}
          onSelect={setReason}
          label="常用下架原因："
        />
        <label className="form-field mt-10">
          <span>
            下架原因说明 <em>*</em>
          </span>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="请填写商品下架整改原因"
          />
        </label>
        {error && (
          <div className="form-error">
            <Icon name="alert" size={15} />
            <span>{error}</span>
          </div>
        )}
        <div className="modal-form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-danger" disabled={busy}>
            {busy ? "提交中…" : "确认执行下架"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

export function ProductBatchSuspendModal({
  isPlatform,
  count,
  busy,
  onSubmit,
  onClose,
}: {
  isPlatform: boolean;
  count: number;
  busy: boolean;
  onSubmit: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (count === 0) return;
    const trimmed = reason.trim();
    if (isPlatform && !trimmed) {
      setError("请填写批量下架原因");
      return;
    }
    setError("");
    await onSubmit(trimmed);
  };

  return (
    <ModalDialog
      open
      title={`批量下架已选商品（${count} 款）`}
      dirty={Boolean(reason.trim())}
      busy={busy}
      onClose={() => !busy && onClose()}
    >
      <form onSubmit={handleSubmit}>
        {isPlatform ? (
          <>
            <PresetReasonPills
              options={SUSPEND_PRESETS}
              value={reason}
              onSelect={setReason}
              label="常用下架原因："
            />
            <label className="form-field mt-10">
              <span>
                批量下架原因 <em>*</em>
              </span>
              <textarea
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="该原因将同步记录至每款被下架商品的审核记录中"
              />
            </label>
          </>
        ) : (
          <p className="muted-paragraph">
            确认将已勾选的 {count} 款在售商品统一下架？
          </p>
        )}
        {error && (
          <div className="form-error">
            <Icon name="alert" size={15} />
            <span>{error}</span>
          </div>
        )}
        <div className="modal-form-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button type="submit" className="btn btn-danger" disabled={busy}>
            {busy ? "批量处理中…" : "确认批量下架"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
