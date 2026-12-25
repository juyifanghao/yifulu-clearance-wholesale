import { useEffect, useState } from "react";
import { Alert, Button, Input, InputNumber, Modal, Space } from "antd";
import { formatClientError, httpClient } from "../../services/httpClient";
import type { Order, ToastMessage } from "../../types";

const PHONE_RE = /^1[3-9]\d{9}$/;

export function canUpdateOrderShippingAddress(order: Order | null): boolean {
  if (!order) return false;
  if (order.delivery === "自提") return false;
  const raw = (order.state ?? "").toUpperCase();
  if (
    raw === "CANCELLED" ||
    raw === "CLOSED" ||
    raw === "CLOSING" ||
    raw === "COMPLETED" ||
    raw === "PAYMENT_EXCEPTION"
  ) {
    return false;
  }
  const shipped = (order.lines ?? []).reduce(
    (sum, line) => sum + (line.shipped ?? 0),
    0,
  );
  return shipped === 0;
}

export function canExtendOrderPaymentDeadline(order: Order | null): boolean {
  if (!order) return false;
  const raw = (order.state ?? "").toUpperCase();
  return (
    raw === "PENDING_PAYMENT" ||
    raw === "AWAITING_FREIGHT_QUOTE" ||
    raw === "AWAITING_FREIGHT_CONFIRM"
  );
}

export function OrderUpdateAddressModal({
  open,
  order,
  surface,
  onClose,
  onUpdated,
  onNotify,
}: {
  open: boolean;
  order: Order | null;
  surface: "platform" | "merchant";
  onClose: () => void;
  onUpdated: () => Promise<void> | void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [receiver, setReceiver] = useState("");
  const [phone, setPhone] = useState("");
  const [initialPhone, setInitialPhone] = useState("");
  const [address, setAddress] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const isMaskedInitialPhone = initialPhone.includes("*");

  useEffect(() => {
    if (!open || !order) return;
    const rawPhone =
      order.deliveryInfo?.phone && order.deliveryInfo.phone !== "—"
        ? order.deliveryInfo.phone.trim()
        : "";
    setReceiver(order.deliveryInfo?.receiver || order.buyer || "");
    setInitialPhone(rawPhone);
    setPhone(rawPhone.includes("*") ? "" : rawPhone);
    setAddress(
      order.deliveryInfo?.address && order.deliveryInfo.address !== "—"
        ? order.deliveryInfo.address
        : "",
    );
    setReason("");
    setError("");
  }, [open, order]);

  const handleSubmit = async () => {
    if (!order || busy) return;
    const nextReceiver = receiver.trim();
    const nextPhone = phone.trim();
    const nextAddress = address.trim();
    const keepOriginalPhone =
      Boolean(initialPhone) &&
      (nextPhone === "" || (isMaskedInitialPhone && nextPhone === initialPhone));
    if (!nextReceiver) {
      setError("请填写收货人姓名");
      return;
    }
    if (!keepOriginalPhone && !PHONE_RE.test(nextPhone)) {
      setError("请填写有效的 11 位收货人手机号");
      return;
    }
    if (nextAddress.length < 4) {
      setError("请填写完整的收货详细地址");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await httpClient.command(
        "order.updateShippingAddress",
        {
          orderId: order.id,
          receiver: nextReceiver,
          phone: keepOriginalPhone ? undefined : nextPhone,
          address: nextAddress,
          reason: reason.trim() || null,
        },
        { surface },
      );
      await onUpdated();
      onNotify?.("订单收货地址已更新并同步未发货派单", "success");
      onClose();
    } catch (cause) {
      setError(formatClientError(cause, surface, "修改收货地址失败"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open && Boolean(order)}
      destroyOnHidden
      title="修改订单收货地址（发货前）"
      mask={{ closable: !busy }}
      closable={!busy}
      onCancel={() => !busy && onClose()}
      footer={
        <Space>
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            loading={busy}
            onClick={() => void handleSubmit()}
          >
            确认修改地址
          </Button>
        </Space>
      }
    >
      <div className="space-y-3 pt-1">
        <Alert
          type="info"
          showIcon
          title="仅支持未发货的快递订单修改收货信息，修改后将自动同步关联的未发货代发派单并留存审计记录。"
        />
        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            收货人姓名 <em className="not-italic text-status-danger">*</em>
          </span>
          <Input
            value={receiver}
            onChange={(e) => setReceiver(e.target.value)}
            maxLength={60}
            placeholder="请输入收货人姓名"
            aria-label="新收货人姓名"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            收货人手机号{" "}
            {isMaskedInitialPhone ? (
              <span className="font-normal text-ink-muted">
                （留空保留原号码 {initialPhone}）
              </span>
            ) : (
              <em className="not-italic text-status-danger">*</em>
            )}
          </span>
          <Input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            maxLength={20}
            placeholder={
              isMaskedInitialPhone
                ? `留空保留原号码（${initialPhone}），如需更改请输入11位新手机号`
                : "11位手机号"
            }
            aria-label="新收货人手机号"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            收货详细地址 <em className="not-italic text-status-danger">*</em>
          </span>
          <Input.TextArea
            rows={2}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            maxLength={240}
            placeholder="省/市/区及门牌号或仓库卸货口"
            aria-label="新收货详细地址"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            修改原因（选填）
          </span>
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={160}
            placeholder="例如：买家电话要求改发至二期仓库"
            aria-label="地址修改原因"
          />
        </label>
        {error && <Alert type="error" showIcon title={error} />}
      </div>
    </Modal>
  );
}

export function OrderExtendDeadlineModal({
  open,
  order,
  surface,
  onClose,
  onUpdated,
  onNotify,
}: {
  open: boolean;
  order: Order | null;
  surface: "platform" | "merchant";
  onClose: () => void;
  onUpdated: () => Promise<void> | void;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [extendHours, setExtendHours] = useState<number>(24);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !order) return;
    setExtendHours(24);
    setReason("");
    setError("");
  }, [open, order]);

  const handleSubmit = async () => {
    if (!order || busy) return;
    if (!Number.isInteger(extendHours) || extendHours < 1 || extendHours > 168) {
      setError("延长小时数须为 1 ~ 168 之间的整数");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await httpClient.command(
        "order.extendPaymentDeadline",
        {
          orderId: order.id,
          extendHours,
          reason: reason.trim() || null,
        },
        { surface },
      );
      await onUpdated();
      onNotify?.(`付款截止时限已延长 ${extendHours} 小时`, "success");
      onClose();
    } catch (cause) {
      setError(formatClientError(cause, surface, "延长付款时限失败"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open && Boolean(order)}
      destroyOnHidden
      title="延长订单付款截止时限"
      mask={{ closable: !busy }}
      closable={!busy}
      onCancel={() => !busy && onClose()}
      footer={
        <Space>
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            loading={busy}
            onClick={() => void handleSubmit()}
          >
            确认延期 {extendHours} 小时
          </Button>
        </Space>
      }
    >
      <div className="space-y-3 pt-1">
        <Alert
          type="info"
          showIcon
          title="适用于企业客户走对公审批流程、需延长锁库付款截止时间的场景（单次可延长 1~168 小时）。"
        />
        <div className="space-y-1.5">
          <div className="text-dense font-medium text-ink-secondary">
            快捷延长时长
          </div>
          <Space wrap size={6}>
            {[12, 24, 48, 72].map((h) => (
              <Button
                key={h}
                size="small"
                type={extendHours === h ? "primary" : "default"}
                onClick={() => setExtendHours(h)}
              >
                +{h} 小时
              </Button>
            ))}
          </Space>
        </div>
        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            自定义延长小时数（1~168）
          </span>
          <InputNumber
            min={1}
            max={168}
            precision={0}
            value={extendHours}
            onChange={(val) => setExtendHours(Number(val ?? 24))}
            className="w-full"
            aria-label="延长付款小时数"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            延期原因（选填）
          </span>
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={160}
            placeholder="例如：买家财务次日统一公对公打款"
            aria-label="延期付款原因"
          />
        </label>
        {error && <Alert type="error" showIcon title={error} />}
      </div>
    </Modal>
  );
}
