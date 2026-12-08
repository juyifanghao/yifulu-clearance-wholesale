import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { CopyId, EmptyState } from "../../../components/ui";
import { api } from "../../../services/api";
import type { SupplierItem, ToastMessage } from "../../../types";
import { formatMerchantError } from "../merchantApi";
import type { IssuedSupplierKeyInfo } from "./SupplierApiKeyModal";
import { formatSupplierOperators } from "./supplierHelpers";

export interface SupplierDirectoryTabProps {
  effectiveMerchantId: string;
  keyOpBusy: boolean;
  keyOpBusyRef: MutableRefObject<boolean>;
  onKeyOpBusyChange: (busy: boolean) => void;
  isPageActive: (merchantId: string) => boolean;
  suppliers: SupplierItem[];
  canManageSuppliers: boolean;
  onEdit: (item: SupplierItem) => void;
  onManageMembers: (item: SupplierItem) => void;
  onToggleState: (item: SupplierItem) => void;
  onKeyIssued: (info: IssuedSupplierKeyInfo) => void;
  onLiveMutated: () => Promise<void>;
  onMockMutated: (updater: (prev: SupplierItem[]) => SupplierItem[]) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function SupplierDirectoryTab({
  effectiveMerchantId,
  keyOpBusy: busy,
  keyOpBusyRef,
  onKeyOpBusyChange: setBusy,
  isPageActive,
  suppliers,
  canManageSuppliers,
  onEdit,
  onManageMembers,
  onToggleState,
  onKeyIssued,
  onLiveMutated,
  onMockMutated,
  onNotify,
}: SupplierDirectoryTabProps) {
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleRotateKey = async (item: SupplierItem) => {
    if (keyOpBusyRef.current) return;
    const activeMerchant = effectiveMerchantId;
    keyOpBusyRef.current = true;
    setBusy(true);
    try {
      const issued = api.isLive()
        ? await api.rotateSupplierApiKey(item.id)
        : {
            supplierId: item.id,
            apiKey: `sk_sup_demo_${Date.now().toString(36)}`,
            apiKeyPrefix: "sk_sup_d",
          };
      if (!isPageActive(activeMerchant)) return;
      onKeyIssued({
        supplierName: item.name,
        supplierId: issued.supplierId,
        apiKey: issued.apiKey,
        apiKeyPrefix: issued.apiKeyPrefix,
      });
      if (api.isLive()) {
        await onLiveMutated();
      } else {
        onMockMutated((prev) =>
          prev.map((s) =>
            s.id === item.id ? { ...s, apiKeyPrefix: issued.apiKeyPrefix } : s,
          ),
        );
      }
      if (isPageActive(activeMerchant)) {
        onNotify("已签发新的打单回调密钥，请立即复制保存", "success");
      }
    } catch (cause) {
      if (isPageActive(activeMerchant)) {
        onNotify(formatMerchantError(cause, "签发回调密钥失败"), "warning");
      }
    } finally {
      if (isPageActive(activeMerchant)) {
        keyOpBusyRef.current = false;
        setBusy(false);
      }
    }
  };

  const handleRevokeKey = async (item: SupplierItem) => {
    if (keyOpBusyRef.current) return;
    const activeMerchant = effectiveMerchantId;
    keyOpBusyRef.current = true;
    setBusy(true);
    try {
      if (api.isLive()) {
        await api.runCommand("supplier.revokeApiKey", { supplierId: item.id });
        if (!isPageActive(activeMerchant)) return;
        await onLiveMutated();
      } else {
        onMockMutated((prev) =>
          prev.map((s) =>
            s.id === item.id ? { ...s, apiKeyPrefix: null } : s,
          ),
        );
      }
      if (mountedRef.current) setConfirmRevokeId(null);
      if (isPageActive(activeMerchant)) {
        onNotify("已吊销该供应商的打单回调密钥", "info");
      }
    } catch (cause) {
      if (isPageActive(activeMerchant)) {
        onNotify(formatMerchantError(cause, "吊销回调密钥失败"), "warning");
      }
    } finally {
      if (isPageActive(activeMerchant)) {
        keyOpBusyRef.current = false;
        setBusy(false);
      }
    }
  };

  return (
    <div className="supplier-table suppliers-manage-table">
      <div className="supplier-table-head">
        <span>供应商名称与备注</span>
        <span>联系人</span>
        <span>授权门户账号</span>
        <span>打单接口密钥</span>
        <span>合作状态</span>
        <span>操作</span>
      </div>
      {suppliers.map((item) => {
        const operators = formatSupplierOperators(item.memberUserIds);
        return (
          <div className="supplier-table-row" key={item.id}>
            <span>
              <b>{item.name}</b>
              <small className="offer-meta-line">
                <CopyId id={item.id} />
                {item.note && <span>· {item.note}</span>}
              </small>
            </span>
            <span>
              <b>{item.contactName || "未填联系人"}</b>
              <small>{item.contactPhone || "未留电话"}</small>
            </span>
            <span>
              <b>{item.memberUserIds?.length ?? 0} 个操作员</b>
              <small title={operators.title}>{operators.text}</small>
            </span>
          <span>
            <b>{item.apiKeyPrefix ? `${item.apiKeyPrefix}••••` : "未签发"}</b>
          </span>
          <span>
            <i
              className={`supplier-status-pill ${
                item.state === "ACTIVE" ? "tone-green" : "tone-gray"
              }`}
            >
              {item.state === "ACTIVE" ? "正常合作" : "已停用"}
            </i>
          </span>
          <span className="offer-actions" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              disabled={!canManageSuppliers || busy}
              onClick={() => onEdit(item)}
            >
              编辑
            </button>
            <button
              type="button"
              disabled={!canManageSuppliers || busy}
              onClick={() => onManageMembers(item)}
            >
              绑定账号
            </button>
            <button
              type="button"
              disabled={!canManageSuppliers || busy || item.state !== "ACTIVE"}
              onClick={() => void handleRotateKey(item)}
            >
              {item.apiKeyPrefix ? "轮换密钥" : "签发密钥"}
            </button>
            {item.apiKeyPrefix &&
              (confirmRevokeId === item.id ? (
                <span className="inline-revoke-confirm">
                  <button
                    type="button"
                    className="is-danger"
                    disabled={busy}
                    onClick={() => void handleRevokeKey(item)}
                  >
                    确认吊销
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRevokeId(null)}
                  >
                    取消
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="is-danger"
                  disabled={!canManageSuppliers || busy}
                  onClick={() => setConfirmRevokeId(item.id)}
                >
                  吊销
                </button>
              ))}
            <button
              type="button"
              className={item.state === "ACTIVE" ? "is-danger" : ""}
              disabled={!canManageSuppliers || busy}
              onClick={() => onToggleState(item)}
            >
              {item.state === "ACTIVE" ? "停用" : "启用"}
            </button>
          </span>
          </div>
        );
      })}
      {suppliers.length === 0 && (
        <EmptyState
          title="暂无代发供应商"
          desc="新增供应商后，可在商品发布或编辑页开启厂家一件代发"
        />
      )}
    </div>
  );
}
