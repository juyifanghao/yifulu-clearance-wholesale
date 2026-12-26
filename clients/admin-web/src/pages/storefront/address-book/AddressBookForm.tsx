import type { FormEvent } from "react";
import {
  SF_ALERT_ERROR,
  SF_BTN_GHOST_SM,
  SF_BTN_PRIMARY_SM,
  SF_INPUT,
  StorefrontCheckbox,
} from "../StorefrontPrimitives";
import {
  ADDRESS_DETAIL_MAX_LENGTH,
  ADDRESS_PHONE_MAX_LENGTH,
  ADDRESS_RECEIVER_MAX_LENGTH,
  type AddressEditorState,
  type AddressEditorTextField,
} from "./addressBookFormModel";

export interface AddressBookFormProps {
  editor: AddressEditorState;
  saving?: boolean;
  onFieldChange: (field: AddressEditorTextField, value: string) => void;
  onMakeDefaultChange: (checked: boolean) => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent) => void;
}

export function AddressBookForm({
  editor,
  saving = false,
  onFieldChange,
  onMakeDefaultChange,
  onCancel,
  onSubmit,
}: AddressBookFormProps) {
  return (
    <form
      className="space-y-3.5 rounded-2xl border border-line bg-surface p-4 shadow-card"
      onSubmit={onSubmit}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            收货人姓名 *
          </span>
          <input
            type="text"
            maxLength={ADDRESS_RECEIVER_MAX_LENGTH}
            value={editor.receiver}
            onChange={(e) => onFieldChange("receiver", e.target.value)}
            className={SF_INPUT}
            placeholder="收货人姓名"
            required
          />
        </label>
        <label className="block space-y-1">
          <span className="text-dense font-medium text-ink-secondary">
            联系电话 *
          </span>
          <input
            type="tel"
            maxLength={ADDRESS_PHONE_MAX_LENGTH}
            value={editor.phone}
            onChange={(e) => onFieldChange("phone", e.target.value)}
            className={SF_INPUT}
            placeholder="手机或固话"
            required
          />
        </label>
      </div>

      <label className="block space-y-1">
        <span className="text-dense font-medium text-ink-secondary">
          省市区及详细收货地址 *
        </span>
        <input
          type="text"
          maxLength={ADDRESS_DETAIL_MAX_LENGTH}
          value={editor.address}
          onChange={(e) => onFieldChange("address", e.target.value)}
          className={SF_INPUT}
          placeholder="省市区及街道门牌号"
          required
        />
      </label>

      <div className="flex items-center gap-2 text-dense text-ink-storefront">
        <StorefrontCheckbox
          checked={editor.makeDefault}
          onCheckedChange={onMakeDefaultChange}
          ariaLabel="设为下单默认收货地址"
        />
        <span>设为下单默认收货地址</span>
      </div>

      {editor.formError && (
        <div className={SF_ALERT_ERROR}>{editor.formError}</div>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          className={SF_BTN_GHOST_SM}
          disabled={saving}
          onClick={onCancel}
        >
          取消
        </button>
        <button
          type="submit"
          className={SF_BTN_PRIMARY_SM}
          disabled={saving}
        >
          {saving ? "保存中…" : editor.editingId ? "保存修改" : "保存收货地址"}
        </button>
      </div>
    </form>
  );
}
