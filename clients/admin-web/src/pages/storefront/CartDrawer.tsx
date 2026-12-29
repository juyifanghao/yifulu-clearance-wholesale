import { useEffect, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import type { InfiniteData } from "@tanstack/react-query";
import { Printer, ShoppingCart, Trash2, X } from "lucide-react";
import { useAppQueryClient } from "../../hooks/useAppQueryClient";
import type { PagedResponse } from "../../services/httpClient";
import { printProcurementBudgetSheet } from "../../utils/printSheets";
import {
  PriceDisplay,
  ProductPhoto,
  SF_ALERT_ERROR,
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE,
  SF_BTN_PRIMARY,
  SF_BTN_PRIMARY_SM,
  SF_SPINNER,
  SF_STATE_BOX,
  StorefrontDrawer,
} from "./StorefrontPrimitives";
import { loadFootprintIds } from "./app/buyerQuickStorage";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";
import { CartMerchantGroupCard } from "./cart/CartMerchantGroupCard";
import {
  computeGroupSelectionSummary,
  selectEmptyCartQuickAddCandidates,
} from "./cart/cartDrawerModel";
import { useCartDrawerActions } from "./cart/useCartDrawerActions";
import { storefrontApi, translateStorefrontError } from "./storefrontApi";
import {
  catalogImageIds,
  itemUnitLabel,
  moqUnitPriceCentsOf,
} from "./storefrontFormat";
import type {
  CartView,
  CatalogItem,
  CheckoutSelection,
} from "./storefrontTypes";

export interface CartDrawerProps {
  open: boolean;
  isLoggedIn: boolean;
  capabilities?: StorefrontCapabilities;
  cart: CartView | null;
  loading: boolean;
  retrying?: boolean;
  cartError?: string;
  onClose: () => void;
  onCartUpdated: (next: CartView) => void;
  onReloadCart: () => Promise<void>;
  onOpenShop: (merchantId: string) => void;
  onOpenProductById: (listingId: string) => void;
  onCheckoutGroup: (
    merchantId: string,
    selections: CheckoutSelection[],
  ) => void;
  onOpenAuth: () => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}

export function CartDrawer({
  open,
  isLoggedIn,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
  cart,
  loading,
  retrying = false,
  cartError = "",
  onClose,
  onCartUpdated,
  onReloadCart,
  onOpenShop,
  onOpenProductById,
  onCheckoutGroup,
  onOpenAuth,
  onNotify,
}: CartDrawerProps) {
  const queryClient = useAppQueryClient();
  const [quickAddBusyId, setQuickAddBusyId] = useState("");
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const {
    busyListingId,
    batchBusy,
    imageMap,
    drawerError,
    draftQtys,
    invalidLines,
    updateLine,
    setDraftQty,
    stepCartLineDebounced,
    commitDraftQty,
    handleToggleShopAll,
    handleRemoveSelectedInShop,
    handleClearInvalidLines,
    handleGroupCheckout,
  } = useCartDrawerActions({
    open,
    cart,
    onCartUpdated,
    onReloadCart,
    onCheckoutGroup,
    onNotify,
  });

  if (!open) return null;

  const groups = cart?.merchantGroups ?? [];
  const writeBusy =
    batchBusy || Boolean(busyListingId) || Boolean(quickAddBusyId);
  const reloadBusy = loading || retrying;
  const isSingleShopMode = groups.length === 1;
  const singleGroup = isSingleShopMode ? groups[0] : null;
  const singleGroupSummary = singleGroup
    ? computeGroupSelectionSummary(singleGroup)
    : null;

  const emptyCartCandidates =
    isLoggedIn && !loading && !cartError && groups.length === 0
      ? (() => {
          const cachedCatalogQueries = queryClient.getQueriesData<
            InfiniteData<PagedResponse<CatalogItem>>
          >({
            queryKey: ["buyer", "guest", "catalog"],
          });
          const seen = new Set<string>();
          const cachedItems: CatalogItem[] = [];
          for (const [, queryData] of cachedCatalogQueries) {
            for (const page of queryData?.pages ?? []) {
              for (const item of page?.items ?? []) {
                if (!item?.id || seen.has(item.id)) continue;
                seen.add(item.id);
                cachedItems.push(item);
              }
            }
          }
          const footprintIds = [
            ...(cart?.ownerId ? loadFootprintIds(cart.ownerId) : []),
            ...loadFootprintIds(),
          ];
          return selectEmptyCartQuickAddCandidates(
            cachedItems,
            footprintIds,
            4,
          );
        })()
      : [];

  const handleOpenShopAndClose = (merchantId: string) => {
    if (writeBusy) return;
    onClose();
    onOpenShop(merchantId);
  };

  const handleOpenProductAndClose = (listingId: string) => {
    if (writeBusy) return;
    onClose();
    onOpenProductById(listingId);
  };

  const handlePrintBudgetSheet = () => {
    const selectedRows = groups.flatMap((group) =>
      group.lines
        .filter((l) => l.selected && l.purchasable !== false)
        .map((l) => {
          const unitCents = l.unitPriceCents ?? 0;
          return {
            merchantName: group.merchantName,
            title: l.title,
            specText: l.unit ? `单位：${l.unit}` : "标准规格",
            qty: l.quantity,
            unitCents,
            subtotalCents: l.lineSubtotalCents ?? unitCents * l.quantity,
          };
        }),
    );
    const fallbackRows =
      selectedRows.length > 0
        ? selectedRows
        : groups.flatMap((group) =>
            group.lines
              .filter((l) => l.purchasable !== false)
              .map((l) => {
                const unitCents = l.unitPriceCents ?? 0;
                return {
                  merchantName: group.merchantName,
                  title: l.title,
                  specText: l.unit ? `单位：${l.unit}` : "标准规格",
                  qty: l.quantity,
                  unitCents,
                  subtotalCents: l.lineSubtotalCents ?? unitCents * l.quantity,
                };
              }),
          );
    if (fallbackRows.length === 0) {
      onNotify("暂无可打印的有效采购商品", "warning");
      return;
    }
    printProcurementBudgetSheet(fallbackRows, "采购经办人");
  };

  const handleEmptyQuickAdd = async (item: CatalogItem) => {
    if (writeBusy) return;
    setQuickAddBusyId(item.id);
    try {
      const updated = await storefrontApi.addItemsToCart([
        { listingId: item.id, quantity: Math.max(1, item.minOrderQty ?? 1) },
      ]);
      if (!mountedRef.current) return;
      onCartUpdated(updated);
      onNotify("已加入进货单", "success");
    } catch (cause) {
      if (mountedRef.current) {
        onNotify(translateStorefrontError(cause, "加入进货单失败"), "warning");
      }
    } finally {
      if (mountedRef.current) {
        setQuickAddBusyId("");
      }
    }
  };

  return (
    <StorefrontDrawer
      open={open}
      onClose={onClose}
      ariaLabel="进货单"
      disableDismiss={writeBusy}
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <ShoppingCart size={19} className="shrink-0 text-brand-storefront" />
          <Dialog.Title className="m-0 truncate text-base font-bold text-ink-storefront">
            进货单
          </Dialog.Title>
          {cart && cart.items.length > 0 && (
            <span className="shrink-0 rounded-full bg-brand-storefront-soft px-2 py-0.5 text-caption font-bold text-brand-storefront">
              {cart.items.length} 款
            </span>
          )}
        </div>
        <Dialog.Close
          disabled={writeBusy}
          aria-label="关闭进货单"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas-storefront hover:text-ink-storefront disabled:cursor-not-allowed disabled:opacity-40"
        >
          <X size={18} />
        </Dialog.Close>
      </div>

      {isLoggedIn && (groups.length > 0 || invalidLines.length > 0) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas-subtle px-4 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {groups.length > 0 && (
              <button
                type="button"
                className={`${SF_BTN_GHOST_SM} whitespace-nowrap`}
                disabled={writeBusy}
                onClick={handlePrintBudgetSheet}
              >
                <Printer size={13} />
                打印预算报批单
              </button>
            )}
          </div>
          {invalidLines.length > 0 && (
            <button
              type="button"
              className={`${SF_BTN_GHOST_SM} whitespace-nowrap`}
              disabled={writeBusy}
              onClick={() => void handleClearInvalidLines()}
            >
              <Trash2 size={13} />
              清理失效商品 ({invalidLines.length})
            </button>
          )}
        </div>
      )}

      {drawerError && (
        <div className={`mx-4 mt-3 ${SF_ALERT_ERROR}`} role="alert">
          {drawerError}
        </div>
      )}

      {isLoggedIn && cartError && cart && (
        <div
          className={`mx-4 mt-3 flex items-center justify-between gap-2 ${SF_ALERT_ERROR}`}
          role="alert"
        >
          <span>{cartError}</span>
          <button
            type="button"
            disabled={reloadBusy}
            className="shrink-0 rounded border border-current px-2 py-0.5 text-caption font-semibold hover:opacity-80 disabled:opacity-50"
            onClick={() => void onReloadCart()}
          >
            {reloadBusy ? "重试中…" : "重试加载"}
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto bg-canvas-storefront p-4">
        {!isLoggedIn ? (
          <div className={SF_STATE_BOX}>
            <h3 className="text-base font-bold text-ink-storefront">
              请登录查看进货单
            </h3>
            <button
              type="button"
              className={SF_BTN_PRIMARY}
              onClick={onOpenAuth}
            >
              立即登录 / 注册
            </button>
          </div>
        ) : loading && !cart ? (
          <div className={SF_STATE_BOX}>
            <div className={SF_SPINNER} />
            <p className="text-dense text-ink-muted">正在同步进货单…</p>
          </div>
        ) : cartError && !cart ? (
          <div className={SF_STATE_BOX} role="alert">
            <h3 className="text-base font-bold text-ink-storefront">
              进货单加载失败
            </h3>
            <p className="text-dense text-ink-muted">{cartError}</p>
            <button
              type="button"
              disabled={reloadBusy}
              className={SF_BTN_PRIMARY}
              onClick={() => void onReloadCart()}
            >
              {reloadBusy ? "正在重新加载…" : "重新加载"}
            </button>
          </div>
        ) : groups.length === 0 ? (
          <div className="space-y-4">
            <div className={SF_STATE_BOX}>
              <h3 className="text-base font-bold text-ink-storefront">
                进货单为空
              </h3>
              <button
                type="button"
                className={SF_BTN_OUTLINE}
                onClick={onClose}
              >
                {capabilities.wholesaleEnabled
                  ? "去逛批发大市场"
                  : "去逛清仓大市场"}
              </button>
            </div>

            {emptyCartCandidates.length > 0 && (
              <section
                data-testid="cart-empty-quick-add"
                className="space-y-2.5 rounded-xl border border-line bg-surface p-3.5 shadow-card"
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="m-0 text-dense font-bold text-ink-storefront">
                    近期浏览 / 热销快消快捷加购
                  </h4>
                  <span className="text-caption text-ink-muted">
                    单款直加
                  </span>
                </div>
                <div className="divide-y divide-line">
                  {emptyCartCandidates.map((item) => {
                    const moq = Math.max(1, item.minOrderQty ?? 1);
                    const unit = itemUnitLabel(item);
                    const itemBusy = quickAddBusyId === item.id;
                    return (
                      <div
                        key={item.id}
                        className="flex items-center gap-2.5 py-2.5 first:pt-1 last:pb-0.5"
                      >
                        <button
                          type="button"
                          disabled={writeBusy}
                          className="shrink-0"
                          onClick={() => handleOpenProductAndClose(item.id)}
                        >
                          <ProductPhoto
                            listingId={item.id}
                            imageId={catalogImageIds(item)[0]}
                            publicUrl={item.publicUrl}
                            category={item.category}
                            title={item.title}
                            className="h-12 w-12 rounded-lg border border-line"
                          />
                        </button>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <button
                            type="button"
                            disabled={writeBusy}
                            className="line-clamp-1 block w-full text-left text-dense font-semibold text-ink-storefront hover:text-brand-storefront disabled:opacity-60"
                            onClick={() => handleOpenProductAndClose(item.id)}
                          >
                            {item.title}
                          </button>
                          <div className="flex flex-wrap items-baseline gap-2 text-caption text-ink-muted">
                            <PriceDisplay
                              cents={moqUnitPriceCentsOf(item)}
                              suffix={`/${unit}`}
                              size="sm"
                            />
                            <span>{moq}{unit}起批</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`${SF_BTN_PRIMARY_SM} shrink-0 whitespace-nowrap`}
                          disabled={writeBusy}
                          onClick={() => void handleEmptyQuickAdd(item)}
                        >
                          {itemBusy ? "加入中…" : "加入进货单"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        ) : (
          <div className="space-y-3.5">
            {groups.map((group) => (
              <CartMerchantGroupCard
                key={group.merchantId}
                group={group}
                busyListingId={busyListingId}
                batchBusy={batchBusy}
                hideGroupFooter={isSingleShopMode}
                imageMap={imageMap}
                draftQtys={draftQtys}
                onOpenShop={handleOpenShopAndClose}
                onOpenProduct={handleOpenProductAndClose}
                onToggleShopAll={(targetGroup, targetSelected) =>
                  void handleToggleShopAll(targetGroup, targetSelected)
                }
                onRemoveSelectedInShop={(targetGroup) =>
                  void handleRemoveSelectedInShop(targetGroup)
                }
                onToggleLineSelected={(listingId, quantity, selected) =>
                  void updateLine(listingId, quantity, selected)
                }
                onDraftChange={setDraftQty}
                onStepQty={stepCartLineDebounced}
                onCommitDraftQty={commitDraftQty}
                onRemoveLine={(listingId) => void updateLine(listingId, 0)}
                onFixQty={(listingId, fixQty) =>
                  void updateLine(listingId, fixQty, true)
                }
                onCheckoutGroup={handleGroupCheckout}
              />
            ))}
          </div>
        )}
      </div>

      {isLoggedIn && singleGroup && singleGroupSummary && (
        <div
          data-testid="cart-drawer-sticky-footer"
          className="shrink-0 border-t border-line bg-surface px-4 py-3 shadow-[0_-4px_12px_rgba(15,23,42,0.04)]"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-1 text-dense text-ink-secondary">
                <span>已选 {singleGroup.selectedCount} 款 · 货款小计：</span>
                <PriceDisplay cents={singleGroup.selectedGoodsCents} size="md" />
              </div>
              {!singleGroupSummary.canCheckout &&
                singleGroupSummary.blockedHint && (
                  <small className="mt-0.5 block break-words text-caption font-medium text-status-warning-orange">
                    {singleGroupSummary.blockedHint}
                  </small>
                )}
            </div>
            <button
              type="button"
              className={`${SF_BTN_PRIMARY} shrink-0 whitespace-nowrap`}
              disabled={!singleGroupSummary.canCheckout || writeBusy}
              title={
                !singleGroupSummary.canCheckout
                  ? singleGroupSummary.blockedHint
                  : "结算已选商品"
              }
              onClick={() => handleGroupCheckout(singleGroup)}
            >
              去结算
            </button>
          </div>
        </div>
      )}
    </StorefrontDrawer>
  );
}
