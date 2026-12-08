import { useEffect, useReducer, useRef, useState } from "react";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import type { Product, SupplierItem, ToastMessage } from "../../../types";
import { formatMerchantError, uploadProductImage } from "../merchantApi";
import { createOwnedBlobUrlRegistry, uploadMerchantGalleryFiles } from "../ownedBlobUrls";
import { suspendMerchantListing } from "../api/merchantListingApi";
import {
  loadMerchantOfferDetail,
  reviseMerchantWholesale,
  type MerchantWholesaleDetail,
} from "../api/merchantWholesaleApi";
import { SupplierDrawer } from "../shared";
import { type EditorTab, resolveOfferDisplayReason } from "./offerHelpers";
import {
  buildMockRevisedWholesaleDetail,
  buildRevisedWholesaleProduct,
  createInitialQuoteEditorState,
  quoteEditorReducer,
  validateQuotePricing,
  validateQuoteProfileRevision,
} from "./quoteEditorModel";
import { QuoteEditorPricingTab } from "./QuoteEditorPricingTab";
import { QuoteEditorProfileTab } from "./QuoteEditorProfileTab";

export function QuoteEditor({
  product,
  initialTab = "pricing",
  initialDetail,
  hasStockAccess,
  canReadInventory,
  suppliers,
  categoryLabel,
  canEdit,
  canClone,
  onCloneVariant,
  onClose,
  onResubmit,
  onSaved,
  onNotify,
}: {
  product: Product;
  initialTab?: EditorTab;
  initialDetail?: MerchantWholesaleDetail;
  hasStockAccess: boolean;
  canReadInventory: boolean;
  suppliers: SupplierItem[];
  categoryLabel: string;
  canEdit: boolean;
  canClone: boolean;
  onCloneVariant: () => void;
  onClose: () => void;
  onResubmit?: () => Promise<void> | void;
  onSaved: (product: Product, detail?: MerchantWholesaleDetail) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [activeTab, setActiveTab] = useState<EditorTab>(initialTab);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const busyRef = useRef(false);
  const uploadingRef = useRef(false);
  const mountedRef = useRef(true);
  const blobUrlsRef = useRef(createOwnedBlobUrlRegistry());

  useEffect(() => {
    mountedRef.current = true;
    const registry = blobUrlsRef.current;
    return () => {
      mountedRef.current = false;
      registry.revokeAll();
    };
  }, []);

  const seedTiers = product.tiers?.length
    ? product.tiers
    : [{ threshold: 1, unitPrice: product.price }];
  const initialTierSignature = seedTiers
    .map((t, idx) => `${idx === 0 ? "1" : String(t.threshold)}:${t.unitPrice}`)
    .join("|");
  const initialMoqStr = String(product.minOrderQty ?? 1);
  const initialStepStr = String(product.purchaseStep ?? 1);

  const [form, dispatch] = useReducer(
    quoteEditorReducer,
    { product, initialDetail, suppliers, isLive: api.isLive() },
    createInitialQuoteEditorState,
  );

  useEffect(() => {
    const offerId = product.offerId || product.id;
    if (!api.isLive() || !offerId || initialDetail) return;
    let cancelled = false;
    setLoadingDetail(true);
    loadMerchantOfferDetail(offerId)
      .then((fresh) => {
        if (cancelled || !fresh) return;
        dispatch({
          type: "SYNC_FRESH_DETAIL",
          fresh,
          productImageUrl: product.imageUrl,
          firstActiveSupplierId: suppliers.find((s) => s.state === "ACTIVE")?.id,
        });
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [product.id, product.offerId, product.imageUrl, initialDetail, suppliers]);

  const visibleDrafts =
    form.mode === "SINGLE"
      ? [
          {
            threshold: "1",
            unitPrice: form.tierDrafts[0]?.unitPrice ?? String(product.price),
          },
        ]
      : form.tierDrafts;

  const currentTierSig = visibleDrafts
    .map((t, idx) => `${idx === 0 ? "1" : t.threshold}:${t.unitPrice}`)
    .join("|");
  const pricingDirty =
    form.minOrderQty !== initialMoqStr ||
    form.purchaseStep !== initialStepStr ||
    currentTierSig !== initialTierSignature;

  const dirty = canEdit && (pricingDirty || form.profileEdited);

  const savePricing = async () => {
    if (busyRef.current || uploadingRef.current) return;
    const validation = validateQuotePricing(
      form.minOrderQty,
      form.purchaseStep,
      visibleDrafts,
    );
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    busyRef.current = true;
    setError("");
    setBusy(true);
    try {
      const updated = await api.repriceWholesale(product, validation.value);
      if (!mountedRef.current) return;
      onNotify("报价已更新并提交平台重新审核", "success");
      onSaved(updated);
    } catch (cause) {
      if (mountedRef.current) setError(formatMerchantError(cause, "报价保存失败，请重试"));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleRemoveImage = (id: string) => {
    blobUrlsRef.current.revoke(id);
    dispatch({ type: "REMOVE_IMAGE", id });
  };

  const addRevFiles = async (files: File[]) => {
    if (uploadingRef.current || busyRef.current) return;
    if (form.revImages.length + files.length > 8) {
      setError("最多保留 8 张商品实拍图");
      return;
    }
    uploadingRef.current = true;
    setUploading(true);
    setError("");
    try {
      const { uploaded, localUrls } = await uploadMerchantGalleryFiles(files, {
        isLive: api.isLive(),
        mockPrefix: "mock_rev_off",
        uploadProductImage,
        getCachedEvidenceUrl: (id) => api.getCachedEvidenceUrl(id),
        isMounted: () => mountedRef.current,
      });
      if (!mountedRef.current) {
        for (const url of localUrls.values()) URL.revokeObjectURL(url);
        return;
      }
      blobUrlsRef.current.trackAll(localUrls);
      dispatch({ type: "APPEND_IMAGES", items: uploaded });
    } catch (cause) {
      if (mountedRef.current) setError(formatMerchantError(cause, "上传实拍图片失败"));
    } finally {
      uploadingRef.current = false;
      if (mountedRef.current) setUploading(false);
    }
  };

  const saveProfileRevision = async () => {
    if (busyRef.current || uploadingRef.current) return;
    const validation = validateQuoteProfileRevision(canEdit, form, product);
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    const v = validation.value;
    busyRef.current = true;
    setError("");
    setBusy(true);
    try {
      const offerId = product.offerId || product.id;
      const listingId = product.listingId || product.id;
      let savedDetail: MerchantWholesaleDetail;
      if (api.isLive()) {
        if (product.status === "PUBLISHED") {
          await suspendMerchantListing(listingId, "下架修改商品资料与代发设置");
          if (!mountedRef.current) return;
        }
        savedDetail = await reviseMerchantWholesale({
          offerId,
          expectedVersion: form.offerVersion,
          title: v.title,
          description: v.effectiveDesc,
          images: form.revImages.map((img) => img.id),
          deliveryMethods: v.activeMethods,
          deliveryFeeCents: v.feeCents,
          specs: v.specsRecord,
          fulfillmentMode: form.revFulfillmentMode,
          supplierId: v.supplierId,
          supplierSkuCode: v.supplierSkuCode,
          supplierCostCents: v.resolvedCostCents,
        });
        if (!mountedRef.current) return;
      } else {
        savedDetail = buildMockRevisedWholesaleDetail({
          offerId,
          form,
          product,
          initialDetail,
          validated: v,
        });
      }
      blobUrlsRef.current.handoff(form.revImages, (id, url) => api.cacheEvidenceUrl(id, url));
      const nextProduct = buildRevisedWholesaleProduct({
        product,
        form,
        validated: v,
        savedDetail,
        getCachedEvidenceUrl: (id) => api.getCachedEvidenceUrl(id),
      });
      onNotify(
        product.status === "PUBLISHED"
          ? "已自动下架并保存商品资料修改，进入重新审核"
          : "商品资料与代发设置已保存并送审",
        "success",
      );
      onSaved(nextProduct, savedDetail);
    } catch (cause) {
      if (mountedRef.current) setError(formatMerchantError(cause, "保存商品资料失败"));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleResubmit = async () => {
    if (!canEdit || !onResubmit || busyRef.current || uploadingRef.current) return;
    busyRef.current = true;
    setError("");
    setBusy(true);
    try {
      await onResubmit();
    } catch (cause) {
      if (mountedRef.current) {
        setError(formatMerchantError(cause, "重新提审失败"));
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  const stockSubtitle = hasStockAccess
    ? `可售库存 ${product.stock.toLocaleString()} ${product.unit ?? "件"}`
    : canReadInventory
      ? "库存待同步"
      : "无库存权限";

  return (
    <SupplierDrawer
      title="编辑商品与报价"
      subtitle={`货号 ${product.skuCode || product.id} · ${stockSubtitle}`}
      dirty={dirty}
      busy={busy || uploading}
      onClose={onClose}
      className="quote-editor-drawer"
    >
      <div className="drawer-tab-bar" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "pricing"}
          className={activeTab === "pricing" ? "is-active" : ""}
          onClick={() => {
            setError("");
            setActiveTab("pricing");
          }}
        >
          改价与起批
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "profile"}
          className={activeTab === "profile" ? "is-active" : ""}
          onClick={() => {
            setError("");
            setActiveTab("profile");
          }}
        >
          商品资料与代发
        </button>
      </div>

      <div className="quote-editor-scroll">
        <div className="quote-product-summary">
          <MerchantProductVisual product={product} />
          <div>
            <b>{product.title}</b>
            <span>
              分类：{categoryLabel} · 单位：{product.unit ?? "件"}
            </span>
            <small>
              当前状态：
              {product.status === "PUBLISHED"
                ? "在售中"
                : product.status === "REJECTED"
                  ? "已驳回"
                  : product.status === "SUSPENDED"
                    ? "已下架"
                    : "待审核"}
            </small>
          </div>
        </div>

        {resolveOfferDisplayReason(product) && (
          <div
            className={
              product.status === "REJECTED" || product.status === "SUSPENDED"
                ? "supplier-inline-error"
                : "supplier-readonly-note mb-12"
            }
          >
            <Icon
              name={
                product.status === "REJECTED" || product.status === "SUSPENDED"
                  ? "alert"
                  : "shield"
              }
              size={15}
            />
            <span>审核说明：{resolveOfferDisplayReason(product)}</span>
          </div>
        )}

        {activeTab === "pricing" ? (
          <QuoteEditorPricingTab
            mode={form.mode}
            visibleDrafts={visibleDrafts}
            totalTierCount={form.tierDrafts.length}
            minOrderQty={form.minOrderQty}
            purchaseStep={form.purchaseStep}
            unit={product.unit ?? "件"}
            fallbackPrice={product.price}
            dispatch={dispatch}
          />
        ) : (
          <QuoteEditorProfileTab
            product={product}
            form={form}
            suppliers={suppliers}
            categoryLabel={categoryLabel}
            canEdit={canEdit}
            canClone={canClone}
            loadingDetail={loadingDetail}
            uploading={uploading}
            onCloneVariant={onCloneVariant}
            onAddFiles={(files) => void addRevFiles(files)}
            onRemoveImage={handleRemoveImage}
            dispatch={dispatch}
          />
        )}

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
          取消
        </button>
        {onResubmit && activeTab === "pricing" && (
          <button
            type="button"
            className="supplier-outline-button"
            disabled={!canEdit || busy || uploading}
            onClick={() => void handleResubmit()}
          >
            直接重新提审
          </button>
        )}
        {activeTab === "pricing" ? (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={!canEdit || busy || uploading}
            onClick={() => void savePricing()}
          >
            {busy ? "保存中…" : canEdit ? "保存并重新审核" : "无编辑权限"}
          </button>
        ) : (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={!canEdit || busy || uploading || loadingDetail}
            onClick={() => void saveProfileRevision()}
          >
            {busy
              ? "提交中…"
              : product.status === "PUBLISHED"
                ? "下架并保存修改"
                : "保存资料并重新送审"}
          </button>
        )}
      </div>
    </SupplierDrawer>
  );
}
