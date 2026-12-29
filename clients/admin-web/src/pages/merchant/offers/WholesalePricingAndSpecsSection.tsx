import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { Button, Card, Form, Input, Tag, type FormInstance } from "antd";
import type { FulfillmentMode } from "../../../types";
import type { WholesaleAntdFormValues } from "./WholesaleBasicInfoSection";
import { WholesaleVariantEditor } from "./WholesaleVariantEditor";
import {
  WHOLESALE_SPEC_NAME_MAX_LENGTH,
  WHOLESALE_SPEC_VALUE_MAX_LENGTH,
  formatDiscountTag,
  type BatchSkuRow,
  type PublishMode,
} from "./offerHelpers";
import { buildNextWholesaleTierDraft } from "./wholesaleCreateFormReducer";
import type { TierDraftInput } from "./wholesaleCreateModel";

export interface WholesalePricingAndSpecsSectionProps {
  formInstance: FormInstance<WholesaleAntdFormValues>;
  publishMode: PublishMode;
  tiers: TierDraftInput[];
  unit: string;
  basePriceNum: number;
  batchSpecKeys: string[];
  batchRows: BatchSkuRow[];
  fulfillmentMode: FulfillmentMode;
  defaultSupplierSkuCode: string;
  defaultSupplierCostYuan: string;
  baseSkuPrefix: string;
  submitting: boolean;
  succeededBatchCount: number;
  failedBatchCount: number;
  onChangeMatrix: (nextKeys: string[], nextRows: BatchSkuRow[]) => void;
  onChangeRows: (nextRows: BatchSkuRow[]) => void;
  onError: (msg: string) => void;
}

export function WholesalePricingAndSpecsSection({
  formInstance,
  publishMode,
  tiers,
  unit,
  basePriceNum,
  batchSpecKeys,
  batchRows,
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
}: WholesalePricingAndSpecsSectionProps) {
  return (
    <>
      <Card
        size="small"
        title={publishMode === "BATCH" ? "默认阶梯批发价设置" : "阶梯批发价设置"}
        extra={
          <span className="text-caption text-ink-muted">
            设置多档阶梯折扣，鼓励整箱大批量采购
          </span>
        }
        className="mb-4 border-line shadow-2xs"
      >
        <Form.List name="tiers">
          {(fields, { add, remove }) => (
            <div className="space-y-2.5">
              {fields.map((field, index) => {
                const tierPrice = Number.parseFloat(
                  tiers?.[index]?.unitPrice ?? "0",
                );
                const disc =
                  index > 0 ? formatDiscountTag(basePriceNum, tierPrice) : "";
                const unitLabel = unit || "件";
                return (
                  <div
                    key={field.key}
                    className="grid grid-cols-12 items-center gap-2"
                  >
                    <div className="col-span-5">
                      {index === 0 ? (
                        <div className="flex h-8 items-center rounded-md border border-line bg-canvas-subtle px-3 text-dense font-medium text-ink-secondary">
                          基准批发价（1 {unitLabel}起）
                        </div>
                      ) : (
                        <Form.Item name={[field.name, "threshold"]} noStyle>
                          <Input
                            prefix="满"
                            suffix={unitLabel}
                            inputMode="numeric"
                            aria-label={`新建第${index + 1}档数量`}
                          />
                        </Form.Item>
                      )}
                    </div>
                    <div className="col-span-6 flex items-center gap-1.5">
                      <Form.Item name={[field.name, "unitPrice"]} noStyle>
                        <Input
                          prefix="¥"
                          suffix={`/${unitLabel}`}
                          inputMode="decimal"
                          aria-label={`新建第${index + 1}档单价`}
                        />
                      </Form.Item>
                      {disc && (
                        <Tag
                          color="orange"
                          variant="filled"
                          className="m-0 shrink-0 text-2xs"
                        >
                          {disc}
                        </Tag>
                      )}
                    </div>
                    <div className="col-span-1 text-right">
                      <Button
                        type="text"
                        size="small"
                        danger
                        disabled={index === 0}
                        icon={<DeleteOutlined />}
                        aria-label={`移除第${index + 1}档`}
                        onClick={() => remove(field.name)}
                      />
                    </div>
                  </div>
                );
              })}

              <Button
                type="dashed"
                size="small"
                icon={<PlusOutlined />}
                disabled={fields.length >= 30}
                onClick={() =>
                  add(
                    buildNextWholesaleTierDraft(
                      formInstance.getFieldValue("tiers"),
                    ),
                  )
                }
              >
                添加阶梯价档位
              </Button>
            </div>
          )}
        </Form.List>
      </Card>

      {publishMode === "SINGLE" ? (
        <Card
          size="small"
          title="规格参数（选填，最多 10 项）"
          className="mb-4 border-line shadow-2xs"
        >
          <Form.List name="specs">
            {(fields, { add, remove }) => (
              <div className="space-y-2">
                {fields.map((field, idx) => (
                  <div
                    key={field.key}
                    className="grid grid-cols-11 items-center gap-2"
                  >
                    <div className="col-span-5">
                      <Form.Item name={[field.name, "key"]} noStyle>
                        <Input
                          maxLength={WHOLESALE_SPEC_NAME_MAX_LENGTH}
                          placeholder="规格名（如：容量 / 尺码）"
                          aria-label={`规格名${idx + 1}`}
                        />
                      </Form.Item>
                    </div>
                    <div className="col-span-5">
                      <Form.Item name={[field.name, "value"]} noStyle>
                        <Input
                          maxLength={WHOLESALE_SPEC_VALUE_MAX_LENGTH}
                          placeholder="规格值（如：500ml / 特硬五层）"
                          aria-label={`规格值${idx + 1}`}
                        />
                      </Form.Item>
                    </div>
                    <div className="col-span-1 text-right">
                      <Button
                        type="text"
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        aria-label={`删除规格${idx + 1}`}
                        onClick={() => remove(field.name)}
                      />
                    </div>
                  </div>
                ))}
                {fields.length < 10 && (
                  <Button
                    type="dashed"
                    size="small"
                    icon={<PlusOutlined />}
                    onClick={() => add({ key: "", value: "" })}
                  >
                    添加规格属性
                  </Button>
                )}
              </div>
            )}
          </Form.List>
        </Card>
      ) : (
        <div className="mb-4">
          <WholesaleVariantEditor
            batchSpecKeys={batchSpecKeys}
            batchRows={batchRows}
            tiers={tiers}
            unit={unit}
            fulfillmentMode={fulfillmentMode}
            defaultSupplierSkuCode={defaultSupplierSkuCode}
            defaultSupplierCostYuan={defaultSupplierCostYuan}
            baseSkuPrefix={baseSkuPrefix}
            submitting={submitting}
            succeededBatchCount={succeededBatchCount}
            failedBatchCount={failedBatchCount}
            onChangeMatrix={onChangeMatrix}
            onChangeRows={onChangeRows}
            onError={onError}
          />
        </div>
      )}
    </>
  );
}
