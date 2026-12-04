import { useEffect, useMemo, useState } from "react";
import { parseYuanToCents } from "../../../domain/money";
import type {
  ClearanceLotAssetLine,
  DeliveryMethod,
  FulfillmentMode,
} from "../../../generated/contracts";
import { Icon, formatCategory } from "../../../components/ui";
import { api } from "../../../services/api";
import type { CategoryOption, SupplierItem } from "../../../types";
import { FulfillmentModeFields } from "../FulfillmentModeFields";
import {
  ProductGalleryUploader,
  type GalleryImageItem,
} from "../ProductGalleryUploader";
import { formatMerchantError, uploadProductImage } from "../merchantApi";
import { createClearanceLot } from "../api/merchantClearanceApi";
import { SupplierDrawer, formatDateTimeInput } from "../shared";
import {
  CLEARANCE_UNIT_PILLS,
  CONDITION_OPTIONS,
  EXPIRY_DAY_PILLS,
  STANDARD_OWNERSHIP_DECLARATION,
} from "./clearanceHelpers";

export function ClearanceCreateDrawer({
  merchantId,
  categoryOptions,
  approvedCategories,
  suppliers,
  canCreate,
  onClose,
  onCreated,
}: {
  merchantId: string;
  categoryOptions: CategoryOption[];
  approvedCategories: string[];
  suppliers: SupplierItem[];
  canCreate: boolean;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
}) {
  const selectableCategories = useMemo(() => {
    if (!approvedCategories.length) return categoryOptions;
    const matched = categoryOptions.filter((item) =>
      approvedCategories.includes(item.code),
    );
    return matched.length > 0 ? matched : categoryOptions;
  }, [categoryOptions, approvedCategories]);

  const seedSuffix = useMemo(() => Date.now().toString(36).toUpperCase(), []);
  const [saleMode, setSaleMode] = useState<"PIECE" | "TAKE_ALL">("PIECE");
  const [fulfillmentMode, setFulfillmentMode] =
    useState<FulfillmentMode>("COMPANY_WAREHOUSE");
  const [supplierId, setSupplierId] = useState(
    () => suppliers.find((s) => s.state === "ACTIVE")?.id ?? "",
  );
  const [supplierSkuCode, setSupplierSkuCode] = useState("");
  const [supplierCostYuan, setSupplierCostYuan] = useState("");
  const [category, setCategory] = useState(
    () => selectableCategories[0]?.code ?? "EQUIPMENT",
  );
  const [title, setTitle] = useState("");
  const [priceYuan, setPriceYuan] = useState("180.00");
  const [negotiable, setNegotiable] = useState(true);
  const [pieceUnit, setPieceUnit] = useState("台");
  const [initialStock, setInitialStock] = useState("10");
  const [bundleAssets, setBundleAssets] = useState<
    Array<{ name: string; quantity: string; unit: string }>
  >([
    { name: "", quantity: "4", unit: "台" },
    { name: "", quantity: "6", unit: "组" },
  ]);

  const [condition, setCondition] = useState("NEW_OVERSTOCK");
  const [defects, setDefects] = useState(
    "全新未拆封库存尾货，包装完好功能正常",
  );
  const [sourceLocation, setSourceLocation] = useState("直营仓现场存放");
  const [warrantyTerms, setWarrantyTerms] = useState(
    "按实拍现状交接，提货或签收当场核对数量",
  );
  const [handoverTerms, setHandoverTerms] = useState(
    "支持预约现场看货自提或快递物流直发",
  );
  const [manufactureYear, setManufactureYear] = useState("2024");
  const [ownershipAgreed, setOwnershipAgreed] = useState(true);
  const [showMoreTerms, setShowMoreTerms] = useState(false);
  const [deliveryMethods, setDeliveryMethods] = useState<Set<DeliveryMethod>>(
    () => new Set(["SHIP", "PICKUP"]),
  );
  const [deliveryFeeYuan, setDeliveryFeeYuan] = useState("0");
  const [selectedExpiryDays, setSelectedExpiryDays] = useState<number | null>(
    30,
  );
  const [expiresAt, setExpiresAt] = useState(() =>
    formatDateTimeInput(new Date(Date.now() + 30 * 86400_000)),
  );
  const [images, setImages] = useState<GalleryImageItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (
      selectableCategories.length > 0 &&
      !selectableCategories.some((c) => c.code === category)
    ) {
      setCategory(selectableCategories[0].code);
    }
  }, [selectableCategories, category]);

  const dirty = Boolean(
    title.trim() ||
      images.length > 0 ||
      supplierSkuCode.trim() ||
      supplierCostYuan.trim() ||
      bundleAssets.some((row) => row.name.trim()),
  );

  const applyExpiryPreset = (days: number) => {
    setSelectedExpiryDays(days);
    setExpiresAt(formatDateTimeInput(new Date(Date.now() + days * 86400_000)));
  };

  const addFiles = async (files: File[]) => {
    if (images.length + files.length > 8) {
      setError("最多可上传 8 张清仓实拍图片");
      return;
    }
    setError("");
    setUploading(true);
    try {
      const next: GalleryImageItem[] = [];
      for (const file of files) {
        const id = api.isLive()
          ? await uploadProductImage(file)
          : `mock_lot_img_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        next.push({
          id,
          name: file.name,
          previewUrl: URL.createObjectURL(file),
        });
      }
      setImages((prev) => [...prev, ...next]);
    } catch (cause) {
      setError(formatMerchantError(cause, "实拍图片上传失败"));
    } finally {
      setUploading(false);
    }
  };

  const toggleDelivery = (method: DeliveryMethod) => {
    if (fulfillmentMode === "SUPPLIER_DROPSHIP" && method === "PICKUP") return;
    setDeliveryMethods((prev) => {
      const next = new Set(prev);
      if (next.has(method)) next.delete(method);
      else next.add(method);
      return next;
    });
  };

  const submit = async () => {
    if (!canCreate) {
      setError("当前账号无清仓发布权限或商家尚未激活");
      return;
    }
    if (!ownershipAgreed) {
      setError("请勾选确认对处置物资享有合法完整处分权");
      return;
    }
    if (!category || /[\u4e00-\u9fa5]/.test(category)) {
      setError("请选择有效的清仓分类");
      return;
    }
    if (!title.trim()) {
      setError("请填写清仓批次标题");
      return;
    }
    const priceCents = parseYuanToCents(priceYuan);
    if (priceCents === null || priceCents <= 0) {
      setError("请填写大于 0 的销售价格");
      return;
    }
    const feeCents = parseYuanToCents(deliveryFeeYuan);
    if (feeCents === null || Number(deliveryFeeYuan) < 0) {
      setError("运费不能为负数");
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
      setError("请至少选择一种交付方式（快递发货 / 到店自提）");
      return;
    }
    const expiryDate = new Date(expiresAt);
    if (
      Number.isNaN(expiryDate.getTime()) ||
      expiryDate.getTime() <= Date.now()
    ) {
      setError("批次截止有效期必须晚于当前时间");
      return;
    }
    if (
      !defects.trim() ||
      !sourceLocation.trim() ||
      !warrantyTerms.trim() ||
      !handoverTerms.trim()
    ) {
      setError("请完整填写成色瑕疵、存放地、交接与售后说明");
      return;
    }
    const yearNum = manufactureYear.trim() ? Number(manufactureYear) : null;
    if (
      yearNum !== null &&
      (!Number.isInteger(yearNum) || yearNum < 1900 || yearNum > 2100)
    ) {
      setError("出厂年份需在 1900 - 2100 之间");
      return;
    }
    if (images.length === 0) {
      setError("请至少上传 1 张清仓实物照片");
      return;
    }

    let assetsPayload: ClearanceLotAssetLine[] = [];
    if (saleMode === "PIECE") {
      const stockQty = Number(initialStock);
      if (!Number.isInteger(stockQty) || stockQty < 1) {
        setError("按件销售的可售数量必须为大于等于 1 的整数");
        return;
      }
      assetsPayload = [
        {
          assetRef: `ITEM-1-${seedSuffix}`,
          name: title.trim(),
          quantity: stockQty,
          unit: pieceUnit.trim() || "件",
        },
      ];
    } else {
      if (bundleAssets.length === 0) {
        setError("整批打包请至少填写 1 项物品清单");
        return;
      }
      for (let i = 0; i < bundleAssets.length; i += 1) {
        const row = bundleAssets[i];
        const nm = row.name.trim();
        const qty = Number(row.quantity);
        const u = row.unit.trim() || "件";
        if (!nm) {
          setError(`请填写第 ${i + 1} 行物品的名称`);
          return;
        }
        if (!Number.isInteger(qty) || qty < 1) {
          setError(`第 ${i + 1} 行物品数量必须为正整数`);
          return;
        }
        assetsPayload.push({
          assetRef: `ITEM-${i + 1}-${seedSuffix}`,
          name: nm,
          quantity: qty,
          unit: u,
        });
      }
    }

    setError("");
    setSubmitting(true);
    try {
      if (api.isLive()) {
        await createClearanceLot({
          merchantId,
          title: title.trim(),
          category,
          saleMode,
          assets: assetsPayload,
          priceCents,
          negotiable,
          disclosure: {
            condition,
            defects: defects.trim(),
            manufactureYear: yearNum,
            publicLocation: sourceLocation.trim(),
            images: images.map((img) => img.id),
            handoverTerms: handoverTerms.trim(),
            afterSalesTerms: warrantyTerms.trim(),
            policyVersion: "vNext-D-2026",
            ownershipDeclaration: STANDARD_OWNERSHIP_DECLARATION,
          },
          deliveryMethods: activeMethods,
          deliveryFeeCents: feeCents,
          expiresAt: expiryDate.toISOString(),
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
      await onCreated();
    } catch (cause) {
      setError(formatMerchantError(cause, "发布清仓批次失败"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SupplierDrawer
      title="发布清仓批次"
      dirty={dirty}
      busy={submitting || uploading}
      onClose={onClose}
      className="quote-editor-drawer clearance-drawer"
    >
      <div className="quote-editor-scroll">
        <div className="quote-editor-section">
          <FulfillmentModeFields
            mode={fulfillmentMode}
            supplierId={supplierId}
            supplierSkuCode={supplierSkuCode}
            supplierCostYuan={supplierCostYuan}
            suppliers={suppliers}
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
          <h3>售卖方式</h3>
          <div className="quote-mode-options">
            <label>
              <input
                type="radio"
                checked={saleMode === "PIECE"}
                onChange={() => setSaleMode("PIECE")}
              />
              <i />
              <span>按件销售（同款逐件购买）</span>
            </label>
            <label>
              <input
                type="radio"
                checked={saleMode === "TAKE_ALL"}
                onChange={() => setSaleMode("TAKE_ALL")}
              />
              <i />
              <span>整批打包（一单打包买断）</span>
            </label>
          </div>

          <div className="quote-field-grid">
            <label className="supplier-form-field supplier-field-span-2">
              <span>
                清仓标题 <em>*</em>
              </span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  saleMode === "TAKE_ALL"
                    ? "例如：门店升级撤场商用冷柜与不锈钢货架整批转让"
                    : "例如：全新尾货铝合金折叠梯 5 步加厚款清仓"
                }
                aria-label="清仓批次标题"
              />
            </label>
            <label className="supplier-form-field">
              <span>
                所属分类 <em>*</em>
              </span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label="清仓批次分类"
              >
                {selectableCategories.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name || formatCategory(c.code)}
                  </option>
                ))}
              </select>
            </label>
            <label className="supplier-form-field">
              <span>
                {saleMode === "TAKE_ALL"
                  ? "整批打包总价（元）"
                  : "单件清仓价（元）"}{" "}
                <em>*</em>
              </span>
              <div className="supplier-prefix-input">
                <i>¥</i>
                <input
                  value={priceYuan}
                  inputMode="decimal"
                  onChange={(e) => setPriceYuan(e.target.value)}
                  aria-label="清仓价格"
                />
              </div>
            </label>
            {saleMode === "PIECE" && (
              <>
                <label className="supplier-form-field">
                  <span>
                    可售数量 <em>*</em>
                  </span>
                  <div className="supplier-suffix-input">
                    <input
                      value={initialStock}
                      inputMode="numeric"
                      aria-label="清仓初始库存"
                      onChange={(e) => setInitialStock(e.target.value)}
                    />
                    <i>{pieceUnit || "件"}</i>
                  </div>
                </label>
                <div className="supplier-form-field">
                  <span>
                    计价单位 <em>*</em>
                  </span>
                  <input
                    value={pieceUnit}
                    onChange={(e) => setPieceUnit(e.target.value)}
                    placeholder="台 / 件 / 组"
                    aria-label="按件资产单位"
                  />
                  <div className="quick-pill-bar">
                    {CLEARANCE_UNIT_PILLS.map((pill) => (
                      <button
                        type="button"
                        key={pill}
                        className={`quick-pill ${
                          pieceUnit === pill ? "is-active" : ""
                        }`}
                        onClick={() => setPieceUnit(pill)}
                      >
                        {pill}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
          <label className="merchant-check-chip merchant-inline-toggle">
            <input
              type="checkbox"
              checked={negotiable}
              onChange={(e) => setNegotiable(e.target.checked)}
            />
            <span>支持买家在线议价</span>
          </label>
        </div>

        {saleMode === "TAKE_ALL" && (
          <div className="quote-editor-section">
            <div className="quote-tier-heading">
              <b>整批包含物品明细</b>
              <small>只需填写物品名称、数量与单位</small>
            </div>
            <div className="merchant-asset-list">
              {bundleAssets.map((row, index) => (
                <div className="merchant-asset-row is-simple" key={index}>
                  <input
                    value={row.name}
                    onChange={(e) =>
                      setBundleAssets((prev) =>
                        prev.map((item, i) =>
                          i === index ? { ...item, name: e.target.value } : item,
                        ),
                      )
                    }
                    placeholder="物品名称（如：立式双门冷柜 500L）"
                    aria-label={`资产行${index + 1}名称`}
                  />
                  <input
                    value={row.quantity}
                    inputMode="numeric"
                    onChange={(e) =>
                      setBundleAssets((prev) =>
                        prev.map((item, i) =>
                          i === index
                            ? { ...item, quantity: e.target.value }
                            : item,
                        ),
                      )
                    }
                    placeholder="数量"
                    aria-label={`资产行${index + 1}数量`}
                  />
                  <input
                    value={row.unit}
                    onChange={(e) =>
                      setBundleAssets((prev) =>
                        prev.map((item, i) =>
                          i === index ? { ...item, unit: e.target.value } : item,
                        ),
                      )
                    }
                    placeholder="单位"
                    aria-label={`资产行${index + 1}单位`}
                  />
                  <button
                    type="button"
                    className="quote-tier-delete"
                    disabled={bundleAssets.length <= 1}
                    onClick={() =>
                      setBundleAssets((prev) =>
                        prev.filter((_, i) => i !== index),
                      )
                    }
                    aria-label={`删除资产行${index + 1}`}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="quote-add-tier"
              onClick={() =>
                setBundleAssets((prev) => [
                  ...prev,
                  { name: "", quantity: "1", unit: "台" },
                ])
              }
            >
              <Icon name="plus" size={15} />
              添加一项物品
            </button>
          </div>
        )}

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
                  condition === opt.code ? "is-active" : ""
                }`}
                onClick={() => {
                  setCondition(opt.code);
                  setDefects(opt.defaultDefects);
                }}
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
              value={defects}
              onChange={(e) => setDefects(e.target.value)}
              aria-label="瑕疵说明"
            />
          </label>

          <div className="merchant-check-group mt-10">
            <label className="merchant-check-chip">
              <input
                type="checkbox"
                checked={deliveryMethods.has("SHIP")}
                onChange={() => toggleDelivery("SHIP")}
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
                disabled={fulfillmentMode === "SUPPLIER_DROPSHIP"}
                checked={
                  fulfillmentMode !== "SUPPLIER_DROPSHIP" &&
                  deliveryMethods.has("PICKUP")
                }
                onChange={() => toggleDelivery("PICKUP")}
              />
              <span>到店自提</span>
            </label>
            <label className="supplier-form-field merchant-inline-fee">
              <span>运费（元）</span>
              <input
                value={deliveryFeeYuan}
                inputMode="decimal"
                onChange={(e) => setDeliveryFeeYuan(e.target.value)}
                aria-label="清仓运费"
              />
            </label>
          </div>

          <ProductGalleryUploader
            images={images}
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
              setImages((prev) => prev.filter((item) => item.id !== id))
            }
          />

          <div className="supplier-form-field mt-10">
            <span>清仓截止有效期</span>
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
                  {days} 天有效
                </button>
              ))}
            </div>
            <input
              type="datetime-local"
              value={expiresAt}
              onChange={(e) => {
                setSelectedExpiryDays(null);
                setExpiresAt(e.target.value);
              }}
              aria-label="批次有效期"
            />
          </div>

          <button
            type="button"
            className="optional-toggle-btn mt-10"
            onClick={() => setShowMoreTerms((prev) => !prev)}
          >
            <span>存放地点与交接售后说明（已填默认条款）</span>
            <Icon name="chevron" size={14} />
          </button>
          {showMoreTerms && (
            <div className="quote-field-grid mt-10">
              <label className="supplier-form-field">
                <span>货源存放地点</span>
                <input
                  value={sourceLocation}
                  onChange={(e) => setSourceLocation(e.target.value)}
                  aria-label="货源与存放地"
                />
              </label>
              <label className="supplier-form-field">
                <span>出厂年份（选填）</span>
                <input
                  value={manufactureYear}
                  inputMode="numeric"
                  onChange={(e) => setManufactureYear(e.target.value)}
                  placeholder="如：2024"
                  aria-label="出厂年份"
                />
              </label>
              <label className="supplier-form-field supplier-field-span-2">
                <span>交接说明</span>
                <input
                  value={handoverTerms}
                  onChange={(e) => setHandoverTerms(e.target.value)}
                  aria-label="交接条款"
                />
              </label>
              <label className="supplier-form-field supplier-field-span-2">
                <span>售后说明</span>
                <input
                  value={warrantyTerms}
                  onChange={(e) => setWarrantyTerms(e.target.value)}
                  aria-label="质保与售后条款"
                />
              </label>
            </div>
          )}

          <label className="merchant-agreement-line">
            <input
              type="checkbox"
              checked={ownershipAgreed}
              onChange={(e) => setOwnershipAgreed(e.target.checked)}
            />
            <span>
              我确认本店对所发布清仓物资享有合法完整处分权，无任何权属争议
            </span>
          </label>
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
          disabled={submitting || uploading}
          onClick={onClose}
        >
          取消
        </button>
        <button
          type="button"
          className="supplier-primary-button"
          disabled={!canCreate || uploading || submitting}
          onClick={() => void submit()}
        >
          {submitting ? "提交中…" : "确认发布清仓批次"}
        </button>
      </div>
    </SupplierDrawer>
  );
}
