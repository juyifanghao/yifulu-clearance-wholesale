import { useEffect, useRef, useState } from "react";
import { Alert, Button, Form, Input, Modal, Space } from "antd";
import {
  formatMerchantClientError,
  useSaveMerchantSupplierMutation,
} from "../../../queries/merchantQueries";
import type { SupplierItem, ToastMessage } from "../../../types";

export interface SupplierFormDrawerProps {
  liveUserId?: string;
  mode: "create" | "edit";
  item?: SupplierItem;
  merchantId?: string;
  onLiveSaved?: () => Promise<void> | void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function SupplierFormDrawer({
  liveUserId,
  mode,
  item,
  merchantId,
  onLiveSaved,
  onNotify,
  onClose,
}: SupplierFormDrawerProps) {
  const [formName, setFormName] = useState(() =>
    mode === "edit" ? (item?.name ?? "") : "",
  );
  const [formContact, setFormContact] = useState(() =>
    mode === "edit" ? (item?.contactName ?? "") : "",
  );
  const [formPhone, setFormPhone] = useState(() =>
    mode === "edit" ? (item?.contactPhone ?? "") : "",
  );
  const [formNote, setFormNote] = useState(() =>
    mode === "edit" ? (item?.note ?? "") : "",
  );
  const [modalError, setModalError] = useState("");
  const mountedRef = useRef(true);

  const saveMutation = useSaveMerchantSupplierMutation(liveUserId, merchantId);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const submitSupplierForm = async () => {
    if (saveMutation.isPending) return;
    if (!formName.trim()) {
      setModalError("请填写代发供应商名称");
      return;
    }
    if (!merchantId && mode === "create") {
      setModalError("缺少当前商家标识");
      return;
    }
    setModalError("");
    try {
      const outcome =
        mode === "create"
          ? await saveMutation.submitAsync({
              mode: "create",
              payload: {
                merchantId: merchantId ?? "",
                name: formName.trim(),
                contactName: formContact.trim() || null,
                contactPhone: formPhone.trim() || null,
                note: formNote.trim() || null,
              },
            })
          : item
            ? await saveMutation.submitAsync({
                mode: "edit",
                payload: {
                  supplierId: item.id,
                  name: formName.trim(),
                  contactName: formContact.trim() || null,
                  contactPhone: formPhone.trim() || null,
                  note: formNote.trim() || null,
                },
              })
            : { executed: false as const };
      if (!outcome.executed || !mountedRef.current) return;
      await onLiveSaved?.();
      if (!mountedRef.current) return;
      onNotify(
        mode === "create" ? "代发供应商已建档" : "代发供应商资料已更新",
        "success",
      );
      onClose();
    } catch (cause) {
      if (mountedRef.current) {
        setModalError(
          formatMerchantClientError(cause, "保存代发供应商失败"),
        );
      }
    }
  };

  return (
    <Modal
      open
      width={560}
      destroyOnHidden
      mask={{ closable: !saveMutation.isPending }}
      closable={!saveMutation.isPending}
      title={mode === "create" ? "新增代发供应商" : "编辑代发供应商资料"}
      onCancel={() => !saveMutation.isPending && onClose()}
      footer={
        <Space>
          <Button disabled={saveMutation.isPending} onClick={onClose}>
            取消
          </Button>
          <Button
            type="primary"
            loading={saveMutation.isPending}
            onClick={() => void submitSupplierForm()}
          >
            {saveMutation.isPending ? "保存中…" : "确认保存"}
          </Button>
        </Space>
      }
    >
      <Form
        layout="vertical"
        component="div"
        className="space-y-3 pt-1"
      >
        <Form.Item label="供应商名称" required className="mb-0">
          <Input
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            placeholder="例如：义乌源头日百直发一厂"
            aria-label="供应商名称"
          />
        </Form.Item>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Form.Item label="对接联系人" className="mb-0">
            <Input
              value={formContact}
              onChange={(e) => setFormContact(e.target.value)}
              placeholder="选填，如：陈厂长"
              aria-label="对接联系人"
            />
          </Form.Item>
          <Form.Item label="联系电话" className="mb-0">
            <Input
              value={formPhone}
              onChange={(e) => setFormPhone(e.target.value)}
              placeholder="选填，如：13800138000"
              aria-label="联系电话"
            />
          </Form.Item>
        </div>

        <Form.Item label="发货截单与合作备注" className="mb-0">
          <Input.TextArea
            rows={3}
            value={formNote}
            onChange={(e) => setFormNote(e.target.value)}
            placeholder="例如：每日 16:00 截单，默认发中通/顺丰，月结对账"
            aria-label="发货截单与合作备注"
          />
        </Form.Item>

        {modalError && <Alert type="error" showIcon title={modalError} />}
      </Form>
    </Modal>
  );
}
