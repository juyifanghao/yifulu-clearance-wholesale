import { useEffect, useRef, useState } from "react";
import { CopyOutlined, KeyOutlined } from "@ant-design/icons";
import { Alert, Button, Modal, Space } from "antd";
import type { ToastMessage } from "../../../types";
import { copyTextToClipboard } from "../../../utils/clipboard";

export interface IssuedSupplierKeyInfo {
  supplierName: string;
  supplierId: string;
  apiKey: string;
  apiKeyPrefix: string;
}

export interface SupplierApiKeyModalProps {
  issuedKey: IssuedSupplierKeyInfo;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function SupplierApiKeyModal({
  issuedKey,
  onNotify,
  onClose,
}: SupplierApiKeyModalProps) {
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyKeyField = async (field: string, value: string) => {
    const ok = await copyTextToClipboard(value);
    if (!mountedRef.current) return;
    if (ok) {
      setCopiedField(field);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (mountedRef.current) setCopiedField(null);
      }, 1600);
      onNotify("已复制到剪贴板", "success");
    } else {
      onNotify("当前环境不支持自动复制，请手动复制", "warning");
    }
  };

  return (
    <Modal
      open
      width={600}
      destroyOnHidden
      onCancel={onClose}
      title={
        <Space size={8}>
          <KeyOutlined className="text-brand-merchant" />
          <span>打单回调密钥已签发 · {issuedKey.supplierName}</span>
        </Space>
      }
      footer={
        <Space>
          <Button
            icon={<CopyOutlined />}
            onClick={() =>
              void handleCopyKeyField(
                "headers",
                `X-Supplier-Id: ${issuedKey.supplierId}\nX-Supplier-Key: ${issuedKey.apiKey}`,
              )
            }
          >
            {copiedField === "headers"
              ? "已复制完整请求头"
              : "一键复制完整请求头"}
          </Button>
          <Button type="primary" onClick={onClose}>
            我已妥善保存，关闭窗口
          </Button>
        </Space>
      }
    >
      <div className="space-y-3.5 pt-1">
        <Alert
          type="warning"
          showIcon
          title="为保障安全，明文密钥仅本次弹窗展示一次，关闭后无法再次查看，请立即复制保存。"
        />

        <div className="space-y-2.5 rounded-lg border border-line bg-canvas-subtle p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface px-3 py-2.5">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-caption text-ink-muted">
                请求头 X-Supplier-Id
              </div>
              <code className="block break-all font-mono text-dense font-semibold text-ink-primary">
                {issuedKey.supplierId}
              </code>
            </div>
            <Button
              size="small"
              icon={<CopyOutlined />}
              onClick={() => void handleCopyKeyField("id", issuedKey.supplierId)}
            >
              {copiedField === "id" ? "已复制" : "复制 ID"}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface px-3 py-2.5">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-caption text-ink-muted">
                请求头 X-Supplier-Key
              </div>
              <code className="block break-all font-mono text-dense font-semibold text-brand-merchant">
                {issuedKey.apiKey}
              </code>
            </div>
            <Button
              size="small"
              icon={<CopyOutlined />}
              onClick={() => void handleCopyKeyField("key", issuedKey.apiKey)}
            >
              {copiedField === "key" ? "已复制" : "复制密钥"}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
