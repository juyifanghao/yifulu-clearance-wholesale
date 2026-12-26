import { InfoCircleOutlined } from "@ant-design/icons";
import { Alert, Input, Segmented, Select, Tooltip } from "antd";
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
    <div className="space-y-3 rounded-lg border border-line bg-canvas-subtle p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-console font-semibold text-ink-primary">
          发货履约方式
          <Tooltip title="代发商品不支持到店自提，结算底价仅对商家与厂家可见、对买家不可见">
            <InfoCircleOutlined className="text-ink-muted" style={{ fontSize: 14 }} />
          </Tooltip>
        </span>
        <Segmented<FulfillmentMode>
          value={mode}
          disabled={disabled}
          aria-label="履约模式"
          options={[
            { label: "自有仓现货", value: "COMPANY_WAREHOUSE" },
            { label: "厂家一件代发", value: "SUPPLIER_DROPSHIP" },
          ]}
          onChange={(val) => onModeChange(val)}
        />
      </div>

      {mode === "SUPPLIER_DROPSHIP" && (
        <div className="space-y-3 pt-1">
          {selectableSuppliers.length === 0 ? (
            <Alert
              type="warning"
              showIcon
              title="尚未启用代发供应商，请先前往「代发与对账」新增合作供应商。"
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <div className="mb-1 text-dense font-medium text-ink-primary">
                  合作代发供应商 <span className="text-status-danger">*</span>
                </div>
                <Select
                  value={supplierId || undefined}
                  disabled={disabled}
                  placeholder="选择代发供应商"
                  aria-label="选择代发供应商"
                  className="w-full"
                  onChange={(val) => onSupplierIdChange(val)}
                  options={selectableSuppliers.map((item) => ({
                    value: item.id,
                    label: `${item.name}${item.state !== "ACTIVE" ? "（已停用）" : ""}`,
                  }))}
                />
              </div>
              <div>
                <div className="mb-1 text-dense font-medium text-ink-primary">
                  厂家货号 (SKU)
                </div>
                <Input
                  value={supplierSkuCode}
                  disabled={disabled}
                  maxLength={80}
                  onChange={(e) => onSupplierSkuCodeChange(e.target.value)}
                  placeholder="选填"
                  aria-label="厂家货号"
                />
              </div>
              <div>
                <div className="mb-1 text-dense font-medium text-ink-primary">
                  代发结算底价 (元)
                </div>
                <Input
                  prefix="¥"
                  value={supplierCostYuan}
                  disabled={disabled}
                  inputMode="decimal"
                  onChange={(e) => onSupplierCostYuanChange(e.target.value)}
                  placeholder="选填"
                  aria-label="代发结算底价"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
