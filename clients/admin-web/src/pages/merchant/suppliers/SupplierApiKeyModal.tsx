import { useEffect, useRef, useState } from "react";
import { useOverlayLayer } from "../../../components/Overlays";
import type { ToastMessage } from "../../../types";
import { copyTextToClipboard } from "../shared";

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
  const modalRef = useRef<HTMLDivElement | null>(null);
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

  useOverlayLayer(true, {
    onEscape: onClose,
    containerRef: modalRef,
    trapFocus: true,
  });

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
    <div
      className="qianniu-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="打单接口密钥已签发"
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="qianniu-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="qianniu-modal-head">
          <div>
            <h2>打单回调密钥已签发 · {issuedKey.supplierName}</h2>
            <p>为保障安全，明文密钥仅本次弹窗展示一次，关闭后无法再次查看</p>
          </div>
        </div>
        <div className="qianniu-modal-body">
          <div className="api-key-card">
            <div className="api-key-row">
              <div>
                <span>请求头 X-Supplier-Id</span>
                <code>{issuedKey.supplierId}</code>
              </div>
              <button
                type="button"
                className="copy-action-btn"
                onClick={() =>
                  void handleCopyKeyField("id", issuedKey.supplierId)
                }
              >
                {copiedField === "id" ? "已复制" : "复制 ID"}
              </button>
            </div>
            <div className="api-key-row">
              <div>
                <span>请求头 X-Supplier-Key</span>
                <code>{issuedKey.apiKey}</code>
              </div>
              <button
                type="button"
                className="copy-action-btn"
                onClick={() =>
                  void handleCopyKeyField("key", issuedKey.apiKey)
                }
              >
                {copiedField === "key" ? "已复制" : "复制密钥"}
              </button>
            </div>
          </div>
        </div>
        <div className="qianniu-modal-foot">
          <button
            type="button"
            className="supplier-outline-button"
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
          </button>
          <button
            type="button"
            className="supplier-primary-button"
            onClick={onClose}
          >
            我已妥善保存，关闭窗口
          </button>
        </div>
      </div>
    </div>
  );
}
