import { useEffect, useRef, useState } from "react";
import { Alert, Button, Form, Input, Modal, Space, Tag } from "antd";
import {
  formatMerchantClientError,
  useSetMerchantSupplierStateMutation,
} from "../../../queries/merchantQueries";
import type { SupplierItem, ToastMessage } from "../../../types";
import {
  STATE_REASON_PRESETS_DISABLE,
  STATE_REASON_PRESETS_ENABLE,
} from "./supplierHelpers";

export interface SupplierStateDrawerProps {
  liveUserId?: string;
  merchantId?: string;
  item: SupplierItem;
  nextState: "ACTIVE" | "DISABLED";
  onLiveSaved?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function SupplierStateDrawer({
  liveUserId,
  merchantId,
  item,
  nextState,
  onLiveSaved,
  onNotify,
  onClose,
}: SupplierStateDrawerProps) {
  const [stateReason, setStateReason] = useState("");
  const [modalError, setModalError] = useState("");
  const mountedRef = useRef(true);

  const effectiveMerchantId = merchantId || item.merchantId || "";
  const setStateMutation = useSetMerchantSupplierStateMutation(
    liveUserId,
    effectiveMerchantId,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const submitStateChange = async () => {
    if (setStateMutation.isPending) return;
    if (!stateReason.trim()) {
      setModalError("请选择或填写状态变更原因");
      return;
    }
    setModalError("");
    try {
      const outcome = await setStateMutation.submitAsync({
        supplierId: item.id,
        state: nextState,
        reason: stateReason.trim(),
      });
      if (!outcome.executed || !mountedRef.current) return;
      await onLiveSaved?.();
      if (!mountedRef.current) return;
      onNotify(
        nextState === "ACTIVE" ? "代发供应商已恢复启用" : "代发供应商已停用",
        "info",
      );
      onClose();
    } catch (cause) {
      if (mountedRef.current) {
        setModalError(
          formatMerchantClientError(cause, "变更供应商状态失败"),
        );
      }
    }
  };

  const presets =
    nextState === "ACTIVE"
      ? STATE_REASON_PRESETS_ENABLE
      : STATE_REASON_PRESETS_DISABLE;

  return (
    <Modal
      open
      width={520}
      destroyOnHidden
      mask={{ closable: !setStateMutation.isPending }}
      closable={!setStateMutation.isPending}
      title={`${nextState === "ACTIVE" ? "恢复启用代发供应商" : "停用代发供应商"} · ${item.name}`}
      onCancel={() => !setStateMutation.isPending && onClose()}
      footer={
        <Space>
          <Button disabled={setStateMutation.isPending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            danger={nextState === "DISABLED"}
            loading={setStateMutation.isPending}
            onClick={() => void submitStateChange()}
          >
            {setStateMutation.isPending ? "提交中…" : "确认变更状态"}
          </Button>
        </Space>
      }
    >
      <Form layout="vertical" component="div" className="space-y-3 pt-1">
        <Space size={[6, 6]} wrap>
          {presets.map((preset) => (
            <Tag
              key={preset}
              color={stateReason === preset ? "orange" : "default"}
              className="m-0 cursor-pointer select-none"
              onClick={() => {
                setModalError("");
                setStateReason(preset);
              }}
            >
              {preset}
            </Tag>
          ))}
        </Space>

        <Form.Item label="状态变更说明" required className="mb-0">
          <Input.TextArea
            rows={3}
            value={stateReason}
            onChange={(e) => {
              setModalError("");
              setStateReason(e.target.value);
            }}
            placeholder="点选上方常用原因或填写备注说明"
            aria-label="状态变更说明"
          />
        </Form.Item>

        {modalError && <Alert type="error" showIcon title={modalError} />}
      </Form>
    </Modal>
  );
}
