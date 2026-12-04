import type { Dispatch } from "react";
import { Icon } from "../../../components/ui";
import { ProductGalleryUploader } from "../ProductGalleryUploader";
import { CONDITION_OPTIONS, EXPIRY_DAY_PILLS } from "./clearanceHelpers";
import type {
  ClearanceCreateFormAction,
  ClearanceCreateFormState,
} from "./clearanceCreateModel";

export function ClearanceCreateDisclosureSection({
  form,
  showMoreTerms,
  uploading,
  onToggleMoreTerms,
  onAddFiles,
  onRemoveImage,
  dispatch,
}: {
  form: ClearanceCreateFormState;
  showMoreTerms: boolean;
  uploading: boolean;
  onToggleMoreTerms: () => void;
  onAddFiles: (files: File[]) => Promise<void>;
  onRemoveImage: (id: string) => void;
  dispatch: Dispatch<ClearanceCreateFormAction>;
}) {
  return (
    <div className="quote-editor-section">
      <div className="quote-tier-heading">
        <b>成色等级与实物照片</b>
        <small>点选成色自动填充说明，可按实况微调</small>
      </div>
      <div className="quick-pill-bar mb-10">
        {CONDITION_OPTIONS.map((opt) => (
          <button
            type="button"
            key={opt.code}
            className={`quick-pill ${
              form.condition === opt.code ? "is-active" : ""
            }`}
            onClick={() =>
              dispatch({
                type: "SELECT_CONDITION",
                code: opt.code,
                defaultDefects: opt.defaultDefects,
              })
            }
          >
            {opt.pill}
          </button>
        ))}
      </div>
      <label className="supplier-form-field">
        <span>
          成色与瑕疵说明 <em>*</em>
        </span>
        <textarea
          className="merchant-textarea"
          rows={2}
          value={form.defects}
          onChange={(e) =>
            dispatch({ type: "SET_FIELD", patch: { defects: e.target.value } })
          }
          aria-label="瑕疵说明"
        />
      </label>

      <div className="merchant-check-group mt-10">
        <label className="merchant-check-chip">
          <input
            type="checkbox"
            checked={form.deliveryMethods.has("SHIP")}
            onChange={() =>
              dispatch({ type: "TOGGLE_DELIVERY", method: "SHIP" })
            }
          />
          <span>快递发货</span>
        </label>
        <label
          className={`merchant-check-chip ${
            form.fulfillmentMode === "SUPPLIER_DROPSHIP" ? "is-disabled" : ""
          }`}
        >
          <input
            type="checkbox"
            disabled={form.fulfillmentMode === "SUPPLIER_DROPSHIP"}
            checked={
              form.fulfillmentMode !== "SUPPLIER_DROPSHIP" &&
              form.deliveryMethods.has("PICKUP")
            }
            onChange={() =>
              dispatch({ type: "TOGGLE_DELIVERY", method: "PICKUP" })
            }
          />
          <span>到店自提</span>
        </label>
        <label className="supplier-form-field merchant-inline-fee">
          <span>运费（元）</span>
          <input
            value={form.deliveryFeeYuan}
            inputMode="decimal"
            onChange={(e) =>
              dispatch({
                type: "SET_FIELD",
                patch: { deliveryFeeYuan: e.target.value },
              })
            }
            aria-label="清仓运费"
          />
        </label>
      </div>

      <ProductGalleryUploader
        images={form.images}
        uploading={uploading}
        onAddFiles={onAddFiles}
        onSetPrimary={(id) => dispatch({ type: "SET_PRIMARY_IMAGE", id })}
        onRemove={onRemoveImage}
      />

      <div className="supplier-form-field mt-10">
        <span>清仓截止有效期</span>
        <div className="quick-pill-bar">
          {EXPIRY_DAY_PILLS.map((days) => (
            <button
              type="button"
              key={days}
              className={`quick-pill ${
                form.selectedExpiryDays === days ? "is-active" : ""
              }`}
              onClick={() => dispatch({ type: "APPLY_EXPIRY_PRESET", days })}
            >
              {days} 天有效
            </button>
          ))}
        </div>
        <input
          type="datetime-local"
          value={form.expiresAt}
          onChange={(e) =>
            dispatch({ type: "SET_EXPIRES_AT", value: e.target.value })
          }
          aria-label="批次有效期"
        />
      </div>

      <button
        type="button"
        className="optional-toggle-btn mt-10"
        onClick={onToggleMoreTerms}
      >
        <span>存放地点与交接售后说明（已填默认条款）</span>
        <Icon name="chevron" size={14} />
      </button>
      {showMoreTerms && (
        <div className="quote-field-grid mt-10">
          <label className="supplier-form-field">
            <span>货源存放地点</span>
            <input
              value={form.sourceLocation}
              onChange={(e) =>
                dispatch({
                  type: "SET_FIELD",
                  patch: { sourceLocation: e.target.value },
                })
              }
              aria-label="货源与存放地"
            />
          </label>
          <label className="supplier-form-field">
            <span>出厂年份（选填）</span>
            <input
              value={form.manufactureYear}
              inputMode="numeric"
              onChange={(e) =>
                dispatch({
                  type: "SET_FIELD",
                  patch: { manufactureYear: e.target.value },
                })
              }
              placeholder="如：2024"
              aria-label="出厂年份"
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>交接说明</span>
            <input
              value={form.handoverTerms}
              onChange={(e) =>
                dispatch({
                  type: "SET_FIELD",
                  patch: { handoverTerms: e.target.value },
                })
              }
              aria-label="交接条款"
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>售后说明</span>
            <input
              value={form.warrantyTerms}
              onChange={(e) =>
                dispatch({
                  type: "SET_FIELD",
                  patch: { warrantyTerms: e.target.value },
                })
              }
              aria-label="质保与售后条款"
            />
          </label>
        </div>
      )}

      <label className="merchant-agreement-line">
        <input
          type="checkbox"
          checked={form.ownershipAgreed}
          onChange={(e) =>
            dispatch({
              type: "SET_FIELD",
              patch: { ownershipAgreed: e.target.checked },
            })
          }
        />
        <span>
          我确认本店对所发布清仓物资享有合法完整处分权，无任何权属争议
        </span>
      </label>
    </div>
  );
}
