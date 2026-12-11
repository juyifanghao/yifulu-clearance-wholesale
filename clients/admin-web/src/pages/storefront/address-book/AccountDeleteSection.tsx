import {
  SF_ALERT_ERROR,
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE_SM,
  SF_BTN_PRIMARY_SM,
  SF_INPUT,
} from "../StorefrontPrimitives";
import type { DeleteAccountState } from "./addressBookFormModel";

export interface AccountDeleteSectionProps {
  state: DeleteAccountState;
  onToggle: () => void;
  onCancel: () => void;
  onConfirmTextChange: (value: string) => void;
  onConfirmDelete: () => void;
}

export function AccountDeleteSection({
  state,
  onToggle,
  onCancel,
  onConfirmTextChange,
  onConfirmDelete,
}: AccountDeleteSectionProps) {
  return (
    <div className="space-y-3 rounded-2xl border border-line bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="m-0 text-console font-bold text-ink-storefront">
            账号安全与隐私注销
          </h3>
          <p className="text-caption text-ink-muted">
            无未完结订单、处理中售后退款、待处理发票及在营店铺/代发绑定时可自助永久注销账号；历史已完结订单依法脱敏留存备查。
          </p>
        </div>
        <button
          type="button"
          className={`${SF_BTN_OUTLINE_SM} whitespace-nowrap shrink-0`}
          onClick={onToggle}
        >
          {state.open ? "收起注销面板" : "申请注销账号"}
        </button>
      </div>
      {state.open && (
        <div className="space-y-3 border-t border-line pt-3">
          <label className="block space-y-1">
            <span className="text-dense font-medium text-ink-secondary">
              请输入大写 DELETE 确认永久注销当前账号 *
            </span>
            <input
              type="text"
              value={state.confirmText}
              onChange={(e) => onConfirmTextChange(e.target.value)}
              className={SF_INPUT}
              placeholder="请输入 DELETE"
            />
          </label>
          {state.error && <div className={SF_ALERT_ERROR}>{state.error}</div>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className={SF_BTN_GHOST_SM}
              disabled={state.busy}
              onClick={onCancel}
            >
              取消
            </button>
            <button
              type="button"
              className={SF_BTN_PRIMARY_SM}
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
