import { Icon } from "../../components/ui";
import type { FulfillmentMode, SupplierItem } from "../../types";

export function FulfillmentModeFields({
  mode,
  supplierId,
  supplierSkuCode,
  supplierCostYuan,
  suppliers,
  disabled = false,
  onModeChange,
  onSupplierIdChange,
  onSupplierSkuCodeChange,
  onSupplierCostYuanChange,
}: {
  mode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
  suppliers: SupplierItem[];
  disabled?: boolean;
  onModeChange: (next: FulfillmentMode) => void;
  onSupplierIdChange: (next: string) => void;
  onSupplierSkuCodeChange: (next: string) => void;
  onSupplierCostYuanChange: (next: string) => void;
}) {
  const selectableSuppliers = suppliers.filter(
    (s) => s.state === "ACTIVE" || s.id === supplierId,
  );

  return (
    <div className="fulfillment-config-block">
      <div className="quote-tier-heading">
        <b>发货方式</b>
      </div>
      <div className="fulfillment-mode-switch" role="radiogroup" aria-label="履约模式">
        <button
          type="button"
          className={mode === "COMPANY_WAREHOUSE" ? "is-active" : ""}
          disabled={disabled}
          onClick={() => onModeChange("COMPANY_WAREHOUSE")}
        >
          <Icon name="warehouse" size={15} />
          <span>自有仓现货</span>
        </button>
        <button
          type="button"
          className={mode === "SUPPLIER_DROPSHIP" ? "is-active" : ""}
          disabled={disabled}
          onClick={() => onModeChange("SUPPLIER_DROPSHIP")}
        >
          <Icon name="truck" size={15} />
          <span>厂家一件代发</span>
        </button>
      </div>

      {mode === "SUPPLIER_DROPSHIP" && (
        <div className="dropship-config-panel">
          {selectableSuppliers.length === 0 ? (
            <div className="supplier-readonly-note">
              <Icon name="alert" size={15} />
              <span>
                尚未启用代发供应商，请先前往「代发与对账」新增供应商。
              </span>
            </div>
          ) : (
            <div className="quote-field-grid">
              <label className="supplier-form-field supplier-field-span-2">
                <span>
                  合作代发供应商 <em>*</em>
                </span>
                <select
                  value={supplierId}
                  disabled={disabled}
                  onChange={(e) => onSupplierIdChange(e.target.value)}
                  aria-label="选择代发供应商"
                >
                  <option value="">请选择启用中的代发供应商</option>
                  {selectableSuppliers.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                      {item.state !== "ACTIVE" ? "（已停用）" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="supplier-form-field">
                <span>厂家货号 (SKU)</span>
                <input
                  value={supplierSkuCode}
                  readOnly={disabled}
                  onChange={(e) => onSupplierSkuCodeChange(e.target.value)}
                  placeholder="选填，便于厂家拣货核对"
                  aria-label="厂家货号"
                />
              </label>
              <label className="supplier-form-field">
                <span>代发结算底价 (元)</span>
                <div className="supplier-prefix-input">
                  <i>¥</i>
                  <input
                    value={supplierCostYuan}
                    readOnly={disabled}
                    inputMode="decimal"
                    onChange={(e) => onSupplierCostYuanChange(e.target.value)}
                    placeholder="选填"
                    aria-label="代发结算底价"
                  />
                </div>
              </label>
            </div>
          )}
          <div className="dropship-rule-hint">
            <Icon name="shield" size={14} />
            <span>代发不支持自提，结算底价对买家不可见</span>
          </div>
        </div>
      )}
    </div>
  );
}
