import { PlusOutlined } from "@ant-design/icons";
import {
  Button,
  Checkbox,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Table,
  Tag,
} from "antd";
import { ConsoleEvidenceUpload } from "../../../components/console/ConsoleEvidenceUpload";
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

/** 第 1 步：商品基础信息与主图上传（Ant Design v6 + ConsoleEvidenceUpload） */
export function ProductEditorBasicStep({
  mode,
  state,
  onFieldChange,
  onImageFileChange,
}: ProductEditorBasicStepProps) {
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1 text-console font-medium text-ink-primary">
          商品名称 <span className="text-status-danger">*</span>
        </div>
        <Input
          value={state.title}
          onChange={(e) => onFieldChange("title", e.target.value)}
          placeholder={
            mode === "clearance"
              ? "例如：商用四门冷柜 2024 年库存尾货"
              : "例如：家用收纳箱 透明款 60L"
          }
        />
        <div className="mt-1 text-caption text-ink-muted">
          建议包含品牌、规格和商品状态，最多 60 个字
        </div>
      </div>

      <div>
        <div className="mb-1 text-console font-medium text-ink-primary">
          商品类目 <span className="text-status-danger">*</span>
        </div>
        <Select
          value={state.category}
          onChange={(val) => onFieldChange("category", val)}
          className="w-full sm:w-72"
          options={PRODUCT_EDITOR_CATEGORIES.map((item) => ({
            label: item,
            value: item,
          }))}
        />
      </div>

      <div>
        <div className="mb-1.5 text-console font-medium text-ink-primary">
          商品主图 <span className="text-status-danger">*</span>
        </div>
        <ConsoleEvidenceUpload
          value={state.imageFile}
          onChange={onImageFileChange}
          acceptMode="image"
          title="点击选择或拖拽商品主图到此处"
          hint="支持 JPG / PNG / WebP，单个文件不超过 2MB"
        />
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
    <div className="space-y-4">
      <Radio.Group
        value={state.saleMode}
        onChange={(e) =>
          onSaleModeChange(e.target.value as ProductEditorSaleMode)
        }
        className="w-full"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label
            className={[
              "flex cursor-pointer flex-col gap-1 rounded-lg border p-3 transition",
              state.saleMode === "PIECE"
                ? "border-brand-platform bg-brand-platform-soft"
                : "border-line bg-surface",
            ].join(" ")}
          >
            <Radio value="PIECE">
              <strong className="text-console">按件出售</strong>
            </Radio>
            <span className="text-caption text-ink-muted">
              每件单独定价，买家可以选择数量
            </span>
          </label>
          <label
            className={[
              "flex cursor-pointer flex-col gap-1 rounded-lg border p-3 transition",
              state.saleMode === "TAKE_ALL"
                ? "border-brand-platform bg-brand-platform-soft"
                : "border-line bg-surface",
            ].join(" ")}
          >
            <Radio value="TAKE_ALL">
              <strong className="text-console">整批全包</strong>
            </Radio>
            <span className="text-caption text-ink-muted">
              整批资产一起出售，只能一次买下
            </span>
          </label>
        </div>
      </Radio.Group>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <div className="mb-1 text-console font-medium text-ink-primary">
            {state.saleMode === "PIECE" ? "单件价格" : "整批价格"}{" "}
            <span className="text-status-danger">*</span>
          </div>
          <Input
            prefix="¥"
            value={state.price}
            onChange={(e) => onFieldChange("price", e.target.value)}
            placeholder="0.00"
            inputMode="decimal"
          />
        </div>

        <div>
          <div className="mb-1 text-console font-medium text-ink-primary">
            {state.saleMode === "PIECE" ? "可售数量" : "批次数量"}{" "}
            <span className="text-status-danger">*</span>
          </div>
          <InputNumber
            min={1}
            precision={0}
            value={state.stock ? Number(state.stock) : null}
            onChange={(val) =>
              onFieldChange("stock", val == null ? "" : String(val))
            }
            className="w-full"
          />
          <div className="mt-1 text-caption text-ink-muted">
            {state.saleMode === "TAKE_ALL"
              ? "整批商品固定为 1 批"
              : "只能填写整数"}
          </div>
        </div>

        <div>
          <div className="mb-1 text-console font-medium text-ink-primary">
            商品状态
          </div>
          <Select
            value={state.condition}
            onChange={(val) => onFieldChange("condition", val)}
            className="w-full"
            options={CLEARANCE_CONDITION_OPTIONS.map((item) => ({
              label: item,
              value: item,
            }))}
          />
        </div>

        <div>
          <div className="mb-1.5 text-console font-medium text-ink-primary">
            交付方式
          </div>
          <Space size={12}>
            <Checkbox defaultChecked>物流配送</Checkbox>
            <Checkbox defaultChecked>到店自提</Checkbox>
          </Space>
        </div>
      </div>

      <div>
        <div className="mb-1 text-console font-medium text-ink-primary">
          资产编号 <span className="text-status-danger">*</span>
        </div>
        <Input
          value={state.assetRef}
          onChange={(event) => onFieldChange("assetRef", event.target.value)}
          placeholder="例如：EQ-2026-0001"
        />
      </div>

      <div>
        <div className="mb-1 text-console font-medium text-ink-primary">
          成色与瑕疵说明 <span className="text-status-danger">*</span>
        </div>
        <Input.TextArea
          rows={4}
          value={state.defects}
          onChange={(event) => onFieldChange("defects", event.target.value)}
          placeholder="请写清楚使用情况、外观瑕疵、是否能正常使用以及买家需要注意的事项。"
        />
      </div>
    </div>
  );
}

export interface ProductEditorWholesaleStepProps {
  state: Pick<
    ProductEditorState,
    "price" | "stock" | "minOrderQty" | "stepQty"
  >;
  priceCents: number | null;
  onFieldChange: (field: ProductEditorTextField, value: string) => void;
}

/** 第 2 步（批发模式）：基础价格、库存、起批量、规格 SKU 与阶梯价 */
export function ProductEditorWholesaleStep({
  state,
  priceCents,
  onFieldChange,
}: ProductEditorWholesaleStepProps) {
  const tierRows = [
    { qty: 20, amount: state.price || "9.80", save: "基础价" },
    { qty: 100, amount: "8.90", save: "节省 9%" },
    { qty: 500, amount: "7.80", save: "节省 20%" },
  ];

  const skuRows = DEMO_WHOLESALE_SKU_TEMPLATES.map((sku, index) => ({
    key: sku,
    color: sku.split(" / ")[0] ?? "",
    spec: sku.split(" / ")[1] ?? "",
    code: `SH-${index + 1}001`,
    defaultPrice: formatWholesaleSkuDefaultPrice(state.price, priceCents, index),
    defaultStock: index === 0 ? state.stock : "600",
  }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <div className="mb-1 text-console font-medium text-ink-primary">
            基础价格 <span className="text-status-danger">*</span>
          </div>
          <Input
            prefix="¥"
            value={state.price}
            onChange={(e) => onFieldChange("price", e.target.value)}
            placeholder="0.00"
          />
        </div>
        <div>
          <div className="mb-1 text-console font-medium text-ink-primary">
            可售库存 <span className="text-status-danger">*</span>
          </div>
          <InputNumber
            min={1}
            precision={0}
            value={state.stock ? Number(state.stock) : null}
            onChange={(val) =>
              onFieldChange("stock", val == null ? "" : String(val))
            }
            className="w-full"
          />
        </div>
        <div>
          <div className="mb-1 text-console font-medium text-ink-primary">
            起批量 <span className="text-status-danger">*</span>
          </div>
          <Input
            type="number"
            suffix="件起"
            value={state.minOrderQty}
            onChange={(e) => onFieldChange("minOrderQty", e.target.value)}
          />
        </div>
        <div>
          <div className="mb-1 text-console font-medium text-ink-primary">
            购买倍数 <span className="text-status-danger">*</span>
          </div>
          <Input
            type="number"
            suffix="件/份"
            value={state.stepQty}
            onChange={(e) => onFieldChange("stepQty", e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <strong className="text-console font-semibold text-ink-primary">
            规格与 SKU
          </strong>
          <Button type="link" size="small" icon={<PlusOutlined />}>
            添加规格
          </Button>
        </div>
        <Table
          size="small"
          pagination={false}
          dataSource={skuRows}
          columns={[
            { title: "颜色", dataIndex: "color", key: "color" },
            { title: "规格", dataIndex: "spec", key: "spec" },
            {
              title: "SKU 编码",
              key: "code",
              render: (_, row) => <Input size="small" defaultValue={row.code} />,
            },
            {
              title: "价格",
              key: "price",
              render: (_, row) => (
                <Input size="small" defaultValue={row.defaultPrice} />
              ),
            },
            {
              title: "库存",
              key: "stock",
              render: (_, row) => (
                <Input size="small" defaultValue={row.defaultStock} />
              ),
            },
          ]}
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <strong className="text-console font-semibold text-ink-primary">
            阶梯价格
          </strong>
          <span className="text-caption text-ink-muted">
            每个 SKU 可以单独设置
          </span>
        </div>
        <Table
          size="small"
          pagination={false}
          rowKey="qty"
          dataSource={tierRows}
          columns={[
            {
              title: "购买数量",
              dataIndex: "qty",
              key: "qty",
              render: (qty: number) => `≥ ${qty} 件`,
            },
            {
              title: "单价",
              key: "amount",
              render: (_, row) => (
                <Input
                  size="small"
                  defaultValue={row.amount}
                  className="w-32"
                />
              ),
            },
            {
              title: "折扣说明",
              dataIndex: "save",
              key: "save",
              render: (save: string) => (
                <Tag color="blue" className="m-0">
                  {save}
                </Tag>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}
