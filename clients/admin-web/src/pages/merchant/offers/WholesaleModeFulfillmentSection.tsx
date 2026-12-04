import { Icon } from "../../../components/ui";
import type { FulfillmentMode, SupplierItem } from "../../../types";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import type { PublishMode, WholesaleSavedDraft } from "./offerHelpers";
import type {
  WholesaleCreateFormState,
  WholesaleScalarField,
} from "./wholesaleCreateFormReducer";

export interface WholesaleModeFulfillmentSectionProps {
  recoverableDraft: WholesaleSavedDraft | null;
  form: WholesaleCreateFormState;
  suppliers: SupplierItem[];
  submitting: boolean;
  succeededBatchCount: number;
  onDiscardDraft: () => void;
  onRestoreDraft: () => Promise<void> | void;
  onPublishModeChange: (mode: PublishMode) => void;
  onFulfillmentModeChange: (mode: FulfillmentMode) => void;
  onFieldChange: <K extends WholesaleScalarField>(
    field: K,
    value: WholesaleCreateFormState[K],
  ) => void;
}

export function WholesaleModeFulfillmentSection({
  recoverableDraft,
  form,
  suppliers,
  submitting,
  succeededBatchCount,
  onDiscardDraft,
  onRestoreDraft,
  onPublishModeChange,
  onFulfillmentModeChange,
  onFieldChange,
}: WholesaleModeFulfillmentSectionProps) {
  return (
    <>
      {recoverableDraft && (
        <div
          className="wholesale-draft-banner"
          role="region"
          aria-label="未提交草稿提示"
        >
          <div>
            <Icon name="clock" size={16} />
            <span>
              检测到未提交的批发商品草稿
              {recoverableDraft.title ? `「${recoverableDraft.title}」` : ""}
            </span>
          </div>
          <div className="wholesale-draft-actions">
            <button
              type="button"
              className="supplier-outline-button supplier-btn-xs"
              onClick={onDiscardDraft}
            >
              清空草稿
            </button>
            <button
              type="button"
              className="supplier-primary-button supplier-btn-xs"
              onClick={() => void onRestoreDraft()}
            >
              恢复未提交草稿
            </button>
          </div>
        </div>
      )}

      <div
        className="wholesale-mode-switch"
        role="tablist"
        aria-label="发布模式切换"
      >
        <button
          type="button"
          role="tab"
          aria-selected={form.publishMode === "SINGLE"}
          disabled={submitting || succeededBatchCount > 0}
          className={form.publishMode === "SINGLE" ? "is-active" : ""}
          onClick={() => onPublishModeChange("SINGLE")}
        >
          单规格发布
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={form.publishMode === "BATCH"}
          disabled={submitting}
          className={form.publishMode === "BATCH" ? "is-active" : ""}
          onClick={() => onPublishModeChange("BATCH")}
        >
          多规格批量发布（同款矩阵）
        </button>
      </div>

      <div className="quote-editor-section">
        <FulfillmentModeFields
          mode={form.fulfillmentMode}
          supplierId={form.supplierId}
          supplierSkuCode={form.supplierSkuCode}
          supplierCostYuan={form.supplierCostYuan}
          suppliers={suppliers}
          onModeChange={onFulfillmentModeChange}
          onSupplierIdChange={(value) => onFieldChange("supplierId", value)}
          onSupplierSkuCodeChange={(value) =>
            onFieldChange("supplierSkuCode", value)
          }
          onSupplierCostYuanChange={(value) =>
            onFieldChange("supplierCostYuan", value)
          }
        />
      </div>
    </>
  );
}
