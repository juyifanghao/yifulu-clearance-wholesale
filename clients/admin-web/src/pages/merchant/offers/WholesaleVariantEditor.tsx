import { useState, type Dispatch } from "react";
import { Icon, shortCode } from "../../../components/ui";
import type {
  WholesaleCreateFormAction,
  WholesaleCreateFormState,
} from "./wholesaleCreateFormReducer";
import {
  buildBatchRowTierPreview,
  parsePreviewWholesaleTiers,
} from "./wholesaleBatchPricing";
import {
  addBatchDimension,
  MAX_BATCH_SKU_ROWS,
  MAX_BATCH_SPEC_DIMENSIONS,
  removeBatchDimension,
} from "./wholesaleCreateModel";

export interface WholesaleVariantEditorProps {
  form: Pick<
    WholesaleCreateFormState,
    | "batchSpecKeys"
    | "batchRows"
    | "tiers"
    | "unit"
    | "fulfillmentMode"
    | "supplierSkuCode"
    | "supplierCostYuan"
  >;
  baseSkuPrefix: string;
  submitting: boolean;
  succeededBatchCount: number;
  failedBatchCount: number;
  dispatch: Dispatch<WholesaleCreateFormAction>;
  onError: (message: string) => void;
}

export function WholesaleVariantEditor({
  form,
  baseSkuPrefix,
  submitting,
  succeededBatchCount,
  failedBatchCount,
  dispatch,
  onError,
}: WholesaleVariantEditorProps) {
  const {
    batchSpecKeys,
    batchRows,
    tiers,
    unit,
    fulfillmentMode,
    supplierSkuCode: defaultSupplierSkuCode,
    supplierCostYuan: defaultSupplierCostYuan,
  } = form;
  const defaultBasePriceYuan = tiers[0]?.unitPrice ?? "";
  const previewSharedTiers = parsePreviewWholesaleTiers(tiers);
  const [newSpecDimInput, setNewSpecDimInput] = useState("");
  const rowLimitReached = batchRows.length >= MAX_BATCH_SKU_ROWS;

  const handleAddDimension = () => {
    const result = addBatchDimension(batchSpecKeys, batchRows, newSpecDimInput);
    if (result.status === "EMPTY") return;
    if (result.status === "ERROR") {
      onError(result.error);
      return;
    }
    onError("");
    dispatch({
      type: "SET_BATCH_MATRIX",
      batchSpecKeys: result.nextKeys,
      batchRows: result.nextRows,
    });
    setNewSpecDimInput("");
  };

  const handleRemoveDimension = (dimKey: string) => {
    const result = removeBatchDimension(batchSpecKeys, batchRows, dimKey);
    if (!result.changed) return;
    dispatch({
      type: "SET_BATCH_MATRIX",
      batchSpecKeys: result.nextKeys,
      batchRows: result.nextRows,
    });
  };

  return (
    <div className="quote-editor-section">
      <div className="quote-tier-heading">
        <b>批量添加规格（{batchRows.length} 个）</b>
        <small>
          {failedBatchCount > 0
            ? "修正标红行后可单独重试"
            : "填写独立首档价时，后续阶梯将按默认折扣比例自动换算"}
        </small>
      </div>

      <div className="batch-dim-bar">
        <div className="member-tag-list">
          {batchSpecKeys.map((dim) => (
            <span className="member-tag-chip" key={dim}>
              <b>{dim}</b>
              {batchSpecKeys.length > 1 && succeededBatchCount === 0 && (
                <button
                  type="button"
                  onClick={() => handleRemoveDimension(dim)}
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
                onChange={(e) => setNewSpecDimInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddDimension();
                  }
                }}
                placeholder="新增规格维度（如：层数 / 颜色）"
                aria-label="新增规格维度名称"
              />
              <button
                type="button"
                className="supplier-outline-button supplier-btn-xs"
                onClick={handleAddDimension}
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
          const tierPreview = buildBatchRowTierPreview(
            previewSharedTiers,
            row.overrideBasePriceYuan,
          );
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
                    onClick={() =>
                      dispatch({
                        type: "COPY_BATCH_ROW",
                        baseSkuPrefix,
                        sourceIndex: rowIdx,
                      })
                    }
                  >
                    复制本行
                  </button>
                  <button
                    type="button"
                    className="quote-tier-delete"
                    disabled={locked || batchRows.length <= 1 || submitting}
                    onClick={() =>
                      dispatch({ type: "REMOVE_BATCH_ROW", rowId: row.rowId })
                    }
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
                        dispatch({
                          type: "UPDATE_BATCH_ROW",
                          rowId: row.rowId,
                          updater: (curr) => ({
                            specValues: {
                              ...curr.specValues,
                              [dimKey]: e.target.value,
                            },
                          }),
                        })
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
                      dispatch({
                        type: "UPDATE_BATCH_ROW",
                        rowId: row.rowId,
                        updater: () => ({ skuCode: e.target.value }),
                      })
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
                      aria-label={`第${rowIdx + 1}行独立首档价`}
                      onChange={(e) =>
                        dispatch({
                          type: "UPDATE_BATCH_ROW",
                          rowId: row.rowId,
                          updater: () => ({
                            overrideBasePriceYuan: e.target.value,
                          }),
                        })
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
                      dispatch({
                        type: "UPDATE_BATCH_ROW",
                        rowId: row.rowId,
                        updater: () => ({ stock: e.target.value }),
                      })
                    }
                  />
                </label>
                {fulfillmentMode === "SUPPLIER_DROPSHIP" && (
                  <>
                    <label className="supplier-form-field">
                      <span>厂家货号（选填）</span>
                      <input
                        value={row.supplierSkuCode}
                        readOnly={locked}
                        onChange={(e) =>
                          dispatch({
                            type: "UPDATE_BATCH_ROW",
                            rowId: row.rowId,
                            updater: () => ({
                              supplierSkuCode: e.target.value,
                            }),
                          })
                        }
                        placeholder={defaultSupplierSkuCode || "对应厂家SKU"}
                      />
                    </label>
                    <label className="supplier-form-field">
                      <span>代发结算底价（选填）</span>
                      <div className="supplier-prefix-input">
                        <i>¥</i>
                        <input
                          value={row.overrideSupplierCostYuan}
                          readOnly={locked}
                          inputMode="decimal"
                          aria-label={`第${rowIdx + 1}行代发结算底价`}
                          onChange={(e) =>
                            dispatch({
                              type: "UPDATE_BATCH_ROW",
                              rowId: row.rowId,
                              updater: () => ({
                                overrideSupplierCostYuan: e.target.value,
                              }),
                            })
                          }
                          placeholder={
                            defaultSupplierCostYuan.trim()
                              ? `默认 ${defaultSupplierCostYuan.trim()}`
                              : "留空沿用公共底价"
                          }
                        />
                      </div>
                    </label>
                  </>
                )}
              </div>
              {tierPreview && (
                <div
                  className={
                    tierPreview.kind === "invalid"
                      ? "supplier-inline-error batch-tier-preview is-invalid"
                      : "supplier-readonly-note batch-tier-preview"
                  }
                  aria-label={`规格 #${rowIdx + 1} 最终阶梯价预览`}
                >
                  {tierPreview.kind === "invalid" ? (
                    <>
                      <Icon name="alert" size={14} />
                      <span>{tierPreview.summary}</span>
                    </>
                  ) : (
                    <span>
                      {tierPreview.isMultiTier
                        ? "按默认折扣等比换算："
                        : "独立批发单价："}
                      <b>{tierPreview.summary}</b>
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="batch-matrix-actions">
        <button
          type="button"
          className="quote-add-tier"
          disabled={submitting || rowLimitReached}
          onClick={() =>
            dispatch({ type: "ADD_EMPTY_BATCH_ROW", baseSkuPrefix })
          }
        >
          <Icon name="plus" size={15} />
          新增空白规格行
        </button>
        <button
          type="button"
          className="supplier-outline-button"
          disabled={submitting || rowLimitReached}
          onClick={() => dispatch({ type: "COPY_BATCH_ROW", baseSkuPrefix })}
        >
          复制上一行
        </button>
      </div>
    </div>
  );
}
