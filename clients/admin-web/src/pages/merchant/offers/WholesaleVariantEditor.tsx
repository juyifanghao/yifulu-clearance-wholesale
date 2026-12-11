import { useState } from "react";
import { CopyOutlined, DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Input, Space, Tag } from "antd";
import { shortCode } from "../../../utils/format";
import {
  WHOLESALE_CODE_MAX_LENGTH,
  WHOLESALE_SPEC_NAME_MAX_LENGTH,
  WHOLESALE_SPEC_VALUE_MAX_LENGTH,
  type BatchSkuRow,
} from "./offerHelpers";
import type { WholesaleCreateFormState } from "./wholesaleCreateFormReducer";
import {
  buildBatchRowTierPreview,
  parsePreviewWholesaleTiers,
  type TierDraftInput,
} from "./wholesaleBatchPricing";
import {
  MAX_BATCH_SKU_ROWS,
  MAX_BATCH_SPEC_DIMENSIONS,
  addBatchDimension,
  appendEmptyBatchRow,
  duplicateBatchRow,
  patchBatchRow,
  removeBatchDimension,
  removeBatchRowById,
} from "./wholesaleCreateModel";

export interface WholesaleVariantEditorProps {
  batchSpecKeys: string[];
  batchRows: BatchSkuRow[];
  tiers: TierDraftInput[];
  unit: string;
  fulfillmentMode: WholesaleCreateFormState["fulfillmentMode"];
  defaultSupplierSkuCode: string;
  defaultSupplierCostYuan: string;
  baseSkuPrefix: string;
  submitting: boolean;
  succeededBatchCount: number;
  failedBatchCount: number;
  onChangeMatrix: (nextKeys: string[], nextRows: BatchSkuRow[]) => void;
  onChangeRows: (nextRows: BatchSkuRow[]) => void;
  onError: (message: string) => void;
}

export function WholesaleVariantEditor({
  batchSpecKeys,
  batchRows,
  tiers,
  unit,
  fulfillmentMode,
  defaultSupplierSkuCode,
  defaultSupplierCostYuan,
  baseSkuPrefix,
  submitting,
  succeededBatchCount,
  failedBatchCount,
  onChangeMatrix,
  onChangeRows,
  onError,
}: WholesaleVariantEditorProps) {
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
    onChangeMatrix(result.nextKeys, result.nextRows);
    setNewSpecDimInput("");
  };

  const handleRemoveDimension = (dimKey: string) => {
    const result = removeBatchDimension(batchSpecKeys, batchRows, dimKey);
    if (!result.changed) return;
    onChangeMatrix(result.nextKeys, result.nextRows);
  };

  return (
    <Card
      size="small"
      title={`批量添加规格矩阵（${batchRows.length} 个）`}
      extra={
        <span className="text-caption text-ink-muted">
          {failedBatchCount > 0
            ? "修正标红失败行后可单独幂等重试"
            : "填写独立首档价时，后续阶梯按默认折扣比例自动换算"}
        </span>
      }
      className="border-line shadow-2xs"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-canvas-subtle p-2.5">
          <Space size={[6, 6]} wrap>
            {batchSpecKeys.map((dim) => (
              <Tag
                key={dim}
                color="orange"
                closable={
                  batchSpecKeys.length > 1 &&
                  succeededBatchCount === 0 &&
                  !submitting
                }
                onClose={(e) => {
                  e.preventDefault();
                  handleRemoveDimension(dim);
                }}
                className="m-0 font-medium"
              >
                {dim}
              </Tag>
            ))}
          </Space>

          {batchSpecKeys.length < MAX_BATCH_SPEC_DIMENSIONS &&
            succeededBatchCount === 0 && (
              <div className="flex items-center gap-1.5">
                <Input
                  size="small"
                  value={newSpecDimInput}
                  maxLength={WHOLESALE_SPEC_NAME_MAX_LENGTH}
                  onChange={(e) => {
                    onError("");
                    setNewSpecDimInput(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddDimension();
                    }
                  }}
                  placeholder="新增维度（如：层数 / 颜色）"
                  aria-label="新增规格维度名称"
                  className="w-48"
                />
                <Button size="small" onClick={handleAddDimension}>
                  + 添加维度
                </Button>
              </div>
            )}
        </div>

        <div className="space-y-2.5">
          {batchRows.map((row, rowIdx) => {
            const locked =
              row.status === "SUCCESS" || row.status === "SUBMITTING";
            const tierPreview = buildBatchRowTierPreview(
              previewSharedTiers,
              row.overrideBasePriceYuan,
            );
            return (
              <div
                key={row.rowId}
                className={[
                  "space-y-2.5 rounded-lg border p-3",
                  row.status === "FAILED"
                    ? "border-status-danger bg-status-danger-soft"
                    : row.status === "SUCCESS"
                      ? "border-status-success bg-status-success-soft"
                      : "border-line bg-canvas-subtle",
                ].join(" ")}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <strong className="text-console text-ink-primary">
                      规格 #{rowIdx + 1}
                    </strong>
                    {row.status === "SUCCESS" && (
                      <Tag color="success" variant="filled" className="m-0">
                        已发布{" "}
                        {row.createdOfferId
                          ? `#${shortCode(row.createdOfferId, 6)}`
                          : ""}
                      </Tag>
                    )}
                    {row.status === "SUBMITTING" && (
                      <Tag color="processing" variant="filled" className="m-0">
                        提交中…
                      </Tag>
                    )}
                    {row.status === "FAILED" && (
                      <Tag color="error" variant="filled" className="m-0">
                        {row.errorMsg || "提交失败"}
                      </Tag>
                    )}
                    {row.status === "IDLE" && (
                      <Tag color="default" variant="filled" className="m-0">
                        待提交
                      </Tag>
                    )}
                  </div>

                  <Space size={4}>
                    <Button
                      type="link"
                      size="small"
                      icon={<CopyOutlined />}
                      disabled={submitting || rowLimitReached}
                      onClick={() =>
                        onChangeRows(
                          duplicateBatchRow(
                            batchRows,
                            baseSkuPrefix,
                            batchSpecKeys,
                            rowIdx,
                          ),
                        )
                      }
                    >
                      复制本行
                    </Button>
                    <Button
                      type="text"
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      disabled={locked || batchRows.length <= 1 || submitting}
                      aria-label={`删除第${rowIdx + 1}行规格`}
                      onClick={() =>
                        onChangeRows(removeBatchRowById(batchRows, row.rowId))
                      }
                    />
                  </Space>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {batchSpecKeys.map((dimKey) => (
                    <div key={dimKey}>
                      <div className="mb-1 text-caption font-medium text-ink-secondary">
                        {dimKey} <span className="text-status-danger">*</span>
                      </div>
                      <Input
                        value={row.specValues[dimKey] ?? ""}
                        disabled={locked}
                        maxLength={WHOLESALE_SPEC_VALUE_MAX_LENGTH}
                        placeholder={`填写${dimKey}`}
                        onChange={(e) => {
                          onError("");
                          onChangeRows(
                            patchBatchRow(batchRows, row.rowId, (curr) => ({
                              specValues: {
                                ...curr.specValues,
                                [dimKey]: e.target.value,
                              },
                            })),
                          );
                        }}
                      />
                    </div>
                  ))}

                  <div>
                    <div className="mb-1 text-caption font-medium text-ink-secondary">
                      SKU 货号 <span className="text-status-danger">*</span>
                    </div>
                    <Input
                      value={row.skuCode}
                      disabled={locked}
                      maxLength={WHOLESALE_CODE_MAX_LENGTH}
                      placeholder="店内唯一货号"
                      onChange={(e) => {
                        onError("");
                        onChangeRows(
                          patchBatchRow(batchRows, row.rowId, () => ({
                            skuCode: e.target.value,
                          })),
                        );
                      }}
                    />
                  </div>

                  <div>
                    <div className="mb-1 text-caption font-medium text-ink-secondary">
                      独立首档价（选填）
                    </div>
                    <Input
                      prefix="¥"
                      value={row.overrideBasePriceYuan}
                      disabled={locked}
                      inputMode="decimal"
                      aria-label={`第${rowIdx + 1}行独立首档价`}
                      placeholder={`默认 ${defaultBasePriceYuan || "—"}`}
                      onChange={(e) => {
                        onError("");
                        onChangeRows(
                          patchBatchRow(batchRows, row.rowId, () => ({
                            overrideBasePriceYuan: e.target.value,
                          })),
                        );
                      }}
                    />
                  </div>

                  <div>
                    <div className="mb-1 text-caption font-medium text-ink-secondary">
                      初始库存（{unit || "件"}）{" "}
                      <span className="text-status-danger">*</span>
                    </div>
                    <Input
                      value={row.stock}
                      disabled={locked}
                      inputMode="numeric"
                      onChange={(e) => {
                        onError("");
                        onChangeRows(
                          patchBatchRow(batchRows, row.rowId, () => ({
                            stock: e.target.value,
                          })),
                        );
                      }}
                    />
                  </div>

                  {fulfillmentMode === "SUPPLIER_DROPSHIP" && (
                    <>
                      <div>
                        <div className="mb-1 text-caption font-medium text-ink-secondary">
                          厂家货号（选填）
                        </div>
                        <Input
                          value={row.supplierSkuCode}
                          disabled={locked}
                          maxLength={WHOLESALE_CODE_MAX_LENGTH}
                          placeholder={defaultSupplierSkuCode || "对应厂家SKU"}
                          onChange={(e) => {
                            onError("");
                            onChangeRows(
                              patchBatchRow(batchRows, row.rowId, () => ({
                                supplierSkuCode: e.target.value,
                              })),
                            );
                          }}
                        />
                      </div>

                      <div>
                        <div className="mb-1 text-caption font-medium text-ink-secondary">
                          代发结算底价（选填）
                        </div>
                        <Input
                          prefix="¥"
                          value={row.overrideSupplierCostYuan}
                          disabled={locked}
                          inputMode="decimal"
                          aria-label={`第${rowIdx + 1}行代发结算底价`}
                          placeholder={
                            defaultSupplierCostYuan.trim()
                              ? `默认 ${defaultSupplierCostYuan.trim()}`
                              : "留空沿用公共底价"
                          }
                          onChange={(e) => {
                            onError("");
                            onChangeRows(
                              patchBatchRow(batchRows, row.rowId, () => ({
                                overrideSupplierCostYuan: e.target.value,
                              })),
                            );
                          }}
                        />
                      </div>
                    </>
                  )}
                </div>

                {tierPreview && (
                  <Alert
                    type={tierPreview.kind === "invalid" ? "error" : "info"}
                    showIcon
                    aria-label={`规格 #${rowIdx + 1} 最终阶梯价预览`}
                    title={
                      tierPreview.kind === "invalid"
                        ? tierPreview.summary
                        : `${
                            tierPreview.isMultiTier
                              ? "按默认折扣等比换算："
                              : "独立批发单价："
                          }${tierPreview.summary}`
                    }
                  />
                )}
              </div>
            );
          })}
        </div>

        <Space size={8} wrap>
          <Button
            type="dashed"
            size="small"
            icon={<PlusOutlined />}
            disabled={submitting || rowLimitReached}
            onClick={() =>
              onChangeRows(
                appendEmptyBatchRow(batchRows, baseSkuPrefix, batchSpecKeys),
              )
            }
          >
            新增空白规格行
          </Button>
          <Button
            size="small"
            disabled={submitting || rowLimitReached}
            onClick={() =>
              onChangeRows(
                duplicateBatchRow(batchRows, baseSkuPrefix, batchSpecKeys),
              )
            }
          >
            复制上一行
          </Button>
        </Space>
      </div>
    </Card>
  );
}
