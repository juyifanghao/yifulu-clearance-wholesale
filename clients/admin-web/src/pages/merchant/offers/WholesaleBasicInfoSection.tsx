import { Button, Card, Checkbox, Form, Input, Select } from "antd";
import {
  UNIT_MAX_LENGTH,
  saveRecentCustomUnit,
} from "../../../domain/unitDictionary";
import type {
  CategoryOption,
  DeliveryMethod,
  FulfillmentMode,
} from "../../../types";
import { formatCategory } from "../../../utils/format";
import { UnitFieldAssist } from "../shared/UnitFieldAssist";
import {
  WHOLESALE_CODE_MAX_LENGTH,
  WHOLESALE_TITLE_MAX_LENGTH,
  WHOLESALE_UNIT_PILLS,
  type PublishMode,
} from "./offerHelpers";
import type { SpecPairInput, TierDraftInput } from "./wholesaleCreateModel";

export interface WholesaleAntdFormValues {
  publishMode: PublishMode;
  appendSpecToTitle: boolean;
  category: string;
  title: string;
  spuId: string;
  skuCode: string;
  mixedGroupId: string;
  unit: string;
  baseUnit: string;
  unitsPerPackage: string;
  sampleUnitPriceYuan: string;
  maxSampleQty: string;
  minOrderQty: string;
  purchaseStep: string;
  tiers: TierDraftInput[];
  specs: SpecPairInput[];
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
  deliveryMethods: DeliveryMethod[];
  deliveryFeeYuan: string;
  initialStock: string;
  description: string;
}

export interface WholesaleBasicInfoSectionProps {
  publishMode: PublishMode;
  unit: string;
  spuId: string;
  skuCode: string;
  selectableCategories: CategoryOption[];
  lockedQuantityUnit: string | null;
  enabledMixedPolicyOptions: Array<{ id: string; summary: string }>;
  showCustomCodes: boolean;
  succeededBatchCount: number;
  onSelectUnit: (nextUnit: string) => void;
  onOpenMixedSettings: () => void;
  onToggleCustomCodes: () => void;
}

export function WholesaleBasicInfoSection({
  publishMode,
  unit,
  spuId,
  skuCode,
  selectableCategories,
  lockedQuantityUnit,
  enabledMixedPolicyOptions,
  showCustomCodes,
  succeededBatchCount,
  onSelectUnit,
  onOpenMixedSettings,
  onToggleCustomCodes,
}: WholesaleBasicInfoSectionProps) {
  return (
    <Card
      size="small"
      title="基础属性与混批规则"
      className="mb-4 border-line shadow-2xs"
    >
      <Form.Item
        name="title"
        label={publishMode === "BATCH" ? "同款商品标题前缀" : "商品标题"}
        required
      >
        <Input
          maxLength={WHOLESALE_TITLE_MAX_LENGTH}
          placeholder="例如：加厚五层瓦楞快递打包纸箱"
          aria-label="批发商品标题"
        />
      </Form.Item>

      {publishMode === "BATCH" && (
        <Form.Item name="appendSpecToTitle" valuePropName="checked">
          <Checkbox>
            自动在标题后拼接各行规格值（便于采购商检索区分）
          </Checkbox>
        </Form.Item>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Form.Item name="category" label="商品分类" required>
          <Select
            aria-label="批发商品分类"
            options={selectableCategories.map((item) => ({
              value: item.code,
              label: item.name || formatCategory(item.code),
            }))}
          />
        </Form.Item>

        <Form.Item name="unit" label="计价单位" required>
          <Input
            maxLength={UNIT_MAX_LENGTH}
            readOnly={Boolean(lockedQuantityUnit)}
            aria-label="计价单位"
            placeholder="如：箱、件、包、公斤"
            onBlur={() => {
              if (!lockedQuantityUnit && unit.trim()) {
                saveRecentCustomUnit(unit, "wholesale", WHOLESALE_UNIT_PILLS);
              }
            }}
          />
        </Form.Item>
      </div>

      <div className="-mt-2 mb-3">
        <UnitFieldAssist
          value={unit}
          builtInUnits={WHOLESALE_UNIT_PILLS}
          storageScope="wholesale"
          disabled={Boolean(lockedQuantityUnit)}
          lockedValue={lockedQuantityUnit}
          onSelectUnit={onSelectUnit}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Form.Item name="minOrderQty" label="最小起批量" required>
          <Input
            inputMode="numeric"
            suffix={unit || "件"}
            aria-label="最小起订量"
          />
        </Form.Item>

        <Form.Item name="purchaseStep" label="加购步长" required>
          <Input
            inputMode="numeric"
            suffix={unit || "件"}
            aria-label="加购步长"
          />
        </Form.Item>

        {publishMode === "SINGLE" && (
          <Form.Item name="initialStock" label="初始可售库存" required>
            <Input
              inputMode="numeric"
              suffix={unit || "件"}
              aria-label="初始库存"
            />
          </Form.Item>
        )}

        <Form.Item name="deliveryFeeYuan" label="单笔运费（元）" required>
          <Input prefix="¥" inputMode="decimal" aria-label="单笔运费" />
        </Form.Item>
      </div>

      <div className="mb-3 rounded-lg border border-line bg-canvas-subtle p-3">
        <div className="mb-2 text-dense font-semibold text-ink-primary">
          双层包装换算与拿样策略（选填）
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Form.Item name="baseUnit" label="基础计量单位（选填）">
            <Input
              maxLength={UNIT_MAX_LENGTH}
              aria-label="基础计量单位"
              placeholder="如：瓶、支、袋"
            />
          </Form.Item>
          <Form.Item
            name="unitsPerPackage"
            label={`每 ${unit || "销售单位"} 含基础单位数（选填）`}
            extra="1~100000 的整数"
          >
            <Input
              inputMode="numeric"
              aria-label="包装换算比"
              placeholder="如：24"
            />
          </Form.Item>
          <Form.Item
            name="sampleUnitPriceYuan"
            label="拿样单价（元，选填）"
            extra="须同时填单价与限购数"
          >
            <Input
              prefix="¥"
              inputMode="decimal"
              aria-label="拿样单价"
              placeholder="留空不支持拿样"
            />
          </Form.Item>
          <Form.Item
            name="maxSampleQty"
            label="单次最大拿样件数（1~20，选填）"
          >
            <Input
              inputMode="numeric"
              suffix={unit || "件"}
              aria-label="单次最大拿样件数"
              placeholder="如：2"
            />
          </Form.Item>
        </div>
      </div>

      <Form.Item
        name="mixedGroupId"
        label={
          <div className="flex w-full items-center justify-between gap-2">
            <span>同店混批规则组（选填）</span>
            <Button
              type="link"
              size="small"
              className="h-auto p-0"
              onClick={onOpenMixedSettings}
            >
              管理混批规则
            </Button>
          </div>
        }
      >
        <Select
          aria-label="同店混批规则组"
          options={[
            {
              value: "",
              label: "不参与混批（按单款最小起批量独立校验）",
            },
            ...enabledMixedPolicyOptions.map((opt) => ({
              value: opt.id,
              label: opt.summary,
            })),
          ]}
        />
      </Form.Item>

      <Button
        type="link"
        size="small"
        className="h-auto p-0 text-dense"
        onClick={onToggleCustomCodes}
      >
        {publishMode === "BATCH"
          ? `同款共用款号（${spuId}）`
          : `款号与店内货号（自动生成 ${skuCode}）`}{" "}
        {showCustomCodes ? "▴" : "▾"}
      </Button>

      {showCustomCodes && (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Form.Item name="spuId" label="同款款号" className="mb-0">
            <Input
              readOnly={succeededBatchCount > 0}
              maxLength={WHOLESALE_CODE_MAX_LENGTH}
              placeholder="同款多规格共用款号"
              aria-label="SPU编码"
            />
          </Form.Item>
          {publishMode === "SINGLE" && (
            <Form.Item name="skuCode" label="店内规格货号" className="mb-0">
              <Input
                maxLength={WHOLESALE_CODE_MAX_LENGTH}
                placeholder="店内唯一的规格货号"
                aria-label="SKU编码"
              />
            </Form.Item>
          )}
        </div>
      )}
    </Card>
  );
}
