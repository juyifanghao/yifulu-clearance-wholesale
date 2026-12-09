import type { CartView, CheckoutSelection } from "./storefrontTypes";
import {
  DEFAULT_STOREFRONT_CAPABILITIES,
  type StorefrontCapabilities,
} from "./app/storefrontCatalogRules";
import { SfIcon } from "./StorefrontIcons";
import { CartMerchantGroupCard } from "./cart/CartMerchantGroupCard";
import { useCartDrawerActions } from "./cart/useCartDrawerActions";

export interface CartDrawerProps {
  open: boolean;
  isLoggedIn: boolean;
  capabilities?: StorefrontCapabilities;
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
}

/**
 * PC 买家商城进货单抽屉瘦协调入口组件。
 */
export function CartDrawer({
  open,
  isLoggedIn,
  capabilities = DEFAULT_STOREFRONT_CAPABILITIES,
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

  const handleOpenShopAndClose = (merchantId: string) => {
    onClose();
    onOpenShop(merchantId);
  };

  const handleOpenProductAndClose = (listingId: string) => {
    onClose();
    onOpenProductById(listingId);
  };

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
              <p>
                {capabilities.wholesaleEnabled
                  ? "去源头批发频道挑选好货，整箱阶梯价更划算"
                  : "去企业清仓频道挑选特卖好货"}
              </p>
              <button
                type="button"
                className="sf-btn sf-btn-outline"
                onClick={onClose}
              >
                {capabilities.wholesaleEnabled ? "去逛批发大市场" : "去逛清仓大市场"}
              </button>
            </div>
          ) : (
            <div className="sf-cart-groups">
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
      </aside>
    </div>
  );
}
