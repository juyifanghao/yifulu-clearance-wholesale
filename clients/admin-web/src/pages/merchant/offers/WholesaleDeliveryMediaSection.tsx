import type { Dispatch } from "react";
import { ProductGalleryUploader } from "../ProductGalleryUploader";
import type {
  WholesaleCreateFormAction,
  WholesaleCreateFormState,
} from "./wholesaleCreateFormReducer";

export interface WholesaleDeliveryMediaSectionProps {
  form: Pick<
    WholesaleCreateFormState,
    "fulfillmentMode" | "deliveryMethods" | "images" | "description"
  >;
  uploading: boolean;
  onAddFiles: (files: File[]) => Promise<void> | void;
  onRemoveImage: (id: string) => void;
  dispatch: Dispatch<WholesaleCreateFormAction>;
}

export function WholesaleDeliveryMediaSection({
  form,
  uploading,
  onAddFiles,
  onRemoveImage,
  dispatch,
}: WholesaleDeliveryMediaSectionProps) {
  const { fulfillmentMode, deliveryMethods, images, description } = form;
  const isDropship = fulfillmentMode === "SUPPLIER_DROPSHIP";

  return (
    <div className="quote-editor-section">
      <div className="quote-tier-heading">
        <b>配送方式与商品图</b>
      </div>
      <div className="merchant-check-group">
        <label className="merchant-check-chip">
          <input
            type="checkbox"
            checked={deliveryMethods.has("SHIP")}
            onChange={() =>
              dispatch({ type: "TOGGLE_DELIVERY", method: "SHIP" })
            }
          />
          <span>快递物流发货</span>
        </label>
        <label
          className={`merchant-check-chip ${isDropship ? "is-disabled" : ""}`}
        >
          <input
            type="checkbox"
            disabled={isDropship}
            checked={!isDropship && deliveryMethods.has("PICKUP")}
            onChange={() =>
              dispatch({ type: "TOGGLE_DELIVERY", method: "PICKUP" })
            }
          />
          <span>支持到店自提</span>
        </label>
      </div>

      <ProductGalleryUploader
        images={images}
        uploading={uploading}
        onAddFiles={onAddFiles}
        onSetPrimary={(id) => dispatch({ type: "SET_PRIMARY_IMAGE", id })}
        onRemove={onRemoveImage}
      />

      <label className="supplier-form-field">
        <span>采购说明（选填）</span>
        <textarea
          className="merchant-textarea"
          rows={2}
          value={description}
          onChange={(e) =>
            dispatch({
              type: "PATCH_FIELDS",
              patch: { description: e.target.value },
            })
          }
          placeholder="如整箱装箱数、发货截单时效与开票说明"
          aria-label="商品详情描述"
        />
      </label>
    </div>
  );
}
