import { CheckCircleOutlined } from "@ant-design/icons";
import { Alert, Card, Tag } from "antd";
import { ProductThumb } from "../../../components/ProductThumb";
import type { ProductMode } from "../../../types";
import { modeLabel, money } from "../../../utils/format";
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

/** 第 3 步：买家视角实时商品预览卡与提交前校验反馈（Ant Design v6 Card + Alert） */
export function ProductEditorPreviewCard({
  mode,
  state,
  fieldError,
}: ProductEditorPreviewCardProps) {
  const previewProduct = buildPreviewProduct(mode, state);

  return (
    <div className="space-y-4">
      <Card
        size="small"
        title="买家看到的样子"
        extra={
          <Tag color={mode === "clearance" ? "orange" : "blue"} className="m-0">
            {modeLabel[mode]}
          </Tag>
        }
        className="border-line bg-canvas-subtle"
      >
        <div className="flex items-start gap-4">
          <ProductThumb product={previewProduct} large />
          <div className="min-w-0 flex-1 space-y-1.5">
            <h3 className="m-0 text-base font-bold text-ink-primary">
              {state.title || "商品名称"}
            </h3>
            <div className="flex items-baseline gap-1.5">
              <strong className="text-lg font-bold text-brand-platform">
                {money(Number(state.price) || 0)}
              </strong>
              <span className="text-caption text-ink-muted">
                {mode === "clearance" && state.saleMode === "TAKE_ALL"
                  ? "整批价"
                  : "起"}
              </span>
            </div>
            <p className="m-0 text-console text-ink-secondary">
              {mode === "clearance"
                ? `${state.condition} · ${state.saleMode === "TAKE_ALL" ? "整批全包" : "按件出售"}`
                : `起批 ${state.minOrderQty} 件 · 每次加购 ${state.stepQty} 件`}
            </p>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-console text-ink-secondary">
          <CheckCircleOutlined className="text-status-success" />
          <span>商品信息已填写</span>
        </div>
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-console text-ink-secondary">
          <CheckCircleOutlined className="text-status-success" />
          <span>
            {mode === "clearance" ? "成色和交付已说明" : "起批和阶梯价已设置"}
          </span>
        </div>
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-console text-ink-secondary">
          <CheckCircleOutlined className="text-status-success" />
          <span>提交后进入平台审核</span>
        </div>
      </div>

      {fieldError && <Alert type="warning" showIcon title={fieldError} />}
      {state.liveError && (
        <Alert type="error" showIcon title={state.liveError} />
      )}
    </div>
  );
}
