import { Suspense, lazy, useEffect } from "react";
import type { LiveUser, ToastMessage } from "../../../types";
import type { StorefrontCapabilities } from "./storefrontCatalogRules";
import type {
  BuyerOrder,
  CartView,
  CheckoutSelection,
} from "../storefrontTypes";

const CartDrawer = lazy(() =>
  import("../CartDrawer").then((m) => ({ default: m.CartDrawer })),
);
const CheckoutModal = lazy(() =>
  import("../CheckoutModal").then((m) => ({ default: m.CheckoutModal })),
);
const StorefrontAuthModal = lazy(() =>
  import("../../Buyer").then((m) => ({ default: m.StorefrontAuthModal })),
);
const StorefrontOpenShopModal = lazy(() =>
  import("../../Buyer").then((m) => ({ default: m.StorefrontOpenShopModal })),
);

export interface StorefrontCheckoutState {
  selections?: CheckoutSelection[];
  fromCart?: boolean;
  initialOrder?: BuyerOrder | null;
}

export interface StorefrontAuthModalState {
  open: boolean;
  mode: "login" | "register";
  prompt: string;
}

export interface StorefrontOverlaysProps {
  user: LiveUser | null;
  capabilities?: StorefrontCapabilities;
  cartOpen: boolean;
  cart: CartView | null;
  cartLoading: boolean;
  checkoutState: StorefrontCheckoutState | null;
  authModal: StorefrontAuthModalState;
  openShopModal: boolean;
  onCloseCart: () => void;
  onScopedCartUpdate: (cart: CartView) => void;
  onReloadCart: () => Promise<void>;
  onOpenShopFromCart: (merchantId: string) => void;
  onOpenProductById: (listingId: string) => void;
  onCheckoutGroup: (selections: CheckoutSelection[]) => void;
  onOpenAuthFromCart: () => void;
  onCloseCheckout: () => void;
  onListingUnavailable: () => void;
  onReturnToMarketFromCheckout: () => void;
  onReturnToCartFromCheckout: (message: string) => void;
  onOrderCreated: () => void;
  onOrderPaid: () => void;
  onViewOrderInCenter: (orderId: string) => void;
  onCloseAuthModal: () => void;
  onAuthSuccess: (loggedUser: LiveUser, registered?: boolean) => void;
  onCloseOpenShopModal: () => void;
  onShopApplied: (updatedUser: LiveUser) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}

export function StorefrontOverlays({
  user,
  capabilities,
  cartOpen,
  cart,
  cartLoading,
  checkoutState,
  authModal,
  openShopModal,
  onCloseCart,
  onScopedCartUpdate,
  onReloadCart,
  onOpenShopFromCart,
  onOpenProductById,
  onCheckoutGroup,
  onOpenAuthFromCart,
  onCloseCheckout,
  onListingUnavailable,
  onReturnToMarketFromCheckout,
  onReturnToCartFromCheckout,
  onOrderCreated,
  onOrderPaid,
  onViewOrderInCenter,
  onCloseAuthModal,
  onAuthSuccess,
  onCloseOpenShopModal,
  onShopApplied,
  onNotify,
}: StorefrontOverlaysProps) {
  // Global Escape key handler to close topmost active modal/drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (authModal.open) {
        onCloseAuthModal();
        return;
      }
      if (openShopModal) {
        onCloseOpenShopModal();
        return;
      }
      if (checkoutState) {
        onCloseCheckout();
        return;
      }
      if (cartOpen) {
        onCloseCart();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    authModal.open,
    cartOpen,
    checkoutState,
    onCloseAuthModal,
    onCloseCart,
    onCloseCheckout,
    onCloseOpenShopModal,
    openShopModal,
  ]);

  return (
    <>
      {cartOpen && (
        <Suspense fallback={null}>
          <CartDrawer
            open={cartOpen}
            isLoggedIn={Boolean(user)}
            capabilities={capabilities}
            cart={cart}
            loading={cartLoading}
            onClose={onCloseCart}
            onCartUpdated={onScopedCartUpdate}
            onReloadCart={onReloadCart}
            onOpenShop={onOpenShopFromCart}
            onOpenProductById={onOpenProductById}
            onCheckoutGroup={(_merchantId, selections) => onCheckoutGroup(selections)}
            onOpenAuth={onOpenAuthFromCart}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {checkoutState && (
        <Suspense fallback={null}>
          <CheckoutModal
            user={user}
            selections={checkoutState.selections}
            fromCart={checkoutState.fromCart}
            initialOrder={checkoutState.initialOrder}
            onClose={onCloseCheckout}
            onCartSynced={onScopedCartUpdate}
            onListingUnavailable={onListingUnavailable}
            onReturnToMarket={onReturnToMarketFromCheckout}
            onReturnToCart={onReturnToCartFromCheckout}
            onOrderCreated={onOrderCreated}
            onOrderPaid={onOrderPaid}
            onViewOrderInCenter={onViewOrderInCenter}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {authModal.open && (
        <Suspense fallback={null}>
          <StorefrontAuthModal
            open={authModal.open}
            initialMode={authModal.mode}
            promptText={authModal.prompt}
            onClose={onCloseAuthModal}
            onLoggedIn={onAuthSuccess}
          />
        </Suspense>
      )}

      {openShopModal && (
        <Suspense fallback={null}>
          <StorefrontOpenShopModal
            open={openShopModal}
            user={user}
            onClose={onCloseOpenShopModal}
            onApplied={onShopApplied}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </>
  );
}
