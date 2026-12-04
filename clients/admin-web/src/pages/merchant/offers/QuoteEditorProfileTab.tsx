import type { Dispatch } from "react";
import { Icon } from "../../../components/ui";
import type { Product, SupplierItem } from "../../../types";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import { ProductGalleryUploader } from "../ProductGalleryUploader";
import type { QuoteEditorAction, QuoteEditorFormState } from "./quoteEditorModel";

export interface QuoteEditorProfileTabProps {
  product: Product;
  form: QuoteEditorFormState;
  suppliers: SupplierItem[];
  categoryLabel: string;
  canEdit: boolean;
  canClone: boolean;
  loadingDetail: boolean;
  uploading: boolean;
  onCloneVariant: () => void;
  onAddFiles: (files: File[]) => void;
  onRemoveImage: (id: string) => void;
  dispatch: Dispatch<QuoteEditorAction>;
}

export function QuoteEditorProfileTab({
  product,
  form,
  suppliers,
  categoryLabel,
  canEdit,
  canClone,
  loadingDetail,
  uploading,
  onCloneVariant,
  onAddFiles,
  onRemoveImage,
  dispatch,
}: QuoteEditorProfileTabProps) {
  const firstActiveSupplierId = suppliers.find((s) => s.state === "ACTIVE")?.id;

  return (
    <>
      {product.status === "PUBLISHED" && (
        <div className="supplier-readonly-note mb-12">
          <Icon name="shield" size={16} />
          <span>保存修改将自动下架并重新送审</span>
        </div>
      )}

      {loadingDetail && (
        <div className="supplier-readonly-note mb-12">
          正在同步最新商品与代发配置…
        </div>
      )}

      <div className="quote-editor-section">
        <FulfillmentModeFields
          mode={form.revFulfillmentMode}
          supplierId={form.revSupplierId}
          supplierSkuCode={form.revSupplierSkuCode}
          supplierCostYuan={form.revSupplierCostYuan}
          suppliers={suppliers}
          disabled={!canEdit}
          onModeChange={(nextMode) =>
            dispatch({
              type: "SET_FULFILLMENT_MODE",
              mode: nextMode,
              firstActiveSupplierId,
            })
          }
          onSupplierIdChange={(value) =>
            dispatch({ type: "SET_PROFILE_FIELD", field: "revSupplierId", value })
          }
          onSupplierSkuCodeChange={(value) =>
            dispatch({ type: "SET_PROFILE_FIELD", field: "revSupplierSkuCode", value })
          }
          onSupplierCostYuanChange={(value) =>
            dispatch({ type: "SET_PROFILE_FIELD", field: "revSupplierCostYuan", value })
          }
        />
      </div>

      <div className="quote-editor-section quote-field-grid">
        <label className="supplier-form-field supplier-field-span-2">
          <span>
            商品标题 <em>*</em>
          </span>
          <input
            value={form.revTitle}
            readOnly={!canEdit}
            onChange={(e) =>
              dispatch({ type: "SET_PROFILE_FIELD", field: "revTitle", value: e.target.value })
            }
          />
        </label>
        <div className="supplier-form-field">
          <span>所属分类与单位</span>
          <div className="readonly-info-pill">
            {categoryLabel} · 按{product.unit ?? "件"}计价
          </div>
        </div>
        <div className="supplier-form-field">
          <span>多规格扩展</span>
          <button
            type="button"
            className="supplier-outline-button full-width-btn"
            disabled={!canClone}
            onClick={onCloneVariant}
          >
            <Icon name="plus" size={14} />
            发同款新规格 / 单位
          </button>
        </div>
      </div>

      <div className="quote-editor-section">
        <div className="quote-tier-heading">
          <b>规格参数（最多 10 项）</b>
          <small>款号：{form.spuId}</small>
        </div>
        <div className="merchant-kv-list">
          {form.revSpecs.map((pair, idx) => (
            <div className="merchant-kv-row" key={idx}>
              <input
                value={pair.key}
                readOnly={!canEdit}
                onChange={(e) =>
                  dispatch({ type: "UPDATE_SPEC", index: idx, field: "key", value: e.target.value })
                }
                placeholder="规格名"
              />
              <input
                value={pair.value}
                readOnly={!canEdit}
                onChange={(e) =>
                  dispatch({ type: "UPDATE_SPEC", index: idx, field: "value", value: e.target.value })
                }
                placeholder="规格值"
              />
              <button
                type="button"
                className="quote-tier-delete"
                disabled={!canEdit}
                onClick={() => dispatch({ type: "REMOVE_SPEC", index: idx })}
                aria-label="移除规格行"
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          ))}
        </div>
        {canEdit && form.revSpecs.length < 10 && (
          <button
            type="button"
            className="quote-add-tier"
            onClick={() => dispatch({ type: "ADD_SPEC" })}
          >
            <Icon name="plus" size={14} />
            添加规格属性
          </button>
        )}
      </div>

      <div className="quote-editor-section">
        <div className="quote-tier-heading">
          <b>配送方式与商品图</b>
        </div>
        <div className="merchant-check-group">
          <label className="merchant-check-chip">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={form.revDeliveryMethods.has("SHIP")}
              onChange={() => dispatch({ type: "TOGGLE_DELIVERY_METHOD", method: "SHIP" })}
            />
            <span>快递物流发货</span>
          </label>
          <label
            className={`merchant-check-chip ${
              form.revFulfillmentMode === "SUPPLIER_DROPSHIP" ? "is-disabled" : ""
            }`}
          >
            <input
              type="checkbox"
              disabled={!canEdit || form.revFulfillmentMode === "SUPPLIER_DROPSHIP"}
              checked={
                form.revFulfillmentMode !== "SUPPLIER_DROPSHIP" &&
                form.revDeliveryMethods.has("PICKUP")
              }
              onChange={() => dispatch({ type: "TOGGLE_DELIVERY_METHOD", method: "PICKUP" })}
            />
            <span>支持到店自提</span>
          </label>
          <label className="supplier-form-field merchant-inline-fee">
            <span>单笔运费（元）</span>
            <input
              value={form.revDeliveryFeeYuan}
              readOnly={!canEdit}
              inputMode="decimal"
              onChange={(e) =>
                dispatch({
                  type: "SET_PROFILE_FIELD",
                  field: "revDeliveryFeeYuan",
                  value: e.target.value,
                })
              }
            />
          </label>
        </div>

        <ProductGalleryUploader
          images={form.revImages}
          listingId={product.listingId || product.id}
          isPublished={product.status === "PUBLISHED"}
          disabled={!canEdit}
          uploading={uploading}
          onAddFiles={onAddFiles}
          onSetPrimary={(id) => dispatch({ type: "SET_PRIMARY_IMAGE", id })}
          onRemove={onRemoveImage}
        />

        <label className="supplier-form-field">
          <span>采购说明</span>
          <textarea
            className="merchant-textarea"
            rows={2}
            value={form.revDesc}
            readOnly={!canEdit}
            onChange={(e) =>
              dispatch({ type: "SET_PROFILE_FIELD", field: "revDesc", value: e.target.value })
            }
            placeholder="补充整箱包装规格、发货时效与开票说明"
          />
        </label>
      </div>
    </>
  );
}
