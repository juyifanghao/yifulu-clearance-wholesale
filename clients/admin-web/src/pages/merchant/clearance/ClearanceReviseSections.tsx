import { useState, type Dispatch } from "react";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { CopyId, Icon, formatCategory } from "../../../components/ui";
import { ProductGalleryUploader } from "../ProductGalleryUploader";
import type { ClearanceLotRecord } from "../api/merchantClearanceApi";
import {
  CONDITION_OPTIONS,
  EXPIRY_DAY_PILLS,
  lotVisualProduct,
} from "./clearanceHelpers";
import type {
  ClearanceReviseFormAction,
  ClearanceReviseFormState,
} from "./clearanceReviseModel";

export function ClearanceReviseSummarySection({
  lot,
  showStock,
  canReadInventory,
  isPublished,
  canEditFields,
  hasReserved,
  isSoldTakeAll,
  busy,
  onRunRestock,
}: {
  lot: ClearanceLotRecord;
  showStock: boolean;
  canReadInventory: boolean;
  isPublished: boolean;
  canEditFields: boolean;
  hasReserved: boolean;
  isSoldTakeAll: boolean;
  busy: boolean;
  onRunRestock?: (quantity: number, reason: string) => Promise<void>;
}) {
  const [restockQuantity, setRestockQuantity] = useState("1");
  const [restockReason, setRestockReason] = useState("");
  const restockQuota = lot.refundRestockQuota ?? 0;

  return (
    <>
      <div className="quote-product-summary">
        <MerchantProductVisual product={lotVisualProduct(lot)} />
        <div>
          <b>{lot.title}</b>
          <span>
            <CopyId id={lot.lotId} />
          </span>
          <small>{formatCategory(lot.category)}</small>
        </div>
      </div>
      <div className="merchant-stat-boxes">
        <div>
          <span>当前可售</span>
          <b className={showStock ? "is-accent" : "is-muted"}>
            {showStock ? Math.max(0, lot.onHand - lot.reserved) : "—"}
          </b>
        </div>
        <div>
          <span>锁定待发</span>
          <b className={showStock ? "" : "is-muted"}>
            {showStock ? lot.reserved : "—"}
          </b>
        </div>
        <div>
          <span>已售出</span>
          <b className={showStock ? "" : "is-muted"}>
            {showStock ? lot.sold : "—"}
          </b>
        </div>
        <div>
          <span>实物总数</span>
          <b className={showStock ? "" : "is-muted"}>
            {showStock ? lot.onHand : "—"}
          </b>
        </div>
      </div>

      {showStock && !!lot.frozenLegacyRestockQuota && (
        <p>待运营逐件核实的旧额度 {lot.frozenLegacyRestockQuota}</p>
      )}
      {showStock && <p>退款可返仓额度 {restockQuota}</p>}
      {showStock && onRunRestock && restockQuota > 0 && (
        <div className="form-grid">
          <label>
            核实返仓数量
            <input
              type="number"
              min={1}
              max={lot.refundRestockQuota}
              value={restockQuantity}
              onChange={(event) => setRestockQuantity(event.target.value)}
            />
          </label>
          <label>
            返仓原因
            <input
              value={restockReason}
              onChange={(event) => setRestockReason(event.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={
              busy ||
              !restockReason.trim() ||
              !Number.isInteger(Number(restockQuantity)) ||
              Number(restockQuantity) < 1 ||
              Number(restockQuantity) > restockQuota
            }
            onClick={() =>
              void onRunRestock(Number(restockQuantity), restockReason.trim())
            }
          >
            确认实物返仓
          </button>
        </div>
      )}
      {!canReadInventory && (
        <div className="supplier-readonly-note mb-12">
          <Icon name="shield" size={16} />
          <span>当前岗位无库存查看权限，库存数量不予展示。</span>
        </div>
      )}

      {isPublished && canEditFields && (
        <div className="supplier-readonly-note mb-12">
          <Icon name="shield" size={16} />
          <span>保存修改将自动下架并重新送审</span>
        </div>
      )}
      {(hasReserved || isSoldTakeAll) && (
        <div className="supplier-inline-error">
          <Icon name="alert" size={15} />
          {hasReserved
            ? "当前存在未发完订单锁定库存，暂不可修改批次内容"
            : "整批打包批次已售出，不可修改"}
        </div>
      )}
      {lot.reviewReason && (
        <div
          className={
            lot.listingState === "REJECTED" || lot.listingState === "SUSPENDED"
              ? "supplier-inline-error"
              : "supplier-readonly-note mb-12"
          }
        >
          <Icon
            name={
              lot.listingState === "REJECTED" || lot.listingState === "SUSPENDED"
                ? "alert"
                : "shield"
            }
            size={15}
          />
          <span>审核说明：{lot.reviewReason}</span>
        </div>
      )}
    </>
  );
}

export function ClearanceReviseFieldsSection({
  lot,
  form,
  canEditFields,
  isPublished,
  notExpired,
  uploading,
  onAddFiles,
  onRemoveImage,
  dispatch,
}: {
  lot: ClearanceLotRecord;
  form: ClearanceReviseFormState;
  canEditFields: boolean;
  isPublished: boolean;
  notExpired: boolean;
  uploading: boolean;
  onAddFiles: (files: File[]) => Promise<void>;
  onRemoveImage: (id: string) => void;
  dispatch: Dispatch<ClearanceReviseFormAction>;
}) {
  return (
    <>
      <div className="quote-editor-section">
        <h3>包含物品明细</h3>
        <div className="order-line-list">
          {lot.assets.map((asset) => (
            <div key={asset.assetRef}>
              <span>
                <b>{asset.name}</b>
              </span>
              <b>
                {asset.quantity} {asset.unit}
              </b>
            </div>
          ))}
        </div>
      </div>

      <div className="quote-editor-section quote-field-grid">
        <label className="supplier-form-field supplier-field-span-2">
          <span>批次标题</span>
          <input
            value={form.title}
            readOnly={!canEditFields}
            onChange={(e) =>
              dispatch({ type: "SET_FIELD", patch: { title: e.target.value } })
            }
          />
        </label>
        <label className="supplier-form-field">
          <span>
            {lot.saleMode === "TAKE_ALL" ? "整批价格（元）" : "单件价格（元）"}
          </span>
          <div className="supplier-prefix-input">
            <i>¥</i>
            <input
              value={form.priceYuan}
              readOnly={!canEditFields}
              inputMode="decimal"
              onChange={(e) =>
                dispatch({
                  type: "SET_FIELD",
                  patch: { priceYuan: e.target.value },
                })
              }
            />
          </div>
        </label>
        <label className="supplier-form-field">
          <span>单笔运费（元）</span>
          <div className="supplier-prefix-input">
            <i>¥</i>
            <input
              value={form.deliveryFeeYuan}
              readOnly={!canEditFields}
              inputMode="decimal"
              onChange={(e) =>
                dispatch({
                  type: "SET_FIELD",
                  patch: { deliveryFeeYuan: e.target.value },
                })
              }
            />
          </div>
        </label>

        <div className="supplier-form-field supplier-field-span-2">
          <span>成色等级</span>
          <div className="quick-pill-bar">
            {CONDITION_OPTIONS.map((opt) => (
              <button
                type="button"
                key={opt.code}
                disabled={!canEditFields}
                className={`quick-pill ${
                  form.condition === opt.code ? "is-active" : ""
                }`}
                onClick={() =>
                  dispatch({
                    type: "SET_FIELD",
                    patch: { condition: opt.code },
                  })
                }
              >
                {opt.pill}
              </button>
            ))}
          </div>
        </div>

        <div className="supplier-form-field supplier-field-span-2">
          <span>截止有效期</span>
          {canEditFields && (
            <div className="quick-pill-bar">
              {EXPIRY_DAY_PILLS.map((days) => (
                <button
                  type="button"
                  key={days}
                  className={`quick-pill ${
                    form.selectedExpiryDays === days ? "is-active" : ""
                  }`}
                  onClick={() =>
                    dispatch({ type: "APPLY_EXPIRY_PRESET", days })
                  }
                >
                  顺延 {days} 天
                </button>
              ))}
            </div>
          )}
          <input
            type="datetime-local"
            value={form.expiresAt}
            readOnly={!canEditFields}
            onChange={(e) =>
              dispatch({ type: "SET_EXPIRES_AT", value: e.target.value })
            }
          />
        </div>

        <label className="supplier-form-field supplier-field-span-2">
          <span>成色与瑕疵说明</span>
          <textarea
            className="merchant-textarea"
            rows={2}
            value={form.defects}
            readOnly={!canEditFields}
            onChange={(e) =>
              dispatch({
                type: "SET_FIELD",
                patch: { defects: e.target.value },
              })
            }
          />
        </label>
        <label className="supplier-form-field supplier-field-span-2">
          <span>货源存放地点</span>
          <input
            value={form.sourceLocation}
            readOnly={!canEditFields}
            onChange={(e) =>
              dispatch({
                type: "SET_FIELD",
                patch: { sourceLocation: e.target.value },
              })
            }
          />
        </label>
        <label className="supplier-form-field supplier-field-span-2">
          <span>交接说明</span>
          <input
            value={form.handoverTerms}
            readOnly={!canEditFields}
            onChange={(e) =>
              dispatch({
                type: "SET_FIELD",
                patch: { handoverTerms: e.target.value },
              })
            }
          />
        </label>
        <label className="supplier-form-field supplier-field-span-2">
          <span>售后说明</span>
          <textarea
            className="merchant-textarea"
            rows={2}
            value={form.warrantyTerms}
            readOnly={!canEditFields}
            onChange={(e) =>
              dispatch({
                type: "SET_FIELD",
                patch: { warrantyTerms: e.target.value },
              })
            }
          />
        </label>
      </div>

      <div className="quote-editor-section">
        <label className="merchant-check-chip merchant-inline-toggle">
          <input
            type="checkbox"
            disabled={!canEditFields}
            checked={form.negotiable}
            onChange={(e) =>
              dispatch({
                type: "SET_FIELD",
                patch: { negotiable: e.target.checked },
              })
            }
          />
          <span>支持买家在线议价</span>
        </label>
        <div className="merchant-check-group mt-10">
          <label className="merchant-check-chip">
            <input
              type="checkbox"
              disabled={!canEditFields}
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
              disabled={
                !canEditFields || form.fulfillmentMode === "SUPPLIER_DROPSHIP"
              }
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
        </div>

        <ProductGalleryUploader
          images={form.images}
          listingId={lot.listingId}
          isPublished={isPublished}
          notExpired={notExpired}
          disabled={!canEditFields}
          uploading={uploading}
          onAddFiles={onAddFiles}
          onSetPrimary={(id) => dispatch({ type: "SET_PRIMARY_IMAGE", id })}
          onRemove={onRemoveImage}
        />
      </div>
    </>
  );
}
