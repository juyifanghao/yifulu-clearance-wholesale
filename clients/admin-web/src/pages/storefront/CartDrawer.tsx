import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CartLineView,
  CartMerchantGroup,
  CartMixedProgress,
  CartView,
  CheckoutSelection,
} from "./storefrontTypes";
import {
  cartStatusLabelOf,
  formatSpecSummary,
  formatYuan,
  snapQuantity,
} from "./storefrontFormat";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import {
  PriceDisplay,
  ProductPhoto,
  SellerBadge,
  SfIcon,
} from "./StorefrontIcons";

import { InlinePopconfirm } from "./StorefrontWidgets";

function isVersionConflictError(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const candidate = cause as { code?: unknown; message?: unknown };
  if (candidate.code === "VERSION_CONFLICT") return true;
  if (typeof candidate.message === "string") {
    return (
      candidate.message.includes("VERSION_CONFLICT") ||
      candidate.message.includes("数据刚刚更新")
    );
  }
  return false;
}

function formatMixProgressText(progress: CartMixedProgress): string {
  const waived =
    progress.skuMinimumWaived ?? (progress.satisfied && progress.waiveSkuMinimum);
  if (progress.thresholdType === "QUANTITY") {
    const u = progress.quantityUnit || "件";
    if (progress.satisfied) {
      const suffix = waived
        ? "，已免单款起批量"
        : progress.waiveSkuMinimum
          ? "，满 2 款免单款起批量"
          : "";
      return `同店混批已达标（已选 ${progress.current}/${progress.minimum}${u}${suffix}）`;
    }
    return `同店混批凑单中：已选 ${progress.current}/${progress.minimum}${u}，还差 ${progress.shortfall}${u}`;
  }
  if (progress.satisfied) {
    const suffix = waived
      ? "，已免单款起批量"
      : progress.waiveSkuMinimum
        ? "，满 2 款免单款起批量"
        : "";
    return `同店混批金额已达标（满 ¥${formatYuan(progress.minimum)}${suffix}）`;
  }
  return `同店混批凑单：还差 ¥${formatYuan(progress.shortfall)}`;
}

function isLineUnavailable(line: CartLineView): boolean {
  return (
    line.purchasable === false ||
    line.statusCode === "UNPUBLISHED" ||
    line.statusCode === "MERCHANT_INACTIVE" ||
    line.statusCode === "SCENE_NOT_ENABLED" ||
    line.statusCode === "SELLER_TYPE_NOT_ENABLED" ||
    line.statusCode === "CATEGORY_NOT_ALLOWED" ||
    line.statusCode === "SUPPLIER_DISABLED" ||
    (line.statusCode === "OUT_OF_STOCK" && (line.available ?? 0) <= 0)
  );
}

function minAllowedForLine(
  group: CartMerchantGroup,
  line: CartLineView,
): number {
  const step = Math.max(1, line.purchaseStep || 1);
  const mixedSatisfied = Boolean(
    line.selected &&
      line.mixedGroupId &&
      group.mixedProgress.some(
        (p) =>
          p.mixedGroupId === line.mixedGroupId &&
          (p.skuMinimumWaived ?? (p.satisfied && p.waiveSkuMinimum)),
      ),
  );
  return mixedSatisfied ? step : Math.max(1, line.minOrderQty || 1);
}

export function CartDrawer({
  open,
  isLoggedIn,
  cart,
  loading,
  onClose,
  onCartUpdated,
  onReloadCart,
  onOpenShop,
  onOpenProductById,
  onCheckoutGroup,
  onOpenAuth,
  onNotify,
}: {
  open: boolean;
  isLoggedIn: boolean;
  cart: CartView | null;
  loading: boolean;
  onClose: () => void;
  onCartUpdated: (next: CartView) => void;
  onReloadCart: () => Promise<void>;
  onOpenShop: (merchantId: string) => void;
  onOpenProductById: (listingId: string) => void;
  onCheckoutGroup: (merchantId: string, selections: CheckoutSelection[]) => void;
  onOpenAuth: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [busyListingId, setBusyListingId] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);
  const [imageMap, setImageMap] = useState<Record<string, string>>({});
  const [drawerError, setDrawerError] = useState("");
  const [draftQtys, setDraftQtys] = useState<Record<string, string>>({});
  const stepTimersRef = useRef<Record<string, number>>({});
  const latestCartRef = useRef<CartView | null>(cart);

  useEffect(() => {
    latestCartRef.current = cart;
    if (!cart) {
      setDraftQtys({});
      return;
    }
    const nextDrafts: Record<string, string> = {};
    for (const g of cart.merchantGroups) {
      for (const l of g.lines) {
        nextDrafts[l.listingId] = String(l.quantity);
      }
    }
    setDraftQtys(nextDrafts);
  }, [cart]);

  useEffect(() => {
    const timers = stepTimersRef.current;
    return () => {
      for (const timerId of Object.values(timers)) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  useEffect(() => {
    if (!open || !cart) return;
    const ids = cart.merchantGroups.flatMap((g) =>
      g.lines.map((l) => l.listingId),
    );
    if (ids.length === 0) return;
    let cancelled = false;
    storefrontApi
      .ensureListingImages(ids)
      .then((map) => {
        if (!cancelled) setImageMap(map);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, cart]);

  const invalidLines = useMemo(() => {
    if (!cart) return [];
    return cart.merchantGroups.flatMap((g) =>
      g.lines.filter((l) => isLineUnavailable(l)),
    );
  }, [cart]);

  if (!open) return null;

  const updateLine = async (
    listingId: string,
    quantity: number,
    selected?: boolean,
  ) => {
    const activeCart = latestCartRef.current;
    if (!activeCart) return;
    setBusyListingId(listingId);
    setDrawerError("");
    try {
      const updated = await storefrontApi.changeCart({
        listingId,
        quantity,
        expectedVersion: activeCart.version,
        selected: selected ?? null,
      });
      onCartUpdated(updated);
      if (quantity === 0) {
        onNotify("已从进货单移除", "info");
      }
    } catch (cause) {
      if (isVersionConflictError(cause)) {
        await onReloadCart();
        onNotify("进货单已在其他窗口更新，已为您同步最新状态", "info");
        setDrawerError("");
      } else {
        setDrawerError(translateStorefrontError(cause, "更新进货单数量失败"));
      }
    } finally {
      setBusyListingId("");
    }
  };

  const stepCartLineDebounced = (
    group: CartMerchantGroup,
    line: CartLineView,
    delta: number,
  ) => {
    const step = Math.max(1, line.purchaseStep || 1);
    const minAllowed = minAllowedForLine(group, line);
    const maxAllowed = Math.max(minAllowed, line.available ?? 9999);
    const baseQty = Number(draftQtys[line.listingId] ?? line.quantity);
    const safeBase = Number.isFinite(baseQty) ? baseQty : line.quantity;
    const next = Math.min(
      maxAllowed,
      Math.max(minAllowed, safeBase + delta * step),
    );
    setDraftQtys((prev) => ({ ...prev, [line.listingId]: String(next) }));

    const prevTimer = stepTimersRef.current[line.listingId];
    if (prevTimer) {
      window.clearTimeout(prevTimer);
    }
    stepTimersRef.current[line.listingId] = window.setTimeout(() => {
      delete stepTimersRef.current[line.listingId];
      if (next !== line.quantity) {
        void updateLine(line.listingId, next, line.selected);
      }
    }, 220);
  };

  const commitDraftQty = (group: CartMerchantGroup, line: CartLineView) => {
    const prevTimer = stepTimersRef.current[line.listingId];
    if (prevTimer) {
      window.clearTimeout(prevTimer);
      delete stepTimersRef.current[line.listingId];
    }
    const raw = Number(draftQtys[line.listingId] ?? line.quantity);
    const minAllowed = minAllowedForLine(group, line);
    const step = Math.max(1, line.purchaseStep || 1);
    const maxAllowed = Math.max(minAllowed, line.available ?? 9999);
    const snapped = snapQuantity(raw, minAllowed, step, maxAllowed);
    setDraftQtys((prev) => ({ ...prev, [line.listingId]: String(snapped) }));
    if (snapped !== line.quantity) {
      void updateLine(line.listingId, snapped, line.selected);
    }
  };

  const handleToggleShopAll = async (
    group: CartMerchantGroup,
    targetSelected: boolean,
  ) => {
    if (!cart || batchBusy) return;
    const targetLines = group.lines.filter(
      (l) => !isLineUnavailable(l) && Boolean(l.selected) !== targetSelected,
    );
    if (targetLines.length === 0) return;
    setBatchBusy(true);
    setDrawerError("");
    try {
      const updated = await storefrontApi.changeCartBatch(
        targetLines.map((l) => ({
          listingId: l.listingId,
          quantity: l.quantity,
          selected: targetSelected,
        })),
        cart.version,
      );
      onCartUpdated(updated);
    } catch (cause) {
      if (isVersionConflictError(cause)) {
        await onReloadCart();
        onNotify("进货单已在其他窗口更新，已为您同步最新状态", "info");
        setDrawerError("");
      } else {
        setDrawerError(translateStorefrontError(cause, "批量勾选失败"));
      }
    } finally {
      setBatchBusy(false);
    }
  };

  const handleRemoveSelectedInShop = async (group: CartMerchantGroup) => {
    if (!cart || batchBusy) return;
    const selectedLines = group.lines.filter((l) => Boolean(l.selected));
    if (selectedLines.length === 0) return;
    setBatchBusy(true);
    setDrawerError("");
    try {
      const updated = await storefrontApi.changeCartBatch(
        selectedLines.map((l) => ({
          listingId: l.listingId,
          quantity: 0,
        })),
        cart.version,
      );
      onCartUpdated(updated);
      onNotify(`已从进货单移除 ${selectedLines.length} 款商品`, "info");
    } catch (cause) {
      if (isVersionConflictError(cause)) {
        await onReloadCart();
        onNotify("进货单已在其他窗口更新，已为您同步最新状态", "info");
        setDrawerError("");
      } else {
        setDrawerError(translateStorefrontError(cause, "批量移除失败"));
      }
    } finally {
      setBatchBusy(false);
    }
  };

  const handleClearInvalidLines = async () => {
    if (!cart || invalidLines.length === 0 || batchBusy) return;
    setBatchBusy(true);
    setDrawerError("");
    try {
      const updated = await storefrontApi.changeCartBatch(
        invalidLines.map((l) => ({
          listingId: l.listingId,
          quantity: 0,
        })),
        cart.version,
      );
      onCartUpdated(updated);
      onNotify(`已清理 ${invalidLines.length} 款失效商品`, "info");
    } catch (cause) {
      if (isVersionConflictError(cause)) {
        await onReloadCart();
        onNotify("进货单已在其他窗口更新，已为您同步最新状态", "info");
        setDrawerError("");
      } else {
        setDrawerError(translateStorefrontError(cause, "清理失效商品失败"));
      }
    } finally {
      setBatchBusy(false);
    }
  };

  const handleGroupCheckout = (group: CartMerchantGroup) => {
    if (!group.canCheckout) return;
    const selections: CheckoutSelection[] = group.lines
      .filter((line) => line.selected && line.statusCode === "OK")
      .map((line) => ({
        listingId: line.listingId,
        quantity: line.quantity,
        quotationId: "",
      }));
    if (selections.length === 0) return;
    onCheckoutGroup(group.merchantId, selections);
  };

  const groups = cart?.merchantGroups ?? [];

  return (
    <div className="sf-drawer-backdrop" onClick={onClose}>
      <aside
        className="sf-cart-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="进货单"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-drawer-head">
          <div className="sf-drawer-title">
            <SfIcon name="cart" size={20} />
            <h2>进货单</h2>
            {cart && cart.items.length > 0 && (
              <span className="sf-drawer-count">{cart.items.length} 款</span>
            )}
          </div>
          <div className="sf-drawer-head-right">
            {invalidLines.length > 0 && (
              <button
                type="button"
                className="sf-btn sf-btn-ghost sf-btn-sm"
                disabled={batchBusy}
                onClick={() => void handleClearInvalidLines()}
              >
                <SfIcon name="trash" size={14} />
                清理失效商品 ({invalidLines.length})
              </button>
            )}
            <button
              type="button"
              className="sf-modal-close"
              onClick={onClose}
              aria-label="关闭进货单"
            >
              <SfIcon name="close" size={20} />
            </button>
          </div>
        </div>

        {drawerError && <div className="sf-inline-alert">{drawerError}</div>}

        <div className="sf-drawer-body">
          {!isLoggedIn ? (
            <div className="sf-state-box">
              <h3>登录后同步您的专属进货单</h3>
              <p>支持同店多规格混批凑单、自动匹配阶梯批价与分店铺一键结算</p>
              <button
                type="button"
                className="sf-btn sf-btn-primary"
                onClick={onOpenAuth}
              >
                立即登录 / 注册
              </button>
            </div>
          ) : loading && !cart ? (
            <div className="sf-state-box">
              <div className="sf-spinner" />
              <p>正在同步进货单…</p>
            </div>
          ) : groups.length === 0 ? (
            <div className="sf-state-box">
              <h3>进货单还是空的</h3>
              <p>去源头批发频道挑选好货，整箱阶梯价更划算</p>
              <button
                type="button"
                className="sf-btn sf-btn-outline"
                onClick={onClose}
              >
                去逛批发大市场
              </button>
            </div>
          ) : (
            <div className="sf-cart-groups">
              {groups.map((group) => {
                const selectableLines = group.lines.filter(
                  (l) => !isLineUnavailable(l),
                );
                const allGroupSelected =
                  selectableLines.length > 0 &&
                  selectableLines.every((l) => Boolean(l.selected));

                const blockedHint =
                  group.selectedCount === 0
                    ? "请先勾选要结算的商品"
                    : group.selectedCount > 50
                      ? "单笔订单最多支持结算 50 款商品，请分批勾选结算"
                      : group.lines
                          .filter((l) => l.selected && l.statusCode !== "OK")
                          .map((l) => cartStatusLabelOf(l.statusCode))
                          .find(Boolean) || "请调整数量满足起批规则";

                return (
                  <section key={group.merchantId} className="sf-cart-group-card">
                    <div className="sf-cart-group-head sf-cart-group-head-row">
                      <label className="sf-cart-shop-select">
                        <input
                          type="checkbox"
                          checked={allGroupSelected}
                          disabled={batchBusy || selectableLines.length === 0}
                          onChange={(e) =>
                            void handleToggleShopAll(group, e.target.checked)
                          }
                          aria-label={`全选 ${group.merchantName} 商品`}
                        />
                        <span>全选</span>
                      </label>
                      <button
                        type="button"
                        className="sf-cart-shop-link"
                        onClick={() => {
                          onClose();
                          onOpenShop(group.merchantId);
                        }}
                      >
                        <SellerBadge sellerType={group.sellerType} short />
                        <b>{group.merchantName}</b>
                        <span>进店 &gt;</span>
                      </button>
                      {group.selectedCount > 1 && (
                        <InlinePopconfirm
                          prompt={`移除已选 ${group.selectedCount} 款？`}
                          disabled={batchBusy}
                          triggerClassName="sf-cart-del-btn"
                          onConfirm={() =>
                            void handleRemoveSelectedInShop(group)
                          }
                        >
                          批量移除
                        </InlinePopconfirm>
                      )}
                    </div>

                    {group.mixedProgress.map((prog) => (
                      <div key={prog.mixedGroupId} className="sf-mix-bar-box">
                        <div className="sf-mix-bar-text">
                          <SfIcon name="spark" size={14} />
                          <span>{formatMixProgressText(prog)}</span>
                        </div>
                        <progress
                          className={`sf-mix-progress ${prog.satisfied ? "is-done" : ""}`}
                          value={Math.min(
                            prog.current,
                            Math.max(1, prog.minimum),
                          )}
                          max={Math.max(1, prog.minimum)}
                        />
                      </div>
                    ))}

                    <div className="sf-cart-lines">
                      {group.lines.map((line) => {
                        const unit = line.unit || "件";
                        const statusText = cartStatusLabelOf(line.statusCode);
                        const busy =
                          busyListingId === line.listingId || batchBusy;
                        const unavailable = isLineUnavailable(line);
                        const draftVal =
                          draftQtys[line.listingId] ?? String(line.quantity);
                        const numDraft = Number(draftVal) || line.quantity;
                        const minQty = Math.max(1, line.minOrderQty || 1);
                        const stepQty = Math.max(1, line.purchaseStep || 1);
                        const fixQty =
                          line.statusCode === "BELOW_MINIMUM"
                            ? minQty
                            : line.statusCode === "INVALID_PURCHASE_STEP"
                              ? snapQuantity(
                                  Math.max(minQty, line.quantity),
                                  minQty,
                                  stepQty,
                                  line.available ?? 9999,
                                )
                              : 0;

                        return (
                          <div
                            key={line.listingId}
                            className={`sf-cart-line ${unavailable ? "is-unavailable" : ""}`}
                          >
                            <input
                              type="checkbox"
                              className="sf-cart-checkbox"
                              checked={Boolean(line.selected)}
                              disabled={busy || unavailable}
                              onChange={(e) =>
                                void updateLine(
                                  line.listingId,
                                  line.quantity,
                                  e.target.checked,
                                )
                              }
                              aria-label={`勾选 ${line.title}`}
                            />

                            <button
                              type="button"
                              className="sf-cart-thumb-btn"
                              onClick={() => {
                                onClose();
                                onOpenProductById(line.listingId);
                              }}
                            >
                              <ProductPhoto
                                listingId={line.listingId}
                                imageId={imageMap[line.listingId]}
                                title={line.title}
                                className="sf-cart-thumb"
                              />
                            </button>

                            <div className="sf-cart-line-main">
                              <button
                                type="button"
                                className="sf-cart-line-title"
                                onClick={() => {
                                  onClose();
                                  onOpenProductById(line.listingId);
                                }}
                              >
                                {line.title}
                              </button>
                              {formatSpecSummary(line.specs) && (
                                <small className="sf-cart-line-spec">
                                  {formatSpecSummary(line.specs)}
                                </small>
                              )}

                              <div className="sf-cart-line-price-row">
                                <span>
                                  单价 <b>¥{formatYuan(line.unitPriceCents)}</b>/
                                  {unit}
                                </span>
                                <PriceDisplay
                                  cents={line.lineSubtotalCents}
                                  size="sm"
                                />
                              </div>

                              <div className="sf-cart-line-controls">
                                <div className="sf-stepper sf-stepper-sm">
                                  <button
                                    type="button"
                                    disabled={
                                      busy ||
                                      unavailable ||
                                      numDraft <= minAllowedForLine(group, line)
                                    }
                                    onClick={() =>
                                      stepCartLineDebounced(group, line, -1)
                                    }
                                    aria-label="减少数量"
                                  >
                                    −
                                  </button>
                                  <input
                                    type="number"
                                    disabled={busy || unavailable}
                                    value={draftVal}
                                    min={minAllowedForLine(group, line)}
                                    step={stepQty}
                                    onChange={(e) =>
                                      setDraftQtys((prev) => ({
                                        ...prev,
                                        [line.listingId]: e.target.value,
                                      }))
                                    }
                                    onBlur={() => commitDraftQty(group, line)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        commitDraftQty(group, line);
                                      }
                                    }}
                                    aria-label={`${line.title} 数量`}
                                  />
                                  <button
                                    type="button"
                                    disabled={
                                      busy ||
                                      unavailable ||
                                      numDraft + stepQty >
                                        (line.available ?? 9999)
                                    }
                                    onClick={() =>
                                      stepCartLineDebounced(group, line, 1)
                                    }
                                    aria-label="增加数量"
                                  >
                                    +
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  className="sf-cart-del-btn"
                                  disabled={busy}
                                  onClick={() =>
                                    void updateLine(line.listingId, 0)
                                  }
                                  title="移除该商品"
                                >
                                  <SfIcon name="trash" size={14} />
                                  移除
                                </button>
                              </div>

                              {statusText && (
                                <div className="sf-cart-line-warn-row">
                                  <span className="sf-cart-line-warn">
                                    {statusText}
                                  </span>
                                  {fixQty > 0 &&
                                    fixQty <= (line.available ?? 9999) && (
                                      <button
                                        type="button"
                                        className="sf-cart-fix-btn"
                                        disabled={busy}
                                        onClick={() =>
                                          void updateLine(
                                            line.listingId,
                                            fixQty,
                                            true,
                                          )
                                        }
                                      >
                                        凑够 {fixQty}
                                        {unit}
                                      </button>
                                    )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="sf-cart-group-foot">
                      <div className="sf-cart-subtotal">
                        <span>已选 {group.selectedCount} 款 · 货款小计：</span>
                        <PriceDisplay cents={group.selectedGoodsCents} size="md" />
                        {!group.canCheckout && (
                          <small className="sf-cart-foot-hint">
                            {blockedHint}
                          </small>
                        )}
                      </div>
                      <button
                        type="button"
                        className="sf-btn sf-btn-primary"
                        disabled={!group.canCheckout}
                        title={
                          !group.canCheckout ? blockedHint : "单独结算本店商品"
                        }
                        onClick={() => handleGroupCheckout(group)}
                      >
                        去结算
                      </button>
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
