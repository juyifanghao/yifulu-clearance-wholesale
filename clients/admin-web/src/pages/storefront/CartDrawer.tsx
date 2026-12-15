import { Dialog } from "@base-ui/react/dialog";
import { Printer, ShoppingCart, Trash2, X } from "lucide-react";
import { printProcurementBudgetSheet } from "../../utils/printSheets";
import {
  SF_ALERT_ERROR,
  SF_BTN_GHOST_SM,
  SF_BTN_OUTLINE,
  SF_BTN_PRIMARY,
  SF_SPINNER,
  SF_STATE_BOX,
  StorefrontDrawer,
} from "./StorefrontPrimitives";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";
import { CartMerchantGroupCard } from "./cart/CartMerchantGroupCard";
import { useCartDrawerActions } from "./cart/useCartDrawerActions";
import type { CartView, CheckoutSelection } from "./storefrontTypes";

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
  const writeBusy = batchBusy || Boolean(busyListingId);
  const reloadBusy = loading || retrying;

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
        <div className="flex shrink-0 items-center gap-1.5">
          {groups.length > 0 && (
            <button
              type="button"
              className={`${SF_BTN_GHOST_SM} whitespace-nowrap`}
              disabled={writeBusy}
              onClick={() => {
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
                              subtotalCents:
                                l.lineSubtotalCents ?? unitCents * l.quantity,
                            };
                          }),
                      );
                if (fallbackRows.length === 0) {
                  onNotify("暂无可打印的有效采购商品", "warning");
                  return;
                }
                printProcurementBudgetSheet(fallbackRows, "采购经办人");
              }}
            >
              <Printer size={13} />
              打印预算报批单
            </button>
          )}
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
          <Dialog.Close
            disabled={writeBusy}
            aria-label="关闭进货单"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas-storefront hover:text-ink-storefront disabled:cursor-not-allowed disabled:opacity-40"
          >
            <X size={18} />
          </Dialog.Close>
        </div>
      </div>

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
              登录后同步您的专属进货单
            </h3>
            <p className="text-dense text-ink-muted">
              支持同店多规格混批凑单、自动匹配阶梯批价与分店铺一键结算
            </p>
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
          <div className={SF_STATE_BOX}>
            <h3 className="text-base font-bold text-ink-storefront">
              进货单还是空的
            </h3>
            <p className="text-dense text-ink-muted">
              {capabilities.wholesaleEnabled
                ? "去源头批发频道挑选好货，整箱阶梯价更划算"
                : "去企业清仓频道挑选特卖好货"}
            </p>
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
        ) : (
          <div className="space-y-3.5">
            {groups.map((group) => (
              <CartMerchantGroupCard
                key={group.merchantId}
                group={group}
                busyListingId={busyListingId}
                batchBusy={batchBusy}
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
    </StorefrontDrawer>
  );
}
