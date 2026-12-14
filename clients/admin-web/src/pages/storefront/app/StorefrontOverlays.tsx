import { Suspense, lazy, useCallback, useEffect, useRef } from "react";
import type { LiveUser, ToastMessage } from "../../../types";
import type {
  BuyerOrder,
  CartView,
  CheckoutSelection,
} from "../storefrontTypes";
import type { StorefrontCapabilities } from "./storefrontCatalogRules";

const CartDrawer = lazy(() =>
  import("../CartDrawer").then((m) => ({ default: m.CartDrawer })),
);
const CheckoutModal = lazy(() =>
  import("../CheckoutModal").then((m) => ({ default: m.CheckoutModal })),
);
const StorefrontAuthModal = lazy(() =>
  import("../modals/StorefrontAuthModal").then((m) => ({
    default: m.StorefrontAuthModal,
  })),
);
const StorefrontOpenShopModal = lazy(() =>
  import("../modals/StorefrontOpenShopModal").then((m) => ({
    default: m.StorefrontOpenShopModal,
  })),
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
  cartFetching?: boolean;
  cartError?: string;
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
  cartFetching = false,
  cartError = "",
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
  const checkoutBusyRef = useRef(false);

  useEffect(() => {
    if (!checkoutState) checkoutBusyRef.current = false;
  }, [checkoutState]);

  const handleCheckoutBusyChange = useCallback((busy: boolean) => {
    checkoutBusyRef.current = busy;
  }, []);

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
            retrying={cartFetching}
            cartError={cartError}
            onClose={onCloseCart}
            onCartUpdated={onScopedCartUpdate}
            onReloadCart={onReloadCart}
            onOpenShop={onOpenShopFromCart}
            onOpenProductById={onOpenProductById}
            onCheckoutGroup={(_merchantId, selections) =>
              onCheckoutGroup(selections)
            }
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
            onBusyChange={handleCheckoutBusyChange}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {authModal.open && (
        <Suspense fallback={null}>
          <StorefrontAuthModal
            open={authModal.open}
            capabilities={capabilities}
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
            capabilities={capabilities}
            onClose={onCloseOpenShopModal}
            onApplied={onShopApplied}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </>
  );
}
