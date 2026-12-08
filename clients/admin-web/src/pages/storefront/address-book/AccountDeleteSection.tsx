import type { DeleteAccountState } from "./addressBookFormModel";

export interface AccountDeleteSectionProps {
  state: DeleteAccountState;
  onToggle: () => void;
  onCancel: () => void;
  onConfirmTextChange: (value: string) => void;
  onConfirmDelete: () => void;
}

/**
 * 账号安全与隐私永久注销面板子组件（无状态展示）。
 */
export function AccountDeleteSection({
  state,
  onToggle,
  onCancel,
  onConfirmTextChange,
  onConfirmDelete,
}: AccountDeleteSectionProps) {
  return (
    <div className="sf-action-drawer">
      <div className="sf-panel-heading sf-panel-heading-flex">
        <div>
          <h3>账号安全与隐私注销</h3>
          <p className="sf-muted-note">
            无未完结订单、处理中售后退款、待处理发票及在营店铺/代发绑定时可自助永久注销账号；历史已完结订单依法脱敏留存备查。
          </p>
        </div>
        <button
          type="button"
          className="sf-btn sf-btn-outline sf-btn-sm"
          onClick={onToggle}
        >
          {state.open ? "收起注销面板" : "申请注销账号"}
        </button>
      </div>
      {state.open && (
        <div>
          <label>
            <span>请输入大写 DELETE 确认永久注销当前账号 *</span>
            <input
              type="text"
              value={state.confirmText}
              onChange={(e) => onConfirmTextChange(e.target.value)}
              placeholder="请输入 DELETE"
            />
          </label>
          {state.error && <div className="sf-inline-alert">{state.error}</div>}
          <div className="sf-action-drawer-foot">
            <button
              type="button"
              className="sf-btn sf-btn-ghost sf-btn-sm"
              disabled={state.busy}
              onClick={onCancel}
            >
              取消
            </button>
            <button
              type="button"
              className="sf-btn sf-btn-primary sf-btn-sm"
              disabled={state.busy}
              onClick={onConfirmDelete}
            >
              {state.busy ? "正在注销…" : "确认永久注销"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
