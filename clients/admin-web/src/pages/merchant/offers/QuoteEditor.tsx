import {
  centsToYuanInput,
  centsToCompactYuanInput,
  parseYuanToCents,
  parseOptionalYuanToCents,
} from "../../../domain/money";
import { useEffect, useState } from "react";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { Icon } from "../../../components/ui";
import { api } from "../../../services/api";
import type {
  DeliveryMethod,
  FulfillmentMode,
  Product,
  SupplierItem,
  ToastMessage,
} from "../../../types";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import { ProductGalleryUploader, type GalleryImageItem } from "../ProductGalleryUploader";
import { formatMerchantError, uploadProductImage } from "../merchantApi";
import { suspendMerchantListing } from "../api/merchantListingApi";
import { loadMerchantOfferDetail, reviseMerchantWholesale, type MerchantWholesaleDetail } from "../api/merchantWholesaleApi";
import { SupplierDrawer } from "../shared";
import {
  type EditorTab,
  formatDiscountTag,
  parseSpecsText,
  resolveOfferDisplayReason,
} from "./offerHelpers";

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

  // Tab 1: Pricing & MOQ
  const seedTiers = product.tiers?.length
    ? product.tiers
    : [{ threshold: 1, unitPrice: product.price }];
  const initialTierSignature = seedTiers
    .map((t, idx) => `${idx === 0 ? "1" : String(t.threshold)}:${t.unitPrice}`)
    .join("|");
  const initialMoqStr = String(product.minOrderQty ?? 1);
  const initialStepStr = String(product.purchaseStep ?? 1);

  const [mode, setMode] = useState<"SINGLE" | "TIER">(
    seedTiers.length > 1 ? "TIER" : "SINGLE",
  );
  const [tierDrafts, setTierDrafts] = useState<
    Array<{ threshold: string; unitPrice: string }>
  >(() =>
    seedTiers.map((t, idx) => ({
      threshold: idx === 0 ? "1" : String(t.threshold),
      unitPrice: String(t.unitPrice),
    })),
  );
  const [minOrderQty, setMinOrderQty] = useState(initialMoqStr);
  const [purchaseStep, setPurchaseStep] = useState(initialStepStr);

  // Tab 2: Profile & Dropship (`wholesale.revise`)
  const [offerVersion, setOfferVersion] = useState<number>(
    initialDetail?.version ??
      product.offerVersion ??
      product.contentVersion ??
      0,
  );
  const [spuId, setSpuId] = useState(
    initialDetail?.spuId || product.offerId || product.id,
  );
  const [revTitle, setRevTitle] = useState(
    initialDetail?.title || product.title,
  );
  const [revDesc, setRevDesc] = useState(initialDetail?.description ?? "");
  const [revSpecs, setRevSpecs] = useState<
    Array<{ key: string; value: string }>
  >(() =>
    initialDetail && Object.keys(initialDetail.specs).length > 0
      ? Object.entries(initialDetail.specs).map(([key, value]) => ({
          key,
          value,
        }))
      : parseSpecsText(product.specs),
  );
  const [revImages, setRevImages] = useState<GalleryImageItem[]>(() => {
    if (initialDetail?.images?.length) {
      return initialDetail.images.map((id, i) => ({
        id,
        name: `实拍图 ${i + 1}`,
        previewUrl: i === 0 ? product.imageUrl : undefined,
      }));
    }
    if (product.evidenceId) {
      return [
        {
          id: product.evidenceId,
          name: product.title,
          previewUrl: product.imageUrl,
        },
      ];
    }
    return !api.isLive()
      ? [
          {
            id: `mock_img_${product.id}`,
            name: product.title,
            previewUrl: product.imageUrl,
          },
        ]
      : [];
  });
  const [revDeliveryMethods, setRevDeliveryMethods] = useState<
    Set<DeliveryMethod>
  >(() => new Set(initialDetail?.deliveryMethods ?? ["SHIP", "PICKUP"]));
  const [revDeliveryFeeYuan, setRevDeliveryFeeYuan] = useState(() =>
    initialDetail != null ? centsToCompactYuanInput(initialDetail.deliveryFeeCents) : "0",
  );
  const [revFulfillmentMode, setRevFulfillmentMode] = useState<FulfillmentMode>(
    () =>
      initialDetail?.fulfillmentMode ??
      (product.stockSource === "DROPSHIP"
        ? "SUPPLIER_DROPSHIP"
        : "COMPANY_WAREHOUSE"),
  );
  const [revSupplierId, setRevSupplierId] = useState(
    () =>
      initialDetail?.supplierId ||
      suppliers.find((s) => s.state === "ACTIVE")?.id ||
      "",
  );
  const [revSupplierSkuCode, setRevSupplierSkuCode] = useState(
    () => initialDetail?.supplierSkuCode ?? "",
  );
  const [revSupplierCostYuan, setRevSupplierCostYuan] = useState(() =>
    initialDetail?.supplierCostCents != null
      ? centsToYuanInput(initialDetail.supplierCostCents)
      : "",
  );
  const [profileEdited, setProfileEdited] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const offerId = product.offerId || product.id;
    if (!api.isLive() || !offerId || initialDetail) return;
    let cancelled = false;
    setLoadingDetail(true);
    loadMerchantOfferDetail(offerId)
      .then((fresh) => {
        if (cancelled || !fresh) return;
        setOfferVersion(fresh.version);
        setSpuId(fresh.spuId);
        setRevTitle(fresh.title);
        setRevDesc(fresh.description);
        setRevSpecs(
          Object.keys(fresh.specs).length > 0
            ? Object.entries(fresh.specs).map(([key, value]) => ({
                key,
                value,
              }))
            : [{ key: "", value: "" }],
        );
        setRevImages(
          fresh.images.map((id, i) => ({
            id,
            name: `实拍图 ${i + 1}`,
            previewUrl: i === 0 ? product.imageUrl : undefined,
          })),
        );
        setRevDeliveryMethods(new Set(fresh.deliveryMethods));
        setRevDeliveryFeeYuan(centsToCompactYuanInput(fresh.deliveryFeeCents));
        setRevFulfillmentMode(fresh.fulfillmentMode);
        setRevSupplierId(
          fresh.supplierId ||
            suppliers.find((s) => s.state === "ACTIVE")?.id ||
            "",
        );
        setRevSupplierSkuCode(fresh.supplierSkuCode);
        setRevSupplierCostYuan(
          fresh.supplierCostCents != null
            ? centsToYuanInput(fresh.supplierCostCents)
            : "",
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [product.id, product.offerId, product.imageUrl, initialDetail, suppliers]);

  const visibleDrafts =
    mode === "SINGLE"
      ? [
          {
            threshold: "1",
            unitPrice: tierDrafts[0]?.unitPrice ?? String(product.price),
          },
        ]
      : tierDrafts;

  const currentTierSig = visibleDrafts
    .map((t, idx) => `${idx === 0 ? "1" : t.threshold}:${t.unitPrice}`)
    .join("|");
  const pricingDirty =
    minOrderQty !== initialMoqStr ||
    purchaseStep !== initialStepStr ||
    currentTierSig !== initialTierSignature;

  const dirty = canEdit && (pricingDirty || profileEdited);

  const basePriceNum = Number.parseFloat(visibleDrafts[0]?.unitPrice ?? "0");

  const updateTierDraft = (
    index: number,
    field: "threshold" | "unitPrice",
    rawValue: string,
  ) => {
    setTierDrafts((previous) =>
      previous.map((tier, tierIndex) =>
        tierIndex === index ? { ...tier, [field]: rawValue } : tier,
      ),
    );
  };

  const addTier = () => {
    setTierDrafts((previous) => {
      const last = previous[previous.length - 1] ?? {
        threshold: "1",
        unitPrice: String(product.price),
      };
      const lastTh = Number(last.threshold) || 1;
      const lastUp = Number.parseFloat(last.unitPrice) || product.price;
      return [
        ...previous,
        {
          threshold: String(Math.max(lastTh + 10, lastTh * 2)),
          unitPrice: Math.max(
            0.01,
            Number((lastUp * 0.96).toFixed(2)),
          ).toFixed(2),
        },
      ];
    });
  };

  const removeTier = (index: number) => {
    if (index === 0) return;
    setTierDrafts((previous) =>
      previous.filter((_, tierIndex) => tierIndex !== index),
    );
  };

  const savePricing = async () => {
    if (!Number.isInteger(Number(minOrderQty)) || Number(minOrderQty) < 1) {
      setError("最小起批量必须为正整数");
      return;
    }
    if (!Number.isInteger(Number(purchaseStep)) || Number(purchaseStep) < 1) {
      setError("加购步长必须为正整数");
      return;
    }
    const parsed: Array<{ threshold: number; unitPrice: string; unitPriceCents: number }> = [];
    for (let index = 0; index < visibleDrafts.length; index += 1) {
      const raw = visibleDrafts[index];
      const threshold = index === 0 ? 1 : Number(raw.threshold);
      const unitPriceCents = parseYuanToCents(raw.unitPrice);
      if (!Number.isInteger(threshold) || threshold < 1) {
        setError("阶梯起订数量必须为正整数");
        return;
      }
      if (unitPriceCents === null || unitPriceCents <= 0) {
        setError("请填写大于 0 的有效单价");
        return;
      }
      if (index > 0 && threshold <= parsed[index - 1].threshold) {
        setError("阶梯起订数量必须严格递增");
        return;
      }
      if (index > 0 && unitPriceCents > parsed[index - 1].unitPriceCents) {
        setError("阶梯单价不能高于前一档");
        return;
      }
      parsed.push({ threshold, unitPrice: raw.unitPrice, unitPriceCents });
    }
    setError("");
    setBusy(true);
    try {
      const updated = await api.repriceWholesale(product, {
        minOrderQty: Number(minOrderQty),
        purchaseStep: Number(purchaseStep),
        tiers: parsed,
      });
      onNotify("报价已更新并提交平台重新审核", "success");
      onSaved(updated);
    } catch (cause) {
      setError(formatMerchantError(cause, "报价保存失败，请重试"));
    } finally {
      setBusy(false);
    }
  };

  const addRevFiles = async (files: File[]) => {
    if (revImages.length + files.length > 8) {
      setError("最多保留 8 张商品实拍图");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const uploaded: GalleryImageItem[] = [];
      for (const file of files) {
        const id = api.isLive()
          ? await uploadProductImage(file)
          : `mock_rev_off_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        uploaded.push({
          id,
          name: file.name,
          previewUrl: URL.createObjectURL(file),
        });
      }
      setProfileEdited(true);
      setRevImages((prev) => [...prev, ...uploaded]);
    } catch (cause) {
      setError(formatMerchantError(cause, "上传实拍图片失败"));
    } finally {
      setUploading(false);
    }
  };

  const saveProfileRevision = async () => {
    if (!canEdit) {
      setError("当前岗位无商品编辑权限");
      return;
    }
    if (!revTitle.trim()) {
      setError("商品标题不能为空");
      return;
    }
    const feeCents = parseOptionalYuanToCents(revDeliveryFeeYuan);
    if (feeCents === null || Number(revDeliveryFeeYuan) < 0) {
      setError("运费不能为负数");
      return;
    }
    if (revFulfillmentMode === "SUPPLIER_DROPSHIP" && !revSupplierId.trim()) {
      setError("请选择合作代发供应商");
      return;
    }
    const hasCost = revFulfillmentMode === "SUPPLIER_DROPSHIP" && revSupplierCostYuan.trim();
    const resolvedCostCents = hasCost ? parseYuanToCents(revSupplierCostYuan) : null;
    if (hasCost && (resolvedCostCents === null || resolvedCostCents < 0)) {
      setError("请填写有效的代发结算底价");
      return;
    }
    const activeMethods: DeliveryMethod[] =
      revFulfillmentMode === "SUPPLIER_DROPSHIP"
        ? ["SHIP"]
        : Array.from(revDeliveryMethods);
    if (activeMethods.length === 0) {
      setError("请至少保留一种交付方式");
      return;
    }
    if (revImages.length === 0) {
      setError("请至少保留 1 张商品实拍图");
      return;
    }
    const specsRecord: Record<string, string> = {};
    for (const pair of revSpecs) {
      const k = pair.key.trim();
      const v = pair.value.trim();
      if (!k && !v) continue;
      if (!k || !v) {
        setError("规格参数需同时填写名称与值，或删除空白行");
        return;
      }
      specsRecord[k] = v;
    }

    const effectiveDesc =
      revDesc.trim() ||
      `${revTitle.trim()}，${product.minOrderQty ?? 1}${product.unit ?? "件"}起批`;

    setError("");
    setBusy(true);
    try {
      const offerId = product.offerId || product.id;
      const listingId = product.listingId || product.id;
      let savedDetail: MerchantWholesaleDetail;

      if (api.isLive()) {
        if (product.status === "PUBLISHED") {
          await suspendMerchantListing(listingId, "下架修改商品资料与代发设置");
        }
        savedDetail = await reviseMerchantWholesale({
          offerId,
          expectedVersion: offerVersion,
          title: revTitle.trim(),
          description: effectiveDesc,
          images: revImages.map((img) => img.id),
          deliveryMethods: activeMethods,
          deliveryFeeCents: feeCents,
          specs: specsRecord,
          fulfillmentMode: revFulfillmentMode,
          supplierId:
            revFulfillmentMode === "SUPPLIER_DROPSHIP"
              ? revSupplierId.trim()
              : "",
          supplierSkuCode:
            revFulfillmentMode === "SUPPLIER_DROPSHIP"
              ? revSupplierSkuCode.trim()
              : "",
          supplierCostCents: resolvedCostCents,
        });
      } else {
        savedDetail = {
          id: offerId,
          version: offerVersion + 1,
          merchantId: product.merchantId,
          spuId,
          skuCode: product.skuCode ?? "",
          title: revTitle.trim(),
          category: product.category,
          unit: product.unit ?? "件",
          minOrderQty: product.minOrderQty ?? 1,
          purchaseStep: product.purchaseStep ?? 1,
          tiers: (product.tiers ?? []).map((t) => ({
            threshold: t.threshold,
            unitPriceCents: parseYuanToCents(t.unitPrice) ?? 0,
          })),
          mixedGroupId: initialDetail?.mixedGroupId ?? "",
          deliveryMethods: activeMethods,
          deliveryFeeCents: feeCents,
          description: effectiveDesc,
          images: revImages.map((img) => img.id),
          specs: specsRecord,
          fulfillmentMode: revFulfillmentMode,
          supplierId:
            revFulfillmentMode === "SUPPLIER_DROPSHIP"
              ? revSupplierId.trim()
              : "",
          supplierSkuCode:
            revFulfillmentMode === "SUPPLIER_DROPSHIP"
              ? revSupplierSkuCode.trim()
              : "",
          supplierCostCents: resolvedCostCents,
        };
      }

      const specsText = Object.entries(specsRecord)
        .map(([k, v]) => `${k}：${v}`)
        .join(" · ");
      const primaryImg = revImages[0];
      const nextProduct: Product = {
        ...product,
        title: revTitle.trim(),
        specs: specsText,
        offerVersion: savedDetail.version,
        contentVersion: savedDetail.version,
        status: "PENDING_REVIEW",
        quoteStatus: "PENDING",
        stockSource:
          revFulfillmentMode === "SUPPLIER_DROPSHIP" ? "DROPSHIP" : "SELF",
        evidenceId: primaryImg?.id ?? product.evidenceId,
        imageUrl:
          primaryImg?.previewUrl ??
          (primaryImg ? api.getCachedEvidenceUrl(primaryImg.id) : undefined) ??
          product.imageUrl,
        reason: "修订内容，待重新审核",
        updatedAt: "刚刚",
      };
      onNotify(
        product.status === "PUBLISHED"
          ? "已自动下架并保存商品资料修改，进入重新审核"
          : "商品资料与代发设置已保存并送审",
        "success",
      );
      onSaved(nextProduct, savedDetail);
    } catch (cause) {
      setError(formatMerchantError(cause, "保存商品资料失败"));
    } finally {
      setBusy(false);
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
          <div className="supplier-inline-error">
            <Icon name="alert" size={15} />
            审核说明：{resolveOfferDisplayReason(product)}
          </div>
        )}

        {activeTab === "pricing" ? (
          <>
            <div className="quote-editor-section">
              <h3>报价模式</h3>
              <div className="quote-mode-options">
                <label>
                  <input
                    type="radio"
                    checked={mode === "SINGLE"}
                    onChange={() => setMode("SINGLE")}
                  />
                  <i />
                  <span>一口批发价</span>
                </label>
                <label>
                  <input
                    type="radio"
                    checked={mode === "TIER"}
                    onChange={() => setMode("TIER")}
                  />
                  <i />
                  <span>多档阶梯价</span>
                </label>
              </div>
              <div className="quote-tier-heading">
                <b>{mode === "TIER" ? "阶梯批发价" : "基准批发价"}</b>
                <small>阶梯数量递增，高档位单价不高于前一档</small>
              </div>
              <div className="quote-tier-editor">
                <div className="quote-tier-row is-head">
                  <span>起批档位（{product.unit ?? "件"}）</span>
                  <span>单价（元/{product.unit ?? "件"}）</span>
                  <span />
                </div>
                {visibleDrafts.map((tier, index) => {
                  const disc =
                    index > 0
                      ? formatDiscountTag(
                          basePriceNum,
                          Number.parseFloat(tier.unitPrice),
                        )
                      : "";
                  return (
                    <div className="quote-tier-row" key={index}>
                      {index === 0 ? (
                        <span className="quote-tier-base-badge">基准批发价</span>
                      ) : (
                        <label className="quote-tier-input">
                          <small>满</small>
                          <input
                            value={tier.threshold}
                            inputMode="numeric"
                            aria-label={`第${index + 1}档起订数量`}
                            onChange={(event) =>
                              updateTierDraft(
                                index,
                                "threshold",
                                event.target.value,
                              )
                            }
                          />
                        </label>
                      )}
                      <label className="quote-tier-input">
                        <small>¥</small>
                        <input
                          value={tier.unitPrice}
                          inputMode="decimal"
                          aria-label={`第${index + 1}档单价`}
                          onChange={(event) =>
                            updateTierDraft(
                              index,
                              "unitPrice",
                              event.target.value,
                            )
                          }
                        />
                        {disc && <em className="tier-discount-tag">{disc}</em>}
                      </label>
                      <button
                        type="button"
                        className="quote-tier-delete"
                        onClick={() => removeTier(index)}
                        aria-label={`删除第${index + 1}档`}
                        disabled={index === 0 || mode === "SINGLE"}
                      >
                        <Icon name="close" size={15} />
                      </button>
                    </div>
                  );
                })}
              </div>
              {mode === "TIER" && (
                <button
                  type="button"
                  className="quote-add-tier"
                  onClick={addTier}
                  disabled={tierDrafts.length >= 30}
                >
                  <Icon name="plus" size={15} />
                  添加阶梯
                </button>
              )}
            </div>

            <div className="quote-editor-section quote-field-grid">
              <label className="supplier-form-field">
                <span>
                  最小起批量 <em>*</em>
                </span>
                <div className="supplier-suffix-input">
                  <input
                    value={minOrderQty}
                    inputMode="numeric"
                    onChange={(event) => setMinOrderQty(event.target.value)}
                  />
                  <i>{product.unit ?? "件"}</i>
                </div>
              </label>
              <label className="supplier-form-field">
                <span>
                  加购步长 <em>*</em>
                </span>
                <div className="supplier-suffix-input">
                  <input
                    value={purchaseStep}
                    inputMode="numeric"
                    onChange={(event) => setPurchaseStep(event.target.value)}
                  />
                  <i>{product.unit ?? "件"}</i>
                </div>
              </label>
            </div>
          </>
        ) : (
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
                mode={revFulfillmentMode}
                supplierId={revSupplierId}
                supplierSkuCode={revSupplierSkuCode}
                supplierCostYuan={revSupplierCostYuan}
                suppliers={suppliers}
                disabled={!canEdit}
                onModeChange={(nextMode) => {
                  setProfileEdited(true);
                  setRevFulfillmentMode(nextMode);
                  if (nextMode === "SUPPLIER_DROPSHIP") {
                    setRevDeliveryMethods(new Set(["SHIP"]));
                    if (!revSupplierId) {
                      const first = suppliers.find((s) => s.state === "ACTIVE");
                      if (first) setRevSupplierId(first.id);
                    }
                  }
                }}
                onSupplierIdChange={(val) => {
                  setProfileEdited(true);
                  setRevSupplierId(val);
                }}
                onSupplierSkuCodeChange={(val) => {
                  setProfileEdited(true);
                  setRevSupplierSkuCode(val);
                }}
                onSupplierCostYuanChange={(val) => {
                  setProfileEdited(true);
                  setRevSupplierCostYuan(val);
                }}
              />
            </div>

            <div className="quote-editor-section quote-field-grid">
              <label className="supplier-form-field supplier-field-span-2">
                <span>
                  商品标题 <em>*</em>
                </span>
                <input
                  value={revTitle}
                  readOnly={!canEdit}
                  onChange={(e) => {
                    setProfileEdited(true);
                    setRevTitle(e.target.value);
                  }}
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
                <small>款号：{spuId}</small>
              </div>
              <div className="merchant-kv-list">
                {revSpecs.map((pair, idx) => (
                  <div className="merchant-kv-row" key={idx}>
                    <input
                      value={pair.key}
                      readOnly={!canEdit}
                      onChange={(e) => {
                        setProfileEdited(true);
                        setRevSpecs((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, key: e.target.value } : item,
                          ),
                        );
                      }}
                      placeholder="规格名"
                    />
                    <input
                      value={pair.value}
                      readOnly={!canEdit}
                      onChange={(e) => {
                        setProfileEdited(true);
                        setRevSpecs((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, value: e.target.value }
                              : item,
                          ),
                        );
                      }}
                      placeholder="规格值"
                    />
                    <button
                      type="button"
                      className="quote-tier-delete"
                      disabled={!canEdit}
                      onClick={() => {
                        setProfileEdited(true);
                        setRevSpecs((prev) =>
                          prev.length === 1
                            ? [{ key: "", value: "" }]
                            : prev.filter((_, i) => i !== idx),
                        );
                      }}
                      aria-label="移除规格行"
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </div>
                ))}
              </div>
              {canEdit && revSpecs.length < 10 && (
                <button
                  type="button"
                  className="quote-add-tier"
                  onClick={() => {
                    setProfileEdited(true);
                    setRevSpecs((prev) => [...prev, { key: "", value: "" }]);
                  }}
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
                    checked={revDeliveryMethods.has("SHIP")}
                    onChange={() => {
                      setProfileEdited(true);
                      setRevDeliveryMethods((prev) => {
                        const next = new Set(prev);
                        if (next.has("SHIP")) next.delete("SHIP");
                        else next.add("SHIP");
                        return next;
                      });
                    }}
                  />
                  <span>快递物流发货</span>
                </label>
                <label
                  className={`merchant-check-chip ${
                    revFulfillmentMode === "SUPPLIER_DROPSHIP"
                      ? "is-disabled"
                      : ""
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={
                      !canEdit || revFulfillmentMode === "SUPPLIER_DROPSHIP"
                    }
                    checked={
                      revFulfillmentMode !== "SUPPLIER_DROPSHIP" &&
                      revDeliveryMethods.has("PICKUP")
                    }
                    onChange={() => {
                      setProfileEdited(true);
                      setRevDeliveryMethods((prev) => {
                        const next = new Set(prev);
                        if (next.has("PICKUP")) next.delete("PICKUP");
                        else next.add("PICKUP");
                        return next;
                      });
                    }}
                  />
                  <span>支持到店自提</span>
                </label>
                <label className="supplier-form-field merchant-inline-fee">
                  <span>单笔运费（元）</span>
                  <input
                    value={revDeliveryFeeYuan}
                    readOnly={!canEdit}
                    inputMode="decimal"
                    onChange={(e) => {
                      setProfileEdited(true);
                      setRevDeliveryFeeYuan(e.target.value);
                    }}
                  />
                </label>
              </div>

              <ProductGalleryUploader
                images={revImages}
                listingId={product.listingId || product.id}
                isPublished={product.status === "PUBLISHED"}
                disabled={!canEdit}
                uploading={uploading}
                onAddFiles={addRevFiles}
                onSetPrimary={(id) => {
                  setProfileEdited(true);
                  setRevImages((prev) => {
                    const hit = prev.find((img) => img.id === id);
                    if (!hit) return prev;
                    return [hit, ...prev.filter((img) => img.id !== id)];
                  });
                }}
                onRemove={(id) => {
                  setProfileEdited(true);
                  setRevImages((prev) => prev.filter((img) => img.id !== id));
                }}
              />

              <label className="supplier-form-field">
                <span>采购说明</span>
                <textarea
                  className="merchant-textarea"
                  rows={2}
                  value={revDesc}
                  readOnly={!canEdit}
                  onChange={(e) => {
                    setProfileEdited(true);
                    setRevDesc(e.target.value);
                  }}
                  placeholder="补充整箱包装规格、发货时效与开票说明"
                />
              </label>
            </div>
          </>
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
            disabled={!canEdit || busy}
            onClick={() => void onResubmit()}
          >
            直接重新提审
          </button>
        )}
        {activeTab === "pricing" ? (
          <button
            type="button"
            className="supplier-primary-button"
            disabled={!canEdit || busy}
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
