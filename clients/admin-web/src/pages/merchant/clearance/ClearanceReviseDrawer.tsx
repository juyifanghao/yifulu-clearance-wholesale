import { useState } from "react";
import {
  centsToYuanInput,
  parseOptionalYuanToCents,
  parseYuanToCents,
} from "../../../domain/money";
import type {
  DeliveryMethod,
  FulfillmentMode,
} from "../../../generated/contracts";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { CopyId, Icon, formatCategory } from "../../../components/ui";
import { api } from "../../../services/api";
import type { SupplierItem } from "../../../types";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import {
  ProductGalleryUploader,
  type GalleryImageItem,
} from "../ProductGalleryUploader";
import { formatMerchantError, uploadProductImage } from "../merchantApi";
import { reviseClearanceLot, type ClearanceLotRecord } from "../api/merchantClearanceApi";
import { suspendMerchantListing } from "../api/merchantListingApi";
import { SupplierDrawer, formatDateTimeInput } from "../shared";
import {
  CONDITION_OPTIONS,
  EXPIRY_DAY_PILLS,
  STANDARD_OWNERSHIP_DECLARATION,
  effectiveLotState,
  lotVisualProduct,
  statusLabel,
} from "./clearanceHelpers";

export function ClearanceReviseDrawer({
  lot,
  suppliers,
  canEdit,
  canReadInventory,
  onClose,
  onResubmit,
  onRestock,
  onRevised,
}: {
  lot: ClearanceLotRecord;
  suppliers: SupplierItem[];
  canEdit: boolean;
  canReadInventory: boolean;
  onClose: () => void;
  onResubmit: () => Promise<void>;
  onRestock?: (quantity: number, reason: string) => Promise<void>;
  onRevised: (autoSuspended: boolean) => Promise<void>;
}) {
  const initialPriceYuan = centsToYuanInput(lot.unitOrLotPriceCents);
  const initialFeeYuan = centsToYuanInput(lot.deliveryFeeCents);
  const initialCostYuan =
    lot.supplierCostCents != null
      ? centsToYuanInput(lot.supplierCostCents)
      : "";
  const [title, setTitle] = useState(lot.title);
  const [priceYuan, setPriceYuan] = useState(initialPriceYuan);
  const [negotiable, setNegotiable] = useState(lot.negotiable);
  const [condition, setCondition] = useState(lot.disclosure.condition);
  const [defects, setDefects] = useState(lot.disclosure.defects);
  const [sourceLocation, setSourceLocation] = useState(
    lot.disclosure.publicLocation,
  );
  const [warrantyTerms, setWarrantyTerms] = useState(
    lot.disclosure.afterSalesTerms,
  );
  const [handoverTerms, setHandoverTerms] = useState(
    lot.disclosure.handoverTerms,
  );
  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentMode>(
    lot.fulfillmentMode,
  );
  const [supplierId, setSupplierId] = useState(
    () =>
      lot.supplierId || suppliers.find((s) => s.state === "ACTIVE")?.id || "",
  );
  const [supplierSkuCode, setSupplierSkuCode] = useState(lot.supplierSkuCode);
  const [supplierCostYuan, setSupplierCostYuan] = useState(initialCostYuan);
  const [deliveryMethods, setDeliveryMethods] = useState<Set<DeliveryMethod>>(
    () =>
      lot.fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? new Set(["SHIP"])
        : new Set(lot.deliveryMethods),
  );
  const [deliveryFeeYuan, setDeliveryFeeYuan] = useState(initialFeeYuan);
  const [selectedExpiryDays, setSelectedExpiryDays] = useState<number | null>(
    null,
  );
  const [expiresAt, setExpiresAt] = useState(() => {
    const parsed = new Date(lot.expiresAt);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now()) {
      return formatDateTimeInput(parsed);
    }
    return formatDateTimeInput(new Date(Date.now() + 15 * 86400_000));
  });
  const [images, setImages] = useState<GalleryImageItem[]>(() =>
    lot.disclosure.images.map((id, idx) => ({
      id,
      name: `实拍图 ${idx + 1}`,
      previewUrl: idx === 0 ? lot.imageUrl : undefined,
    })),
  );
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [restockQuantity, setRestockQuantity] = useState("1");
  const [restockReason, setRestockReason] = useState("");
  const showStock = canReadInventory && lot.hasInventory;
  const isPublished = lot.listingState === "PUBLISHED";
  const isSoldTakeAll = showStock && lot.saleMode === "TAKE_ALL" && lot.sold > 0;
  const hasReserved = showStock && lot.reserved > 0;
  const canEditFields = canEdit && !isSoldTakeAll && !hasReserved;
  const notExpired =
    !lot.expiresAt || new Date(lot.expiresAt).getTime() > Date.now();

  const dirty =
    canEditFields &&
    (title !== lot.title ||
      priceYuan !== initialPriceYuan ||
      negotiable !== lot.negotiable ||
      condition !== lot.disclosure.condition ||
      defects !== lot.disclosure.defects ||
      sourceLocation !== lot.disclosure.publicLocation ||
      warrantyTerms !== lot.disclosure.afterSalesTerms ||
      handoverTerms !== lot.disclosure.handoverTerms ||
      fulfillmentMode !== lot.fulfillmentMode ||
      supplierSkuCode !== lot.supplierSkuCode ||
      supplierCostYuan !== initialCostYuan ||
      deliveryFeeYuan !== initialFeeYuan ||
      selectedExpiryDays !== null ||
      images.map((i) => i.id).join(",") !== lot.disclosure.images.join(","));

  const applyExpiryPreset = (days: number) => {
    setSelectedExpiryDays(days);
    setExpiresAt(formatDateTimeInput(new Date(Date.now() + days * 86400_000)));
  };

  const addFiles = async (files: File[]) => {
    if (images.length + files.length > 8) {
      setError("最多保留 8 张实拍图片");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const added: GalleryImageItem[] = [];
      for (const f of files) {
        const id = api.isLive()
          ? await uploadProductImage(f)
          : `mock_rev_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        added.push({
          id,
          name: f.name,
          previewUrl: URL.createObjectURL(f),
        });
      }
      setImages((prev) => [...prev, ...added]);
    } catch (cause) {
      setError(formatMerchantError(cause, "图片上传失败"));
    } finally {
      setUploading(false);
    }
  };

  const submitRevise = async () => {
    if (!canEditFields) return;
    const priceCents = parseYuanToCents(priceYuan);
    if (!title.trim() || priceCents === null || priceCents <= 0) {
      setError("请填写有效标题与大于 0 的价格");
      return;
    }
    const feeCents = parseOptionalYuanToCents(deliveryFeeYuan);
    if (feeCents === null || Number(deliveryFeeYuan) < 0) {
      setError("运费不能为负数");
      return;
    }
    const expiry = new Date(expiresAt);
    if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
      setError("截止有效期必须晚于当前时间");
      return;
    }
    if (fulfillmentMode === "SUPPLIER_DROPSHIP" && !supplierId.trim()) {
      setError("请选择合作代发供应商");
      return;
    }
    const hasCost = fulfillmentMode === "SUPPLIER_DROPSHIP" && supplierCostYuan.trim();
    const resolvedCostCents = hasCost ? parseYuanToCents(supplierCostYuan) : null;
    if (hasCost && (resolvedCostCents === null || resolvedCostCents < 0)) {
      setError("请填写有效的代发结算底价");
      return;
    }
    const activeMethods: DeliveryMethod[] =
      fulfillmentMode === "SUPPLIER_DROPSHIP"
        ? ["SHIP"]
        : Array.from(deliveryMethods);
    if (activeMethods.length === 0) {
      setError("请至少保留一种交付方式");
      return;
    }
    if (images.length === 0) {
      setError("请至少保留 1 张实拍图片");
      return;
    }
    setError("");
    setBusy(true);
    try {
      if (api.isLive()) {
        if (isPublished) {
          await suspendMerchantListing(lot.listingId, "商家下架调整清仓信息");
        }
        await reviseClearanceLot({
          lotId: lot.lotId,
          expectedVersion: lot.lotVersion,
          title: title.trim(),
          priceCents,
          negotiable,
          disclosure: {
            condition,
            defects: defects.trim(),
            manufactureYear: lot.disclosure.manufactureYear ?? null,
            publicLocation: sourceLocation.trim(),
            images: images.map((img) => img.id),
            handoverTerms: handoverTerms.trim(),
            afterSalesTerms: warrantyTerms.trim(),
            policyVersion: lot.disclosure.policyVersion || "vNext-D-2026",
            ownershipDeclaration:
              lot.disclosure.ownershipDeclaration ??
              STANDARD_OWNERSHIP_DECLARATION,
          },
          deliveryMethods: activeMethods,
          deliveryFeeCents: feeCents,
          expiresAt: expiry.toISOString(),
          fulfillmentMode,
          supplierId:
            fulfillmentMode === "SUPPLIER_DROPSHIP" ? supplierId.trim() : "",
          supplierSkuCode:
            fulfillmentMode === "SUPPLIER_DROPSHIP"
              ? supplierSkuCode.trim()
              : "",
          supplierCostCents: resolvedCostCents,
        });
      }
      await onRevised(isPublished);
    } catch (cause) {
      setError(formatMerchantError(cause, "修订清仓批次失败"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SupplierDrawer
      title="编辑清仓批次"
      subtitle={`${statusLabel(effectiveLotState(lot))} · ${
        lot.saleMode === "TAKE_ALL" ? "整批打包" : "按件销售"
      }`}
      dirty={dirty}
      busy={busy || uploading}
      onClose={onClose}
      className="quote-editor-drawer clearance-drawer"
    >
      <div className="quote-editor-scroll">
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

        {showStock && !!lot.frozenLegacyRestockQuota && <p>待运营逐件核实的旧额度 {lot.frozenLegacyRestockQuota}</p>}
        {showStock && <p>退款可返仓额度 {lot.refundRestockQuota ?? 0}</p>}
        {showStock && onRestock && (lot.refundRestockQuota ?? 0) > 0 && (
          <div className="form-grid">
            <label>核实返仓数量<input type="number" min={1} max={lot.refundRestockQuota}
              value={restockQuantity} onChange={(event) => setRestockQuantity(event.target.value)} /></label>
            <label>返仓原因<input value={restockReason} onChange={(event) => setRestockReason(event.target.value)} /></label>
            <button type="button" disabled={busy || !restockReason.trim() || !Number.isInteger(Number(restockQuantity)) ||
              Number(restockQuantity) < 1 || Number(restockQuantity) > (lot.refundRestockQuota ?? 0)}
              onClick={async () => {
                setBusy(true);
                try { await onRestock(Number(restockQuantity), restockReason.trim()); }
                catch (cause) { setError(formatMerchantError(cause, "返仓登记失败")); }
                finally { setBusy(false); }
              }}>确认实物返仓</button>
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
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            审核说明：{lot.reviewReason}
          </div>
        )}

        <div className="quote-editor-section">
          <FulfillmentModeFields
            mode={fulfillmentMode}
            supplierId={supplierId}
            supplierSkuCode={supplierSkuCode}
            supplierCostYuan={supplierCostYuan}
            suppliers={suppliers}
            disabled={!canEditFields}
            onModeChange={(nextMode) => {
              setFulfillmentMode(nextMode);
              if (nextMode === "SUPPLIER_DROPSHIP") {
                setDeliveryMethods(new Set(["SHIP"]));
                if (!supplierId) {
                  const first = suppliers.find((s) => s.state === "ACTIVE");
                  if (first) setSupplierId(first.id);
                }
              }
            }}
            onSupplierIdChange={setSupplierId}
            onSupplierSkuCodeChange={setSupplierSkuCode}
            onSupplierCostYuanChange={setSupplierCostYuan}
          />
        </div>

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
              value={title}
              readOnly={!canEditFields}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label className="supplier-form-field">
            <span>
              {lot.saleMode === "TAKE_ALL" ? "整批价格（元）" : "单件价格（元）"}
            </span>
            <div className="supplier-prefix-input">
              <i>¥</i>
              <input
                value={priceYuan}
                readOnly={!canEditFields}
                inputMode="decimal"
                onChange={(e) => setPriceYuan(e.target.value)}
              />
            </div>
          </label>
          <label className="supplier-form-field">
            <span>单笔运费（元）</span>
            <div className="supplier-prefix-input">
              <i>¥</i>
              <input
                value={deliveryFeeYuan}
                readOnly={!canEditFields}
                inputMode="decimal"
                onChange={(e) => setDeliveryFeeYuan(e.target.value)}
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
                    condition === opt.code ? "is-active" : ""
                  }`}
                  onClick={() => setCondition(opt.code)}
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
                      selectedExpiryDays === days ? "is-active" : ""
                    }`}
                    onClick={() => applyExpiryPreset(days)}
                  >
                    顺延 {days} 天
                  </button>
                ))}
              </div>
            )}
            <input
              type="datetime-local"
              value={expiresAt}
              readOnly={!canEditFields}
              onChange={(e) => {
                setSelectedExpiryDays(null);
                setExpiresAt(e.target.value);
              }}
            />
          </div>

          <label className="supplier-form-field supplier-field-span-2">
            <span>成色与瑕疵说明</span>
            <textarea
              className="merchant-textarea"
              rows={2}
              value={defects}
              readOnly={!canEditFields}
              onChange={(e) => setDefects(e.target.value)}
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>货源存放地点</span>
            <input
              value={sourceLocation}
              readOnly={!canEditFields}
              onChange={(e) => setSourceLocation(e.target.value)}
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>交接说明</span>
            <input
              value={handoverTerms}
              readOnly={!canEditFields}
              onChange={(e) => setHandoverTerms(e.target.value)}
            />
          </label>
          <label className="supplier-form-field supplier-field-span-2">
            <span>售后说明</span>
            <textarea
              className="merchant-textarea"
              rows={2}
              value={warrantyTerms}
              readOnly={!canEditFields}
              onChange={(e) => setWarrantyTerms(e.target.value)}
            />
          </label>
        </div>

        <div className="quote-editor-section">
          <label className="merchant-check-chip merchant-inline-toggle">
            <input
              type="checkbox"
              disabled={!canEditFields}
              checked={negotiable}
              onChange={(e) => setNegotiable(e.target.checked)}
            />
            <span>支持买家在线议价</span>
          </label>
          <div className="merchant-check-group mt-10">
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                disabled={!canEditFields}
                checked={deliveryMethods.has("SHIP")}
                onChange={() =>
                  setDeliveryMethods((prev) => {
                    const next = new Set(prev);
                    if (next.has("SHIP")) next.delete("SHIP");
                    else next.add("SHIP");
                    return next;
                  })
                }
              />
              <span>快递发货</span>
            </label>
            <label
              className={`merchant-check-chip ${
                fulfillmentMode === "SUPPLIER_DROPSHIP" ? "is-disabled" : ""
              }`}
            >
              <input
                type="checkbox"
                disabled={
                  !canEditFields || fulfillmentMode === "SUPPLIER_DROPSHIP"
                }
                checked={
                  fulfillmentMode !== "SUPPLIER_DROPSHIP" &&
                  deliveryMethods.has("PICKUP")
                }
                onChange={() =>
                  setDeliveryMethods((prev) => {
                    const next = new Set(prev);
                    if (next.has("PICKUP")) next.delete("PICKUP");
                    else next.add("PICKUP");
                    return next;
                  })
                }
              />
              <span>到店自提</span>
            </label>
          </div>

          <ProductGalleryUploader
            images={images}
            listingId={lot.listingId}
            isPublished={isPublished}
            notExpired={notExpired}
            disabled={!canEditFields}
            uploading={uploading}
            onAddFiles={addFiles}
            onSetPrimary={(id) =>
              setImages((prev) => {
                const hit = prev.find((img) => img.id === id);
                if (!hit) return prev;
                return [hit, ...prev.filter((img) => img.id !== id)];
              })
            }
            onRemove={(id) =>
              setImages((prev) => prev.filter((img) => img.id !== id))
            }
          />
        </div>

        {error && (
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            {error}
          </div>
        )}
      </div>
      <div className="supplier-drawer-footer">
        <button
          type="button"
          className="supplier-outline-button"
          disabled={busy || uploading}
          onClick={onClose}
        >
          关闭
        </button>
        {(lot.listingState === "SUSPENDED" ||
          lot.listingState === "REJECTED") &&
          canEdit && (
            <button
              type="button"
              className="supplier-outline-button"
              disabled={busy}
              onClick={() => void onResubmit()}
            >
              直接重新提审
            </button>
          )}
        {canEditFields && (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={busy || uploading}
            onClick={() => void submitRevise()}
          >
            {busy
              ? "提交中…"
              : isPublished
                ? "下架并保存修改"
                : "保存修订并重新送审"}
          </button>
        )}
      </div>
    </SupplierDrawer>
  );
}
