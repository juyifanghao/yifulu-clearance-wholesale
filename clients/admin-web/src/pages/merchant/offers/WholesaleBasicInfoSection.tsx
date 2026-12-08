import { useState } from "react";
import { Icon, formatCategory } from "../../../components/ui";
import type { CategoryOption } from "../../../types";
import { UNIT_MAX_LENGTH, saveRecentCustomUnit } from "../../../domain/unitDictionary";
import { UnitFieldAssist } from "../shared/UnitFieldAssist";
import { WHOLESALE_UNIT_PILLS } from "./offerHelpers";
import type {
  WholesaleCreateFormState,
  WholesaleScalarField,
} from "./wholesaleCreateFormReducer";

export interface MixedPolicySelectOption {
  id: string;
  summary: string;
}

export interface WholesaleBasicInfoSectionProps {
  form: WholesaleCreateFormState;
  selectableCategories: CategoryOption[];
  enabledMixedPolicyOptions: MixedPolicySelectOption[];
  lockedQuantityUnit: string | null;
  succeededBatchCount: number;
  defaultExpandCustomCodes: boolean;
  onFieldChange: <K extends WholesaleScalarField>(
    field: K,
    value: WholesaleCreateFormState[K],
  ) => void;
  onOpenMixedSettings: () => void;
}

export function WholesaleBasicInfoSection({
  form,
  selectableCategories,
  enabledMixedPolicyOptions,
  lockedQuantityUnit,
  succeededBatchCount,
  defaultExpandCustomCodes,
  onFieldChange,
  onOpenMixedSettings,
}: WholesaleBasicInfoSectionProps) {
  const {
    publishMode,
    title,
    appendSpecToTitle,
    category,
    unit,
    minOrderQty,
    purchaseStep,
    initialStock,
    deliveryFeeYuan,
    mixedGroupId,
    spuId,
    skuCode,
  } = form;
  const [showCustomCodes, setShowCustomCodes] = useState(
    defaultExpandCustomCodes,
  );
  const unitLocked = Boolean(lockedQuantityUnit);

  return (
    <div className="quote-editor-section quote-field-grid">
      <label className="supplier-form-field supplier-field-span-2">
        <span>
          {publishMode === "BATCH" ? "同款商品标题前缀" : "商品标题"}{" "}
          <em>*</em>
        </span>
        <input
          value={title}
          onChange={(e) => onFieldChange("title", e.target.value)}
          placeholder="例如：加厚五层瓦楞快递打包纸箱"
          aria-label="批发商品标题"
        />
      </label>
      {publishMode === "BATCH" && (
        <label className="merchant-check-chip supplier-field-span-2">
          <input
            type="checkbox"
            checked={appendSpecToTitle}
            onChange={(e) =>
              onFieldChange("appendSpecToTitle", e.target.checked)
            }
          />
          <span>自动在标题后拼接各行规格值（便于采购商检索区分）</span>
        </label>
      )}
      <label className="supplier-form-field">
        <span>
          商品分类 <em>*</em>
        </span>
        <select
          value={category}
          onChange={(e) => onFieldChange("category", e.target.value)}
          aria-label="批发商品分类"
        >
          {selectableCategories.map((item) => (
            <option key={item.code} value={item.code}>
              {item.name || formatCategory(item.code)}
            </option>
          ))}
        </select>
      </label>
      <div className="supplier-form-field">
        <span>
          计价单位 <em>*</em>
        </span>
        <input
          value={unit}
          maxLength={UNIT_MAX_LENGTH}
          readOnly={unitLocked}
          onChange={(e) => onFieldChange("unit", e.target.value)}
          onBlur={() => {
            if (!unitLocked && unit.trim()) {
              saveRecentCustomUnit(unit, "wholesale", WHOLESALE_UNIT_PILLS);
            }
          }}
          placeholder="点击下方标签或直接输入自定义单位（如：箱、公斤、米、托）"
          aria-label="计价单位"
        />
        <UnitFieldAssist
          value={unit}
          builtInUnits={WHOLESALE_UNIT_PILLS}
          storageScope="wholesale"
          disabled={unitLocked}
          lockedValue={lockedQuantityUnit}
          onSelectUnit={(next) => onFieldChange("unit", next)}
        />
      </div>
      <label className="supplier-form-field">
        <span>
          最小起批量 <em>*</em>
        </span>
        <div className="supplier-suffix-input">
          <input
            value={minOrderQty}
            inputMode="numeric"
            onChange={(e) => onFieldChange("minOrderQty", e.target.value)}
            aria-label="最小起订量"
          />
          <i>{unit || "件"}</i>
        </div>
      </label>
      <label className="supplier-form-field">
        <span>
          加购步长 <em>*</em>
        </span>
        <div className="supplier-suffix-input">
          <input
            value={purchaseStep}
            inputMode="numeric"
            onChange={(e) => onFieldChange("purchaseStep", e.target.value)}
            aria-label="加购步长"
          />
          <i>{unit || "件"}</i>
        </div>
      </label>
      {publishMode === "SINGLE" && (
        <label className="supplier-form-field">
          <span>
            初始可售库存 <em>*</em>
          </span>
          <div className="supplier-suffix-input">
            <input
              value={initialStock}
              inputMode="numeric"
              onChange={(e) => onFieldChange("initialStock", e.target.value)}
              aria-label="初始库存"
            />
            <i>{unit || "件"}</i>
          </div>
        </label>
      )}
      <label className="supplier-form-field">
        <span>
          单笔运费（元） <em>*</em>
        </span>
        <div className="supplier-prefix-input">
          <i>¥</i>
          <input
            value={deliveryFeeYuan}
            inputMode="decimal"
            onChange={(e) => onFieldChange("deliveryFeeYuan", e.target.value)}
            aria-label="单笔运费"
          />
        </div>
      </label>

      <div className="supplier-form-field supplier-field-span-2">
        <div className="mixed-select-label-row">
          <span>同店混批规则组（选填）</span>
          <button
            type="button"
            className="link-action-btn"
            onClick={onOpenMixedSettings}
          >
            管理混批规则
          </button>
        </div>
        <select
          value={mixedGroupId}
          onChange={(e) => onFieldChange("mixedGroupId", e.target.value)}
          aria-label="同店混批规则组"
        >
          <option value="">不参与混批（按单款最小起批量独立校验）</option>
          {enabledMixedPolicyOptions.map((option) => (
            <option key={option.id} value={option.id}>
              {option.summary}
            </option>
          ))}
        </select>
      </div>

      <div className="supplier-field-span-2">
        <button
          type="button"
          className="optional-toggle-btn"
          onClick={() => setShowCustomCodes((prev) => !prev)}
        >
          <span>
            {publishMode === "BATCH"
              ? `同款共用款号（${spuId}）`
              : `款号与店内货号（自动生成 ${skuCode}）`}
          </span>
          <Icon name="chevron" size={14} />
        </button>
        {showCustomCodes && (
          <div className="quote-field-grid mt-10">
            <label className="supplier-form-field">
              <span>同款款号</span>
              <input
                value={spuId}
                readOnly={succeededBatchCount > 0}
                onChange={(e) => onFieldChange("spuId", e.target.value)}
                placeholder="同款多规格共用款号"
                aria-label="SPU编码"
              />
            </label>
            {publishMode === "SINGLE" && (
              <label className="supplier-form-field">
                <span>店内规格货号</span>
                <input
                  value={skuCode}
                  onChange={(e) => onFieldChange("skuCode", e.target.value)}
                  placeholder="店内唯一的规格货号"
                  aria-label="SKU编码"
                />
              </label>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
