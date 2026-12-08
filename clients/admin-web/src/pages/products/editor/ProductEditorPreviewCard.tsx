import { ProductThumb } from "../../../components/ProductThumb";
import { Icon, modeLabel, money } from "../../../components/ui";
import type { ProductMode } from "../../../types";
import {
  buildPreviewProduct,
  type ProductEditorState,
} from "./productEditorModel";

export interface ProductEditorPreviewCardProps {
  mode: ProductMode;
  state: Pick<
    ProductEditorState,
    | "title"
    | "category"
    | "price"
    | "stock"
    | "saleMode"
    | "condition"
    | "minOrderQty"
    | "stepQty"
    | "liveError"
  >;
  fieldError: string;
}

/** 第 3 步：买家视角实时商品预览卡与提交前校验反馈 */
export function ProductEditorPreviewCard({
  mode,
  state,
  fieldError,
}: ProductEditorPreviewCardProps) {
  const previewProduct = buildPreviewProduct(mode, state);

  return (
    <div className="editor-section preview-section">
      <div className="preview-title">
        <span>买家看到的样子</span>
        <span className="preview-chip">{modeLabel[mode]}</span>
      </div>
      <div className="buyer-preview">
        <ProductThumb product={previewProduct} large />
        <div>
          <h3>{state.title || "商品名称"}</h3>
          <div className="preview-price">
            {money(Number(state.price) || 0)}{" "}
            <small>
              {mode === "clearance" && state.saleMode === "TAKE_ALL"
                ? "整批价"
                : "起"}
            </small>
          </div>
          <p>
            {mode === "clearance"
              ? `${state.condition} · ${state.saleMode === "TAKE_ALL" ? "整批全包" : "按件出售"}`
              : `起批 ${state.minOrderQty} 件 · 每次加购 ${state.stepQty} 件`}
          </p>
          <div className="preview-skeleton">
            <i />
            <i />
            <i />
          </div>
        </div>
      </div>
      <div className="preview-checks">
        <div>
          <Icon name="check" size={16} />
          <span>商品信息已填写</span>
        </div>
        <div>
          <Icon name="check" size={16} />
          <span>
            {mode === "clearance"
              ? "成色和交付已说明"
              : "起批和阶梯价已设置"}
          </span>
        </div>
        <div>
          <Icon name="check" size={16} />
          <span>提交后进入平台审核</span>
        </div>
      </div>
      {fieldError && (
        <div className="form-error">
          <Icon name="question" size={16} />
          {fieldError}
        </div>
      )}
      {state.liveError && (
        <div className="form-error">
          <Icon name="question" size={16} />
          {state.liveError}
        </div>
      )}
    </div>
  );
}
