import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { CategoryOption } from "../../types";
import type { CatalogDetail, CatalogItem } from "./storefrontTypes";
import {
  availabilityLabelOf,
  buildSpecGroups,
  catalogImageIds,
  categoryNameOf,
  conditionLabelOf,
  formatMixedPolicyBanner,
  formatSpecSummary,
  formatTierColumns,
  formatYuan,
  itemUnitLabel,
  matchWholesaleTier,
  saleModeLabelOf,
  snapQuantity,
  sortPickupPoints,
  stepQuantityByDelta,
  supportsPickup,
  supportsShipping,
  validateQuantity,
} from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import {
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
} from "./StorefrontIcons";

function defaultVisitDate(): string {
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
  const y = tomorrow.getFullYear();
  const m = String(tomorrow.getMonth() + 1).padStart(2, "0");
  const d = String(tomorrow.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function ProductDetailModal({
  initialItem,
  categories,
  isLoggedIn,
  onClose,
  onOpenShop,
  onBuyNow,
  onAddToCart,
  onRequireLogin,
  onOpenMyQuotes,
  onNotify,
}: {
  initialItem: CatalogItem;
  categories: CategoryOption[];
  isLoggedIn: boolean;
  onClose: () => void;
  onOpenShop: (merchantId: string) => void;
  onBuyNow: (selection: { listingId: string; quantity: number }) => void;
  onAddToCart: (listingId: string, quantity: number) => Promise<void>;
  onRequireLogin: (afterLogin: () => void) => void;
  onOpenMyQuotes: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [activeId, setActiveId] = useState(initialItem.id);
  const [detail, setDetail] = useState<CatalogDetail>(initialItem);
  const [loading, setLoading] = useState(true);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [qtyText, setQtyText] = useState(() =>
    String(
      initialItem.scene === "CLEARANCE" && initialItem.saleMode === "TAKE_ALL"
        ? 1
        : Math.max(1, initialItem.minOrderQty || 1),
    ),
  );
  const [cartBusy, setCartBusy] = useState(false);

  const [panelMode, setPanelMode] = useState<"none" | "bid" | "visit">("none");
  const [bidPriceYuan, setBidPriceYuan] = useState("");
  const [bidNote, setBidNote] = useState("");
  const [visitDate, setVisitDate] = useState(defaultVisitDate);
  const [visitTime, setVisitTime] = useState("10:00");
  const [visitNote, setVisitNote] = useState("");
  const [submittingAction, setSubmittingAction] = useState(false);
  const [inlineError, setInlineError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setInlineError("");
    storefrontApi
      .loadCatalogDetail(activeId)
      .then((loaded) => {
        if (cancelled) return;
        setDetail(loaded);
        setActiveImageIdx(0);
        const defaultQty =
          loaded.scene === "CLEARANCE" && loaded.saleMode === "TAKE_ALL"
            ? 1
            : Math.max(1, loaded.minOrderQty || 1);
        setQtyText(String(defaultQty));
      })
      .catch((err) => {
        if (!cancelled) {
          setInlineError(translateStorefrontError(err, "商品详情加载失败"));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  const images = useMemo(() => catalogImageIds(detail), [detail]);
  const isClearance = detail.scene === "CLEARANCE";
  const isTakeAll = isClearance && detail.saleMode === "TAKE_ALL";
  const unit = itemUnitLabel(detail);
  const minQty = isTakeAll ? 1 : Math.max(1, detail.minOrderQty || 1);
  const stepQty = isTakeAll ? 1 : Math.max(1, detail.purchaseStep || 1);
  const parsedQty = Number(qtyText);
  const safeQty = Number.isInteger(parsedQty) && parsedQty > 0 ? parsedQty : minQty;

  const qtyValidationMsg = isTakeAll
    ? detail.available > 0
      ? ""
      : "该整批货源已售出"
    : validateQuantity(parsedQty, minQty, stepQty, detail.available, unit);

  const tierCols = useMemo(
    () =>
      !isClearance
        ? formatTierColumns(detail.tiers, detail.minOrderQty, unit)
        : [],
    [detail.tiers, detail.minOrderQty, isClearance, unit],
  );

  const matchedTier = useMemo(
    () => (!isClearance ? matchWholesaleTier(detail.tiers, safeQty) : null),
    [detail.tiers, isClearance, safeQty],
  );

  const activeUnitCents = matchedTier ? matchedTier.unitPriceCents : detail.priceCents;
  const estTotalCents = activeUnitCents * (isTakeAll ? 1 : safeQty);

  const specGroups = useMemo(
    () => (!isClearance ? buildSpecGroups(detail.siblingSkus, detail) : []),
    [detail, isClearance],
  );

  const pickupStores = useMemo(() => {
    if (!supportsPickup(detail)) return [];
    return sortPickupPoints(detail.pickupPoints);
  }, [detail]);

  const mixedBanner = useMemo(
    () => (!isClearance ? formatMixedPolicyBanner(detail.mixedPolicy, unit) : ""),
    [detail.mixedPolicy, isClearance, unit],
  );

  const handleStep = (delta: number) => {
    if (isTakeAll) return;
    const next = stepQuantityByDelta(
      parsedQty || minQty,
      delta,
      minQty,
      stepQty,
      detail.available,
    );
    setQtyText(String(next));
    setInlineError("");
  };

  const handleSnapBlur = () => {
    if (isTakeAll) {
      setQtyText("1");
      return;
    }
    const snapped = snapQuantity(parsedQty || minQty, minQty, stepQty, detail.available);
    setQtyText(String(snapped));
  };

  const triggerBuyNow = () => {
    const finalQty = isTakeAll
      ? 1
      : snapQuantity(parsedQty || minQty, minQty, stepQty, detail.available);
    const err = isTakeAll
      ? detail.available > 0
        ? ""
        : "该批次已售罄"
      : validateQuantity(finalQty, minQty, stepQty, detail.available, unit);
    if (err) {
      setInlineError(err);
      return;
    }
    onBuyNow({ listingId: detail.id, quantity: finalQty });
  };

  const triggerAddCart = async () => {
    const finalQty = snapQuantity(parsedQty || minQty, minQty, stepQty, detail.available);
    const err = validateQuantity(finalQty, minQty, stepQty, detail.available, unit);
    if (err) {
      setInlineError(err);
      return;
    }
    const execute = async () => {
      setCartBusy(true);
      setInlineError("");
      try {
        await onAddToCart(detail.id, finalQty);
      } catch (cause) {
        setInlineError(translateStorefrontError(cause, "加入进货单失败"));
      } finally {
        setCartBusy(false);
      }
    };
    if (!isLoggedIn) {
      onRequireLogin(() => {
        void execute();
      });
      return;
    }
    await execute();
  };

  const submitBid = async (event: FormEvent) => {
    event.preventDefault();
    const qty = isTakeAll
      ? 1
      : snapQuantity(parsedQty || minQty, minQty, stepQty, detail.available);
    const priceHint = bidPriceYuan.trim()
      ? `意向心理价 ¥${bidPriceYuan.trim()}；`
      : "";
    const message = `${priceHint}${bidNote.trim() || "诚意采购，申请优惠批价"}`;

    const runBid = async () => {
      setSubmittingAction(true);
      setInlineError("");
      try {
        await storefrontApi.requestQuotation(detail.id, qty, message);
        onNotify("议价单已提交，商家报价后可在“我的议价”一键下单", "success");
        setPanelMode("none");
        setBidPriceYuan("");
        setBidNote("");
      } catch (cause) {
        setInlineError(translateStorefrontError(cause, "提交议价失败"));
      } finally {
        setSubmittingAction(false);
      }
    };

    if (!isLoggedIn) {
      onRequireLogin(() => {
        void runBid();
      });
      return;
    }
    await runBid();
  };

  const submitVisit = async (event: FormEvent) => {
    event.preventDefault();
    const dt = new Date(`${visitDate}T${visitTime || "10:00"}:00+08:00`);
    if (!Number.isFinite(dt.getTime())) {
      setInlineError("请选择有效的预约看货日期与时间");
      return;
    }
    const runVisit = async () => {
      setSubmittingAction(true);
      setInlineError("");
      try {
        await storefrontApi.requestAppointment(
          detail.id,
          dt.toISOString(),
          visitNote.trim() || "申请到仓现场看货验货",
        );
        onNotify("现场看货预约已提交，商家确认后将联系您", "success");
        setPanelMode("none");
        setVisitNote("");
      } catch (cause) {
        setInlineError(translateStorefrontError(cause, "预约看货提交失败"));
      } finally {
        setSubmittingAction(false);
      }
    };

    if (!isLoggedIn) {
      onRequireLogin(() => {
        void runVisit();
      });
      return;
    }
    await runVisit();
  };

  return (
    <div className="sf-modal-backdrop" onClick={onClose}>
      <div
        className="sf-detail-modal"
        role="dialog"
        aria-modal="true"
        aria-label={detail.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-detail-topbar">
          <div className="sf-detail-crumb">
            <button type="button" onClick={onClose}>
              易富路大市场
            </button>
            <span>/</span>
            <span>{categoryNameOf(detail.category, categories)}</span>
            <span>/</span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenShop(detail.merchantId);
              }}
            >
              {detail.merchantName}
            </button>
          </div>
          <button
            type="button"
            className="sf-modal-close"
            onClick={onClose}
            aria-label="关闭商品详情"
          >
            <SfIcon name="close" size={20} />
          </button>
        </div>

        <div className="sf-detail-scroll">
          <div className="sf-detail-main-grid">
            <div className="sf-detail-gallery">
              <ProductPhoto
                listingId={detail.id}
                imageId={images[activeImageIdx] ?? images[0]}
                category={detail.category}
                title={detail.title}
                className="sf-detail-main-photo"
                eager
              />
              {images.length > 1 && (
                <div className="sf-detail-thumbs">
                  {images.map((imgId, idx) => (
                    <button
                      key={imgId}
                      type="button"
                      className={`sf-detail-thumb-btn ${idx === activeImageIdx ? "is-active" : ""}`}
                      onClick={() => setActiveImageIdx(idx)}
                      aria-label={`查看第 ${idx + 1} 张实物图`}
                    >
                      <ProductPhoto
                        listingId={detail.id}
                        imageId={imgId}
                        category={detail.category}
                        title={detail.title}
                        className="sf-detail-thumb-photo"
                        eager
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="sf-detail-trade">
              <div className="sf-detail-badges">
                <SellerBadge sellerType={detail.sellerType} />
                <span
                  className={`sf-scene-pill ${isClearance ? "is-clearance" : "is-wholesale"}`}
                >
                  {isClearance ? saleModeLabelOf(detail.saleMode) : "源头阶梯批发"}
                </span>
                <span className="sf-stock-pill">
                  {availabilityLabelOf(detail.availability)}
                </span>
              </div>

              <h1 className="sf-detail-title">{detail.title}</h1>

              {isClearance ? (
                <div className="sf-tier-banner sf-tier-banner-clearance">
                  <div className="sf-clearance-price-row">
                    <div>
                      <span className="sf-tier-label">
                        {isTakeAll ? "整批打包一口价" : "尾货清仓单价"}
                      </span>
                      <PriceDisplay
                        cents={detail.priceCents}
                        suffix={isTakeAll ? "（含清单全部资产）" : ` / ${unit}`}
                        size="xl"
                      />
                    </div>
                    {detail.negotiable && (
                      <span className="sf-clearance-neg-badge">支持在线议价</span>
                    )}
                  </div>
                  <div className="sf-clearance-meta-strip">
                    <span>成色：{conditionLabelOf(detail.disclosure?.condition)}</span>
                    {detail.disclosure?.manufactureYear ? (
                      <span>年份：{detail.disclosure.manufactureYear}年</span>
                    ) : null}
                    {detail.disclosure?.publicLocation ? (
                      <span>所在仓：{detail.disclosure.publicLocation}</span>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="sf-tier-banner">
                  <div className="sf-tier-columns">
                    {tierCols.map((col) => {
                      const active = matchedTier?.threshold === col.threshold;
                      return (
                        <div
                          key={col.threshold}
                          className={`sf-tier-col ${active ? "is-active" : ""}`}
                        >
                          <PriceDisplay cents={col.priceCents} size="lg" />
                          <span>{col.rangeLabel}</span>
                        </div>
                      );
                    })}
                  </div>
                  {mixedBanner && (
                    <div className="sf-mixed-banner">
                      <SfIcon name="spark" size={14} />
                      <span>{mixedBanner}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="sf-detail-meta-rows">
                <div className="sf-meta-row">
                  <span className="sf-meta-label">物流与自提</span>
                  <div className="sf-meta-val">
                    {supportsShipping(detail) && (
                      <span>
                        快递寄送（
                        {(detail.deliveryFeeCents ?? 0) > 0
                          ? `基础运费 ¥${formatYuan(detail.deliveryFeeCents)}`
                          : "免基础运费"}
                        ）
                      </span>
                    )}
                    {supportsPickup(detail) && (
                      <span className="sf-pickup-highlight">
                        {pickupStores.length > 0
                          ? `支持 ${pickupStores.length} 家直营门店免费自提`
                          : "支持到店免费自提"}
                      </span>
                    )}
                  </div>
                </div>

                {!isClearance && specGroups.length > 0 && (
                  <div className="sf-spec-matrix">
                    {specGroups.map((group) => (
                      <div className="sf-meta-row" key={group.name}>
                        <span className="sf-meta-label">{group.name}</span>
                        <div className="sf-spec-pills">
                          {group.options.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={loading}
                              className={`sf-spec-pill ${opt.selected ? "is-selected" : ""} ${opt.soldOut ? "is-soldout" : ""}`}
                              onClick={() => {
                                if (opt.listingId !== activeId) {
                                  setActiveId(opt.listingId);
                                }
                              }}
                            >
                              <span>{opt.value}</span>
                              {opt.soldOut && <em>缺货</em>}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {!isClearance && specGroups.length === 0 && formatSpecSummary(detail.specs) && (
                  <div className="sf-meta-row">
                    <span className="sf-meta-label">产品规格</span>
                    <div className="sf-meta-val">{formatSpecSummary(detail.specs)}</div>
                  </div>
                )}

                <div className="sf-meta-row sf-qty-row">
                  <span className="sf-meta-label">采购数量</span>
                  <div className="sf-qty-control-wrap">
                    {isTakeAll ? (
                      <div className="sf-takeall-fixed">
                        <b>1 整批</b>
                        <span>
                          （整批打包出售，含下方清单共 {detail.assets?.length ?? 1} 项资产）
                        </span>
                      </div>
                    ) : (
                      <>
                        <div className="sf-stepper">
                          <button
                            type="button"
                            disabled={safeQty <= minQty}
                            onClick={() => handleStep(-1)}
                            aria-label="减少数量"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            value={qtyText}
                            min={minQty}
                            step={stepQty}
                            onChange={(e) => {
                              setQtyText(e.target.value);
                              setInlineError("");
                            }}
                            onBlur={handleSnapBlur}
                            aria-label="采购数量"
                          />
                          <button
                            type="button"
                            disabled={safeQty + stepQty > detail.available}
                            onClick={() => handleStep(1)}
                            aria-label="增加数量"
                          >
                            +
                          </button>
                        </div>
                        <span className="sf-qty-rule">
                          {minQty}
                          {unit}起批
                          {stepQty > 1 ? ` · 每次加减 ${stepQty}${unit}` : ""} · 可售{" "}
                          {detail.available}
                          {unit}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="sf-live-calc-bar">
                <div>
                  <span>当前单价：</span>
                  <b>¥{formatYuan(activeUnitCents)}</b>
                  <small>/{unit}</small>
                </div>
                <div>
                  <span>预计货款：</span>
                  <PriceDisplay cents={estTotalCents} size="lg" />
                </div>
              </div>

              {(inlineError || qtyValidationMsg) && (
                <div className="sf-inline-alert">{inlineError || qtyValidationMsg}</div>
              )}

              <div className="sf-detail-cta-row">
                <button
                  type="button"
                  className="sf-btn sf-btn-buy-now"
                  disabled={detail.available <= 0 || Boolean(qtyValidationMsg)}
                  onClick={triggerBuyNow}
                >
                  立即订购
                </button>

                {!isClearance && (
                  <button
                    type="button"
                    className="sf-btn sf-btn-add-cart"
                    disabled={
                      cartBusy || detail.available <= 0 || Boolean(qtyValidationMsg)
                    }
                    onClick={() => void triggerAddCart()}
                  >
                    <SfIcon name="cart" size={18} />
                    {cartBusy ? "正在加入…" : "加入进货单"}
                  </button>
                )}

                {isClearance && detail.negotiable && (
                  <button
                    type="button"
                    className={`sf-btn sf-btn-add-cart ${panelMode === "bid" ? "is-open" : ""}`}
                    onClick={() =>
                      setPanelMode((prev) => (prev === "bid" ? "none" : "bid"))
                    }
                  >
                    <SfIcon name="gavel" size={17} />
                    在线出价议价
                  </button>
                )}

                {isClearance && (
                  <button
                    type="button"
                    className={`sf-btn sf-btn-outline ${panelMode === "visit" ? "is-open" : ""}`}
                    onClick={() =>
                      setPanelMode((prev) => (prev === "visit" ? "none" : "visit"))
                    }
                  >
                    <SfIcon name="calendar" size={17} />
                    预约看货
                  </button>
                )}
              </div>

              {panelMode === "bid" && (
                <form className="sf-action-drawer" onSubmit={submitBid}>
                  <div className="sf-action-drawer-head">
                    <b>在线出价议价</b>
                    <button
                      type="button"
                      className="sf-link-btn"
                      onClick={() => {
                        onClose();
                        onOpenMyQuotes();
                      }}
                    >
                      查看我的议价单 &gt;
                    </button>
                  </div>
                  <div className="sf-form-row-2">
                    <label>
                      <span>意向目标总价（元，选填）</span>
                      <input
                        type="number"
                        min="1"
                        step="0.01"
                        value={bidPriceYuan}
                        onChange={(e) => setBidPriceYuan(e.target.value)}
                        placeholder={`挂牌价 ¥${formatYuan(estTotalCents)}`}
                      />
                    </label>
                    <label>
                      <span>采购与提货说明</span>
                      <input
                        type="text"
                        value={bidNote}
                        onChange={(e) => setBidNote(e.target.value)}
                        placeholder="如：本周可自提拉走，诚心求包批底价"
                      />
                    </label>
                  </div>
                  <div className="sf-action-drawer-foot">
                    <button
                      type="button"
                      className="sf-btn sf-btn-ghost sf-btn-sm"
                      onClick={() => setPanelMode("none")}
                    >
                      收起
                    </button>
                    <button
                      type="submit"
                      className="sf-btn sf-btn-primary sf-btn-sm"
                      disabled={submittingAction}
                    >
                      {submittingAction ? "正在提交…" : "提交议价申请"}
                    </button>
                  </div>
                </form>
              )}

              {panelMode === "visit" && (
                <form className="sf-action-drawer" onSubmit={submitVisit}>
                  <div className="sf-action-drawer-head">
                    <b>预约到仓现场看货</b>
                    <small>现场验货满意后再下单，预约不冻结库存</small>
                  </div>
                  <div className="sf-form-row-3">
                    <label>
                      <span>看货日期</span>
                      <input
                        type="date"
                        value={visitDate}
                        onChange={(e) => setVisitDate(e.target.value)}
                        required
                      />
                    </label>
                    <label>
                      <span>预计到场时间</span>
                      <input
                        type="time"
                        value={visitTime}
                        onChange={(e) => setVisitTime(e.target.value)}
                        required
                      />
                    </label>
                    <label>
                      <span>联系人备注</span>
                      <input
                        type="text"
                        value={visitNote}
                        onChange={(e) => setVisitNote(e.target.value)}
                        placeholder="如：2人到场核验设备通电情况"
                      />
                    </label>
                  </div>
                  <div className="sf-action-drawer-foot">
                    <button
                      type="button"
                      className="sf-btn sf-btn-ghost sf-btn-sm"
                      onClick={() => setPanelMode("none")}
                    >
                      收起
                    </button>
                    <button
                      type="submit"
                      className="sf-btn sf-btn-primary sf-btn-sm"
                      disabled={submittingAction}
                    >
                      {submittingAction ? "正在预约…" : "确认预约看货"}
                    </button>
                  </div>
                </form>
              )}
            </div>

            <aside className="sf-detail-shop-panel">
              <div className="sf-shop-card-head">
                <div className="sf-shop-avatar">
                  {detail.merchantName.slice(0, 1)}
                </div>
                <div>
                  <SellerBadge sellerType={detail.sellerType} />
                  <h3>{detail.merchantName}</h3>
                </div>
              </div>

              <button
                type="button"
                className="sf-btn sf-btn-outline sf-btn-block"
                onClick={() => {
                  onClose();
                  onOpenShop(detail.merchantId);
                }}
              >
                <SfIcon name="shop" size={16} />
                进店逛逛
              </button>

              {pickupStores.length > 0 && (
                <div className="sf-shop-stores-box">
                  <div className="sf-shop-stores-title">
                    <SfIcon name="location" size={15} />
                    <b>可自提门店（{pickupStores.length}家）</b>
                  </div>
                  <ul className="sf-shop-stores-list">
                    {pickupStores.map((pt) => (
                      <li key={pt.id}>
                        <strong>{pt.name}</strong>
                        <p>{pt.address}</p>
                        <small>
                          {pt.businessHours ? `营业 ${pt.businessHours}` : "支持预约自提"}
                          {pt.contactPhone ? ` · ${pt.contactPhone}` : ""}
                        </small>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="sf-shop-guarantees">
                <div>
                  <SfIcon name="shield" size={14} />
                  <span>平台实名认证经营主体</span>
                </div>
                <div>
                  <SfIcon name="check" size={14} />
                  <span>阶梯明码实价 · 系统自动算价</span>
                </div>
              </div>
            </aside>
          </div>

          <div className="sf-detail-bottom">
            {isClearance ? (
              <div className="sf-manifest-grid">
                <div className="sf-detail-panel">
                  <h2>
                    实物交接清单
                    {Array.isArray(detail.assets) && (
                      <small>（共 {detail.assets.length} 项实物明细）</small>
                    )}
                  </h2>
                  <table className="sf-manifest-table">
                    <thead>
                      <tr>
                        <th>序号</th>
                        <th>物品名称与规格</th>
                        <th>数量</th>
                        <th>单位</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(detail.assets ?? []).map((asset, index) => (
                        <tr key={`${asset.name}-${index}`}>
                          <td>{index + 1}</td>
                          <td>{asset.name}</td>
                          <td>{asset.quantity}</td>
                          <td>{asset.unit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="sf-detail-panel">
                  <h2>实物成色与交接说明</h2>
                  <dl className="sf-disclosure-dl">
                    <div>
                      <dt>实物成色</dt>
                      <dd>{conditionLabelOf(detail.disclosure?.condition)}</dd>
                    </div>
                    {detail.disclosure?.defects && (
                      <div>
                        <dt>外观与实况</dt>
                        <dd>{detail.disclosure.defects}</dd>
                      </div>
                    )}
                    {detail.disclosure?.handoverTerms && (
                      <div>
                        <dt>提货与配送</dt>
                        <dd>{detail.disclosure.handoverTerms}</dd>
                      </div>
                    )}
                    {detail.disclosure?.afterSalesTerms && (
                      <div>
                        <dt>售后约定</dt>
                        <dd>{detail.disclosure.afterSalesTerms}</dd>
                      </div>
                    )}
                  </dl>
                </div>
              </div>
            ) : (
              <div className="sf-detail-panel">
                <h2>商品说明与采购须知</h2>
                <p className="sf-wholesale-desc">
                  {detail.description || "源头现货供应，按阶梯数量自动匹配批发出厂价。"}
                </p>
                <div className="sf-spec-kv-grid">
                  <div>
                    <span>计价单位</span>
                    <b>{unit}</b>
                  </div>
                  <div>
                    <span>最低起批量</span>
                    <b>
                      {minQty} {unit}
                    </b>
                  </div>
                  <div>
                    <span>加购步长</span>
                    <b>
                      {stepQty} {unit}
                    </b>
                  </div>
                  <div>
                    <span>当前可售库存</span>
                    <b>
                      {detail.available} {unit}
                    </b>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
