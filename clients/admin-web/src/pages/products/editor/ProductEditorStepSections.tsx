import { Icon } from "../../../components/ui";
import type { ProductMode } from "../../../types";
import {
  CLEARANCE_CONDITION_OPTIONS,
  DEMO_WHOLESALE_SKU_TEMPLATES,
  PRODUCT_EDITOR_CATEGORIES,
  formatWholesaleSkuDefaultPrice,
  type ProductEditorSaleMode,
  type ProductEditorState,
  type ProductEditorTextField,
} from "./productEditorModel";

export interface ProductEditorBasicStepProps {
  mode: ProductMode;
  state: Pick<ProductEditorState, "title" | "category" | "imageFile">;
  onFieldChange: (field: ProductEditorTextField, value: string) => void;
  onImageFileChange: (file: File | null) => void;
}

/** 第 1 步：商品基础信息与主图上传 */
export function ProductEditorBasicStep({
  mode,
  state,
  onFieldChange,
  onImageFileChange,
}: ProductEditorBasicStepProps) {
  return (
    <div className="editor-section">
      <div className="form-grid">
        <label className="form-field full">
          <span>商品名称 <em>*</em></span>
          <input
            value={state.title}
            onChange={(e) => onFieldChange("title", e.target.value)}
            placeholder={
              mode === "clearance"
                ? "例如：商用四门冷柜 2024 年库存尾货"
                : "例如：家用收纳箱 透明款 60L"
            }
          />
          <small>建议包含品牌、规格和商品状态，最多 60 个字</small>
        </label>
        <label className="form-field">
          <span>商品类目 <em>*</em></span>
          <select
            value={state.category}
            onChange={(e) => onFieldChange("category", e.target.value)}
          >
            {PRODUCT_EDITOR_CATEGORIES.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span>主图 <em>*</em></span>
          <label className="upload-box">
            <input
              type="file"
              accept="image/png,image/jpeg"
              onChange={(event) => onImageFileChange(event.target.files?.[0] ?? null)}
              hidden
            />
            <Icon name="plus" size={22} />
            <span>{state.imageFile ? state.imageFile.name : "上传图片"}</span>
            <small>PNG/JPG，最大 2MiB</small>
          </label>
        </label>
      </div>
      <div className="form-section-title">商品图片</div>
      <div className="upload-grid">
        <div className="upload-box upload-main">
          <Icon name="plus" size={22} />
          <span>添加主图</span>
          <small>第一张作为封面</small>
        </div>
        <div className="upload-box">
          <Icon name="plus" size={20} />
          <span>添加图片</span>
        </div>
        <div className="upload-box">
          <Icon name="plus" size={20} />
          <span>添加图片</span>
        </div>
      </div>
    </div>
  );
}

export interface ProductEditorClearanceStepProps {
  state: Pick<
    ProductEditorState,
    "saleMode" | "price" | "stock" | "condition" | "assetRef" | "defects"
  >;
  onSaleModeChange: (saleMode: ProductEditorSaleMode) => void;
  onFieldChange: (field: ProductEditorTextField, value: string) => void;
}

/** 第 2 步（清仓模式）：售卖方式、资产编号、成色与瑕疵披露 */
export function ProductEditorClearanceStep({
  state,
  onSaleModeChange,
  onFieldChange,
}: ProductEditorClearanceStepProps) {
  return (
    <div className="editor-section">
      <div className="mode-selector">
        <button
          type="button"
          className={state.saleMode === "PIECE" ? "selected" : ""}
          onClick={() => onSaleModeChange("PIECE")}
        >
          <span className="mode-icon">
            <Icon name="box" size={19} />
          </span>
          <span>
            <b>按件出售</b>
            <small>每件单独定价，买家可以选择数量</small>
          </span>
          <i>{state.saleMode === "PIECE" ? "✓" : ""}</i>
        </button>
        <button
          type="button"
          className={state.saleMode === "TAKE_ALL" ? "selected" : ""}
          onClick={() => onSaleModeChange("TAKE_ALL")}
        >
          <span className="mode-icon mode-purple">
            <Icon name="shop" size={19} />
          </span>
          <span>
            <b>整批全包</b>
            <small>整批资产一起出售，只能一次买下</small>
          </span>
          <i>{state.saleMode === "TAKE_ALL" ? "✓" : ""}</i>
        </button>
      </div>
      <div className="form-grid">
        <label className="form-field">
          <span>{state.saleMode === "PIECE" ? "单件价格" : "整批价格"} <em>*</em></span>
          <div className="input-prefix">
            <i>¥</i>
            <input
              value={state.price}
              onChange={(e) => onFieldChange("price", e.target.value)}
              placeholder="0.00"
              inputMode="decimal"
            />
          </div>
        </label>
        <label className="form-field">
          <span>{state.saleMode === "PIECE" ? "可售数量" : "批次数量"} <em>*</em></span>
          <input
            value={state.stock}
            onChange={(e) => onFieldChange("stock", e.target.value)}
            type="number"
            min="1"
          />
          <small>{state.saleMode === "TAKE_ALL" ? "整批商品固定为 1 批" : "只能填写整数"}</small>
        </label>
        <label className="form-field">
          <span>商品状态</span>
          <select
            value={state.condition}
            onChange={(e) => onFieldChange("condition", e.target.value)}
          >
            {CLEARANCE_CONDITION_OPTIONS.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span>交付方式</span>
          <div className="check-group">
            <label>
              <input type="checkbox" defaultChecked />
              物流配送
            </label>
            <label>
              <input type="checkbox" defaultChecked />
              到店自提
            </label>
          </div>
        </label>
      </div>
      <label className="form-field full">
        <span>资产编号 <em>*</em></span>
        <input
          value={state.assetRef}
          onChange={(event) => onFieldChange("assetRef", event.target.value)}
          placeholder="例如：EQ-2026-0001"
        />
      </label>
      <label className="form-field full">
        <span>成色与瑕疵说明 <em>*</em></span>
        <textarea
          value={state.defects}
          onChange={(event) => onFieldChange("defects", event.target.value)}
          placeholder="请写清楚使用情况、外观瑕疵、是否能正常使用以及买家需要注意的事项。"
          rows={4}
        />
      </label>
    </div>
  );
}

export interface ProductEditorWholesaleStepProps {
  state: Pick<ProductEditorState, "price" | "stock" | "minOrderQty" | "stepQty">;
  priceCents: number | null;
  onFieldChange: (field: ProductEditorTextField, value: string) => void;
}

/** 第 2 步（批发模式）：基础价格、库存、起批量、规格 SKU 与阶梯价 */
export function ProductEditorWholesaleStep({
  state,
  priceCents,
  onFieldChange,
}: ProductEditorWholesaleStepProps) {
  const tierRows: ReadonlyArray<readonly [number, string, string]> = [
    [20, state.price || "9.80", ""],
    [100, "8.90", "9%"],
    [500, "7.80", "20%"],
  ];

  return (
    <div className="editor-section">
      <div className="form-grid">
        <label className="form-field">
          <span>基础价格 <em>*</em></span>
          <div className="input-prefix">
            <i>¥</i>
            <input
              value={state.price}
              onChange={(e) => onFieldChange("price", e.target.value)}
              placeholder="0.00"
            />
          </div>
        </label>
        <label className="form-field">
          <span>可售库存 <em>*</em></span>
          <input
            value={state.stock}
            onChange={(e) => onFieldChange("stock", e.target.value)}
            type="number"
            min="1"
          />
        </label>
        <label className="form-field">
          <span>起批量 <em>*</em></span>
          <div className="input-suffix">
            <input
              value={state.minOrderQty}
              onChange={(e) => onFieldChange("minOrderQty", e.target.value)}
              type="number"
            />
            <i>件起</i>
          </div>
        </label>
        <label className="form-field">
          <span>购买倍数 <em>*</em></span>
          <div className="input-suffix">
            <input
              value={state.stepQty}
              onChange={(e) => onFieldChange("stepQty", e.target.value)}
              type="number"
            />
            <i>件/份</i>
          </div>
        </label>
      </div>
      <div className="form-section-title row-title">
        <span>规格与 SKU</span>
        <button type="button" className="text-button">
          <Icon name="plus" size={15} />
          添加规格
        </button>
      </div>
      <div className="sku-editor">
        <div className="sku-head">
          <span>颜色</span>
          <span>规格</span>
          <span>SKU 编码</span>
          <span>价格</span>
          <span>库存</span>
          <span>操作</span>
        </div>
        {DEMO_WHOLESALE_SKU_TEMPLATES.map((sku, index) => (
          <div className="sku-row" key={sku}>
            <input value={sku.split(" / ")[0]} readOnly />
            <input value={sku.split(" / ")[1]} readOnly />
            <input defaultValue={`SH-${index + 1}001`} />
            <input defaultValue={formatWholesaleSkuDefaultPrice(state.price, priceCents, index)} />
            <input defaultValue={index === 0 ? state.stock : "600"} />
            <button type="button" className="icon-button small">
              <Icon name="more" size={16} />
            </button>
          </div>
        ))}
      </div>
      <div className="tier-table">
        <div className="form-section-title">
          <span>阶梯价格</span>
          <small>每个 SKU 可以单独设置</small>
        </div>
        <div className="tier-row tier-head">
          <span>购买数量</span>
          <span>单价</span>
          <span>节省</span>
        </div>
        {tierRows.map(([qty, amount, save]) => (
          <div className="tier-row" key={qty}>
            <span>≥ {qty} 件</span>
            <input defaultValue={amount} />
            <span className="save-tag">{save || "基础价"}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
