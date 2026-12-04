import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import type { SupplierItem, ToastMessage } from "../../../types";
import { formatMerchantError } from "../merchantApi";
import { SupplierDrawer } from "../shared";
import {
  STATE_REASON_PRESETS_DISABLE,
  STATE_REASON_PRESETS_ENABLE,
} from "./supplierHelpers";

export interface SupplierStateDrawerProps {
  item: SupplierItem;
  nextState: "ACTIVE" | "DISABLED";
  onLiveSaved: () => Promise<void>;
  onMockUpdated: (supplierId: string, state: "ACTIVE" | "DISABLED") => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
  onClose: () => void;
}

export function SupplierStateDrawer({
  item,
  nextState,
  onLiveSaved,
  onMockUpdated,
  onNotify,
  onClose,
}: SupplierStateDrawerProps) {
  const [stateReason, setStateReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const submitStateChange = async (event: FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) return;
    if (!stateReason.trim()) {
      setModalError("请选择或填写状态变更原因");
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    setModalError("");
    try {
      if (api.isLive()) {
        await api.runCommand("supplier.setState", {
          supplierId: item.id,
          state: nextState,
          reason: stateReason.trim(),
        });
        if (!mountedRef.current) return;
        await onLiveSaved();
      } else {
        onMockUpdated(item.id, nextState);
      }
      if (!mountedRef.current) return;
      onNotify(
        nextState === "ACTIVE" ? "代发供应商已恢复启用" : "代发供应商已停用",
        "info",
      );
      onClose();
    } catch (cause) {
      if (mountedRef.current) {
        setModalError(formatMerchantError(cause, "变更供应商状态失败"));
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <SupplierDrawer
      title={nextState === "ACTIVE" ? "恢复启用代发供应商" : "停用代发供应商"}
      subtitle={item.name}
      dirty={Boolean(stateReason.trim())}
      busy={busy}
      onClose={onClose}
      className="quote-editor-drawer"
    >
      <form className="supplier-drawer-form" onSubmit={submitStateChange}>
        <div className="quote-editor-scroll">
          <div className="quick-pill-bar mb-10">
            {(nextState === "ACTIVE"
              ? STATE_REASON_PRESETS_ENABLE
              : STATE_REASON_PRESETS_DISABLE
            ).map((preset) => (
              <button
                type="button"
                key={preset}
                className={`quick-pill ${
                  stateReason === preset ? "is-active" : ""
                }`}
                onClick={() => setStateReason(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <label className="supplier-form-field">
            <span>
              状态变更说明 <em>*</em>
            </span>
            <textarea
              className="merchant-textarea"
              rows={3}
              value={stateReason}
              onChange={(e) => setStateReason(e.target.value)}
              placeholder="点选上方常用原因或填写备注说明"
              required
            />
          </label>
          {modalError && (
            <div className="supplier-inline-error">
              <Icon name="alert" size={15} />
              {modalError}
            </div>
          )}
        </div>
        <div className="supplier-drawer-footer">
          <button
            type="button"
            className="supplier-outline-button"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="supplier-primary-button"
            disabled={busy}
          >
            {busy ? "提交中…" : "确认变更状态"}
          </button>
        </div>
      </form>
    </SupplierDrawer>
  );
}
