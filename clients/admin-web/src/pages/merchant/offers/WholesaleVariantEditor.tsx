import { Icon, shortCode } from "../../../components/ui";
import type { FulfillmentMode } from "../../../types";
import type { BatchSkuRow } from "./offerHelpers";
import {
  MAX_BATCH_SKU_ROWS,
  MAX_BATCH_SPEC_DIMENSIONS,
} from "./wholesaleCreateModel";

export interface WholesaleVariantEditorProps {
  batchSpecKeys: string[];
  batchRows: BatchSkuRow[];
  newSpecDimInput: string;
  defaultBasePriceYuan: string;
  unit: string;
  fulfillmentMode: FulfillmentMode;
  defaultSupplierSkuCode: string;
  submitting: boolean;
  succeededBatchCount: number;
  failedBatchCount: number;
  onNewSpecDimInputChange: (value: string) => void;
  onAddDimension: () => void;
  onRemoveDimension: (dimKey: string) => void;
  onUpdateRow: (
    rowId: string,
    updater: (row: BatchSkuRow) => Partial<BatchSkuRow>,
  ) => void;
  onAddEmptyRow: () => void;
  onCopyRow: (sourceIndex?: number) => void;
  onRemoveRow: (rowId: string) => void;
}

export function WholesaleVariantEditor({
  batchSpecKeys,
  batchRows,
  newSpecDimInput,
  defaultBasePriceYuan,
  unit,
  fulfillmentMode,
  defaultSupplierSkuCode,
  submitting,
  succeededBatchCount,
  failedBatchCount,
  onNewSpecDimInputChange,
  onAddDimension,
  onRemoveDimension,
  onUpdateRow,
  onAddEmptyRow,
  onCopyRow,
  onRemoveRow,
}: WholesaleVariantEditorProps) {
  const rowLimitReached = batchRows.length >= MAX_BATCH_SKU_ROWS;

  return (
    <div className="quote-editor-section">
      <div className="quote-tier-heading">
        <b>批量添加规格（{batchRows.length} 个）</b>
        {failedBatchCount > 0 && <small>修正标红行后可单独重试</small>}
      </div>

      <div className="batch-dim-bar">
        <div className="member-tag-list">
          {batchSpecKeys.map((dim) => (
            <span className="member-tag-chip" key={dim}>
              <b>{dim}</b>
              {batchSpecKeys.length > 1 && succeededBatchCount === 0 && (
                <button
                  type="button"
                  onClick={() => onRemoveDimension(dim)}
                  aria-label={`移除维度${dim}`}
                >
                  <Icon name="close" size={12} />
                </button>
              )}
            </span>
          ))}
        </div>
        {batchSpecKeys.length < MAX_BATCH_SPEC_DIMENSIONS &&
          succeededBatchCount === 0 && (
            <div className="batch-dim-add">
              <input
                value={newSpecDimInput}
                onChange={(e) => onNewSpecDimInputChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onAddDimension();
                  }
                }}
                placeholder="新增规格维度（如：层数 / 颜色）"
                aria-label="新增规格维度名称"
              />
              <button
                type="button"
                className="supplier-outline-button supplier-btn-xs"
                onClick={onAddDimension}
              >
                + 添加维度
              </button>
            </div>
          )}
      </div>

      <div className="batch-sku-matrix">
        {batchRows.map((row, rowIdx) => {
          const locked =
            row.status === "SUCCESS" || row.status === "SUBMITTING";
          return (
            <div
              className={`batch-sku-row is-${row.status.toLowerCase()}`}
              key={row.rowId}
            >
              <div className="batch-sku-row-head">
                <span className="batch-sku-index">规格 #{rowIdx + 1}</span>
                <span className="batch-sku-status">
                  {row.status === "SUCCESS" && (
                    <i className="supplier-status-pill tone-green">
                      <Icon name="check" size={12} /> 已发布{" "}
                      {row.createdOfferId
                        ? `#${shortCode(row.createdOfferId, 6)}`
                        : ""}
                    </i>
                  )}
                  {row.status === "SUBMITTING" && (
                    <i className="supplier-status-pill tone-blue">提交中…</i>
                  )}
                  {row.status === "FAILED" && (
                    <i className="supplier-status-pill tone-red">
                      <Icon name="alert" size={12} />{" "}
                      {row.errorMsg || "提交失败"}
                    </i>
                  )}
                  {row.status === "IDLE" && (
                    <i className="supplier-status-pill tone-gray">待提交</i>
                  )}
                </span>
                <div className="batch-sku-row-tools">
                  <button
                    type="button"
                    className="link-action-btn"
                    disabled={submitting || rowLimitReached}
                    onClick={() => onCopyRow(rowIdx)}
                  >
                    复制本行
                  </button>
                  <button
                    type="button"
                    className="quote-tier-delete"
                    disabled={locked || batchRows.length <= 1 || submitting}
                    onClick={() => onRemoveRow(row.rowId)}
                    aria-label={`删除第${rowIdx + 1}行规格`}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              </div>

              <div className="batch-sku-fields">
                {batchSpecKeys.map((dimKey) => (
                  <label className="supplier-form-field" key={dimKey}>
                    <span>
                      {dimKey} <em>*</em>
                    </span>
                    <input
                      value={row.specValues[dimKey] ?? ""}
                      readOnly={locked}
                      onChange={(e) =>
                        onUpdateRow(row.rowId, (curr) => ({
                          specValues: {
                            ...curr.specValues,
                            [dimKey]: e.target.value,
                          },
                        }))
                      }
                      placeholder={`填写${dimKey}`}
                    />
                  </label>
                ))}
                <label className="supplier-form-field">
                  <span>
                    SKU 货号 <em>*</em>
                  </span>
                  <input
                    value={row.skuCode}
                    readOnly={locked}
                    onChange={(e) =>
                      onUpdateRow(row.rowId, () => ({
                        skuCode: e.target.value,
                      }))
                    }
                    placeholder="店内唯一货号"
                  />
                </label>
                <label className="supplier-form-field">
                  <span>独立首档价（选填）</span>
                  <div className="supplier-prefix-input">
                    <i>¥</i>
                    <input
                      value={row.overrideBasePriceYuan}
                      readOnly={locked}
                      inputMode="decimal"
                      onChange={(e) =>
                        onUpdateRow(row.rowId, () => ({
                          overrideBasePriceYuan: e.target.value,
                        }))
                      }
                      placeholder={`默认 ${defaultBasePriceYuan || "—"}`}
                    />
                  </div>
                </label>
                <label className="supplier-form-field">
                  <span>
                    初始库存（{unit || "件"}） <em>*</em>
                  </span>
                  <input
                    value={row.stock}
                    readOnly={locked}
                    inputMode="numeric"
                    onChange={(e) =>
                      onUpdateRow(row.rowId, () => ({
                        stock: e.target.value,
                      }))
                    }
                  />
                </label>
                {fulfillmentMode === "SUPPLIER_DROPSHIP" && (
                  <label className="supplier-form-field">
                    <span>厂家货号（选填）</span>
                    <input
                      value={row.supplierSkuCode}
                      readOnly={locked}
                      onChange={(e) =>
                        onUpdateRow(row.rowId, () => ({
                          supplierSkuCode: e.target.value,
                        }))
                      }
                      placeholder={defaultSupplierSkuCode || "对应厂家SKU"}
                    />
                  </label>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="batch-matrix-actions">
        <button
          type="button"
          className="quote-add-tier"
          disabled={submitting || rowLimitReached}
          onClick={onAddEmptyRow}
        >
          <Icon name="plus" size={15} />
          新增空白规格行
        </button>
        <button
          type="button"
          className="supplier-outline-button"
          disabled={submitting || rowLimitReached}
          onClick={() => onCopyRow()}
        >
          复制上一行
        </button>
      </div>
    </div>
  );
}
