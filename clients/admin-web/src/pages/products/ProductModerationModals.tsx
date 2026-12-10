import { useState, type FormEvent } from "react";
import { Alert, Button, Input, Modal, Space, Tag } from "antd";
import { useModerateListingMutation } from "../../queries/platform/platformCatalogQueries";
import type { Product, ToastMessage } from "../../types";
import { formatCategory, modeLabel } from "../../utils/format";
import { REJECT_PRESETS, SUSPEND_PRESETS } from "./productHelpers";

export type ProductActionModalState =
  | { kind: "reject"; product: Product }
  | { kind: "suspend"; product: Product }
  | { kind: "batchSuspend" }
  | null;

export function ProductRejectModal({
  product,
  liveUserId,
  onClose,
  onProductUpdated,
  onNotify,
}: {
  product: Product;
  liveUserId?: string;
  onClose: () => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  const rejectMutation = useModerateListingMutation(liveUserId, {
    onSuccess: (updated) => {
      onProductUpdated?.(updated);
      onNotify?.("商品已驳回，修改意见已同步商家", "info");
      onClose();
    },
    onError: (cause) => {
      setError(
        cause instanceof Error ? cause.message : "商品驳回操作失败",
      );
    },
  });

  const submitRejectListing = (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) {
      setError("请填写明确的商品驳回修改意见");
      return;
    }
    setError("");
    rejectMutation.submit({
      product,
      status: "REJECTED",
      reason: reason.trim(),
      surface: "platform",
    });
  };

  return (
    <Modal
      open
      title={`驳回商品审核 · ${product.title}`}
      onCancel={() => !rejectMutation.isPending && onClose()}
      footer={null}
      destroyOnHidden
    >
      <form className="space-y-4" onSubmit={submitRejectListing}>
        <div className="text-dense text-ink-muted">
          {product.merchantName} · {modeLabel[product.mode]} ·{" "}
          {formatCategory(product.category)}
        </div>

        <div className="space-y-2">
          <div className="text-dense text-ink-muted">
            点击常用意见快速填入：
          </div>
          <Space size={[6, 6]} wrap>
            {REJECT_PRESETS.map((preset) => (
              <Tag
                key={preset}
                color={reason.trim() === preset ? "blue" : "default"}
                className="m-0 cursor-pointer"
                onClick={() => setReason(preset)}
              >
                {preset}
              </Tag>
            ))}
          </Space>
          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              驳回修改意见 <span className="text-status-danger">*</span>
            </div>
            <Input.TextArea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="请说明需补充的图片、成色说明或价格调整原因"
            />
          </div>
        </div>

        {error && <Alert type="error" showIcon title={error} />}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button disabled={rejectMutation.isPending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            danger
            htmlType="submit"
            loading={rejectMutation.isPending}
          >
            确认驳回商品
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ProductSuspendModal({
  product,
  liveUserId,
  onClose,
  onProductUpdated,
  onNotify,
}: {
  product: Product;
  liveUserId?: string;
  onClose: () => void;
  onProductUpdated?: (product: Product) => void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  const suspendMutation = useModerateListingMutation(liveUserId, {
    onSuccess: (updated) => {
      onProductUpdated?.(updated);
      onNotify?.("商品已执行下架", "info");
      onClose();
    },
    onError: (cause) => {
      setError(
        cause instanceof Error ? cause.message : "商品下架操作失败",
      );
    },
  });

  const submitSuspendListing = (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) {
      setError("请填写商品下架原因");
      return;
    }
    setError("");
    suspendMutation.submit({
      product,
      status: "SUSPENDED",
      reason: reason.trim(),
      surface: "platform",
    });
  };

  return (
    <Modal
      open
      title={`强制下架商品 · ${product.title}`}
      onCancel={() => !suspendMutation.isPending && onClose()}
      footer={null}
      destroyOnHidden
    >
      <form className="space-y-4" onSubmit={submitSuspendListing}>
        <div className="text-dense text-ink-muted">{product.merchantName}</div>

        <div className="space-y-2">
          <div className="text-dense text-ink-muted">常用下架原因：</div>
          <Space size={[6, 6]} wrap>
            {SUSPEND_PRESETS.map((preset) => (
              <Tag
                key={preset}
                color={reason.trim() === preset ? "blue" : "default"}
                className="m-0 cursor-pointer"
                onClick={() => setReason(preset)}
              >
                {preset}
              </Tag>
            ))}
          </Space>
          <div>
            <div className="mb-1 text-console font-medium text-ink-primary">
              下架原因说明 <span className="text-status-danger">*</span>
            </div>
            <Input.TextArea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="请填写商品下架整改原因"
            />
          </div>
        </div>

        {error && <Alert type="error" showIcon title={error} />}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button disabled={suspendMutation.isPending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            danger
            htmlType="submit"
            loading={suspendMutation.isPending}
          >
            确认执行下架
          </Button>
        </div>
      </form>
    </Modal>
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
  onSubmit: (reason: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (count === 0) return;
    const trimmed = reason.trim();
    if (isPlatform && !trimmed) {
      setError("请填写批量下架原因");
      return;
    }
    setError("");
    void onSubmit(trimmed);
  };

  return (
    <Modal
      open
      title={`批量下架已选商品（${count} 款）`}
      onCancel={() => !busy && onClose()}
      footer={null}
      destroyOnHidden
    >
      <form className="space-y-4" onSubmit={handleSubmit}>
        {isPlatform ? (
          <div className="space-y-2">
            <div className="text-dense text-ink-muted">常用下架原因：</div>
            <Space size={[6, 6]} wrap>
              {SUSPEND_PRESETS.map((preset) => (
                <Tag
                  key={preset}
                  color={reason.trim() === preset ? "blue" : "default"}
                  className="m-0 cursor-pointer"
                  onClick={() => setReason(preset)}
                >
                  {preset}
                </Tag>
              ))}
            </Space>
            <div>
              <div className="mb-1 text-console font-medium text-ink-primary">
                批量下架原因 <span className="text-status-danger">*</span>
              </div>
              <Input.TextArea
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="该原因将同步记录至每款被下架商品的审核记录中"
              />
            </div>
          </div>
        ) : (
          <p className="m-0 text-console text-ink-secondary">
            确认将已勾选的 {count} 款在售商品统一下架？
          </p>
        )}

        {error && <Alert type="error" showIcon title={error} />}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="primary" danger htmlType="submit" loading={busy}>
            确认批量下架
          </Button>
        </div>
      </form>
    </Modal>
  );
}
