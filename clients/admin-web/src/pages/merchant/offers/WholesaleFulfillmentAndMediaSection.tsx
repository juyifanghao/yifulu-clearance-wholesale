import { Card, Checkbox, Form, Input } from "antd";
import type {
  DeliveryMethod,
  FulfillmentMode,
  SupplierItem,
} from "../../../types";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import {
  ProductGalleryUploader,
  type GalleryImageItem,
} from "../ProductGalleryUploader";
import { WHOLESALE_DESCRIPTION_MAX_LENGTH } from "./offerHelpers";

export interface WholesaleFulfillmentSectionProps {
  fulfillmentMode: FulfillmentMode;
  supplierId: string;
  supplierSkuCode: string;
  supplierCostYuan: string;
  suppliers: SupplierItem[];
  onModeChange: (nextMode: FulfillmentMode) => void;
  onSupplierIdChange: (val: string) => void;
  onSupplierSkuCodeChange: (val: string) => void;
  onSupplierCostYuanChange: (val: string) => void;
}

export function WholesaleFulfillmentSection({
  fulfillmentMode,
  supplierId,
  supplierSkuCode,
  supplierCostYuan,
  suppliers,
  onModeChange,
  onSupplierIdChange,
  onSupplierSkuCodeChange,
  onSupplierCostYuanChange,
}: WholesaleFulfillmentSectionProps) {
  return (
    <>
      <Form.Item name="fulfillmentMode" hidden>
        <Input />
      </Form.Item>
      <Form.Item name="supplierId" hidden>
        <Input />
      </Form.Item>
      <Form.Item name="supplierSkuCode" hidden>
        <Input />
      </Form.Item>
      <Form.Item name="supplierCostYuan" hidden>
        <Input />
      </Form.Item>

      <div className="mb-4">
        <FulfillmentModeFields
          mode={fulfillmentMode}
          supplierId={supplierId}
          supplierSkuCode={supplierSkuCode}
          supplierCostYuan={supplierCostYuan}
          suppliers={suppliers}
          onModeChange={onModeChange}
          onSupplierIdChange={onSupplierIdChange}
          onSupplierSkuCodeChange={onSupplierSkuCodeChange}
          onSupplierCostYuanChange={onSupplierCostYuanChange}
        />
      </div>
    </>
  );
}

export interface WholesaleDeliveryAndMediaSectionProps {
  fulfillmentMode: FulfillmentMode;
  images: GalleryImageItem[];
  uploading: boolean;
  onAddFiles: (files: File[]) => void;
  onSetPrimary: (id: string) => void;
  onRemove: (id: string) => void;
}

export function WholesaleDeliveryAndMediaSection({
  fulfillmentMode,
  images,
  uploading,
  onAddFiles,
  onSetPrimary,
  onRemove,
}: WholesaleDeliveryAndMediaSectionProps) {
  return (
    <Card
      size="small"
      title="配送方式与商品实拍图"
      className="border-line shadow-2xs"
    >
      <Form.Item name="deliveryMethods" label="交付方式" required>
        <Checkbox.Group
          options={[
            {
              label: "快递物流发货",
              value: "SHIP" as DeliveryMethod,
              disabled: fulfillmentMode === "SUPPLIER_DROPSHIP",
            },
            {
              label: "支持到店自提",
              value: "PICKUP" as DeliveryMethod,
              disabled: fulfillmentMode === "SUPPLIER_DROPSHIP",
            },
          ]}
        />
      </Form.Item>

      <div className="mb-3">
        <ProductGalleryUploader
          images={images}
          uploading={uploading}
          onAddFiles={onAddFiles}
          onSetPrimary={onSetPrimary}
          onRemove={onRemove}
        />
      </div>

      <Form.Item name="description" label="采购说明（选填）" className="mb-0">
        <Input.TextArea
          rows={2}
          maxLength={WHOLESALE_DESCRIPTION_MAX_LENGTH}
          placeholder="如整箱装箱数、发货截单时效与开票说明"
          aria-label="商品详情描述"
        />
      </Form.Item>
    </Card>
  );
}
