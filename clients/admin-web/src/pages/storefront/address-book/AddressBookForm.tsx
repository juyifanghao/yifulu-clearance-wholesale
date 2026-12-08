import type { FormEvent } from "react";
import type {
  AddressEditorState,
  AddressEditorTextField,
} from "./addressBookFormModel";

export interface AddressBookFormProps {
  editor: AddressEditorState;
  onFieldChange: (field: AddressEditorTextField, value: string) => void;
  onMakeDefaultChange: (checked: boolean) => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent) => void;
}

/**
 * 常用收货地址新建与编辑表单子组件（无状态展示）。
 */
export function AddressBookForm({
  editor,
  onFieldChange,
  onMakeDefaultChange,
  onCancel,
  onSubmit,
}: AddressBookFormProps) {
  return (
    <form
      className="sf-action-drawer sf-address-editor-form"
      onSubmit={onSubmit}
    >
      <div className="sf-form-row-2">
        <label>
          <span>收货人姓名 *</span>
          <input
            type="text"
            value={editor.receiver}
            onChange={(e) => onFieldChange("receiver", e.target.value)}
            placeholder="如：王主管 / 采购仓管"
            required
          />
        </label>
        <label>
          <span>联系电话 *</span>
          <input
            type="tel"
            value={editor.phone}
            onChange={(e) => onFieldChange("phone", e.target.value)}
            placeholder="13800138000"
            required
          />
        </label>
      </div>

      <label>
        <span>省市区及详细收货地址 *</span>
        <input
          type="text"
          value={editor.address}
          onChange={(e) => onFieldChange("address", e.target.value)}
          placeholder="如：浙江省杭州市上城区九堡四季青服装交易中心 A 区 208 室"
          required
        />
      </label>

      <label className="sf-af-freight-toggle">
        <input
          type="checkbox"
          checked={editor.makeDefault}
          onChange={(e) => onMakeDefaultChange(e.target.checked)}
        />
        <span>设为下单默认收货地址</span>
      </label>

      {editor.formError && (
        <div className="sf-inline-alert">{editor.formError}</div>
      )}

      <div className="sf-action-drawer-foot">
        <button
          type="button"
          className="sf-btn sf-btn-ghost sf-btn-sm"
          onClick={onCancel}
        >
          取消
        </button>
        <button type="submit" className="sf-btn sf-btn-primary sf-btn-sm">
          {editor.editingId ? "保存修改" : "保存收货地址"}
        </button>
      </div>
    </form>
  );
}
