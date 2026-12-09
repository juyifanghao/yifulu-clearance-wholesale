import { useCallback, useEffect, useState } from "react";
import type { HealthStatus, LiveUser } from "../../types";
import type {
  BuyerOrder,
  CartView,
  CheckoutSelection,
  ShopDetail,
} from "./storefrontTypes";
import { storefrontApi } from "./storefrontApi";
import { CheckoutConfirmStep } from "./checkout/CheckoutConfirmStep";
import { clearCheckoutDeliveryDraft } from "./checkout/checkoutDraftStorage";
import { CheckoutDoneStep } from "./checkout/CheckoutDoneStep";
import { CheckoutPaymentStep } from "./checkout/CheckoutPaymentStep";
import { SfIcon } from "./StorefrontIcons";

export function CheckoutModal({
  user,
  selections,
  fromCart = false,
  initialOrder = null,
  onClose,
  onCartSynced,
  onListingUnavailable,
  onReturnToMarket,
  onReturnToCart,
  onOrderCreated,
  onOrderPaid,
  onViewOrderInCenter,
  onBusyChange,
  onNotify,
}: {
  user: LiveUser | null;
  selections?: CheckoutSelection[];
  fromCart?: boolean;
  initialOrder?: BuyerOrder | null;
  onClose: () => void;
  onCartSynced?: (cart: CartView) => void;
  onListingUnavailable?: () => void;
  onReturnToMarket?: () => void;
  onReturnToCart?: (message: string) => void;
  onOrderCreated?: (order: BuyerOrder, removedCartListingIds: string[]) => void;
  onOrderPaid?: (orderId: string) => void;
  onViewOrderInCenter: (orderId: string) => void;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (text: string, tone?: "success" | "info" | "warning") => void;
}) {
  const [step, setStep] = useState<"confirm" | "pay" | "done">(
    initialOrder ? "pay" : "confirm",
  );
  const [shop, setShop] = useState<ShopDetail | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [placedOrder, setPlacedOrder] = useState<BuyerOrder | null>(
    initialOrder,
  );
  const [confirmMethod, setConfirmMethod] = useState<"SHIP" | "PICKUP">("SHIP");
  const [fallbackSellerType, setFallbackSellerType] = useState<
    string | undefined
  >(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    storefrontApi
      .health()
      .then((h) => {
        if (!cancelled) setHealth(h);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!initialOrder) return;
    setPlacedOrder(initialOrder);
    setStep("pay");
    setShop(null);
  }, [initialOrder]);

  const handleBusyChange = useCallback(
    (next: boolean) => {
      setBusy(next);
      onBusyChange?.(next);
    },
    [onBusyChange],
  );

  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  const handleRequestClose = useCallback(() => {
    if (busy) {
      onNotify("请求正在处理中，请稍候", "info");
      return;
    }
    clearCheckoutDeliveryDraft();
    onClose();
  }, [busy, onClose, onNotify]);

  const handleOrderCommitted = useCallback(
    (order: BuyerOrder, removedCartListingIds: string[]) => {
      setPlacedOrder(order);
      onOrderCreated?.(order, removedCartListingIds);
      setStep("pay");
    },
    [onOrderCreated],
  );

  return (
    <div className="sf-modal-backdrop" onClick={handleRequestClose}>
      <div
        className="sf-checkout-modal"
        role="dialog"
        aria-modal="true"
        aria-label={
          step === "confirm"
            ? "确认订单"
            : step === "pay"
              ? "订单收银台"
              : "付款完成"
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-checkout-head">
          <div className="sf-checkout-steps">
            <span className={step === "confirm" ? "is-active" : "is-done"}>
              1. 确认订单
            </span>
            <i>→</i>
            <span
              className={
                step === "pay" ? "is-active" : step === "done" ? "is-done" : ""
              }
            >
              2. 在线收银台
            </span>
            <i>→</i>
            <span className={step === "done" ? "is-active" : ""}>
              3.{" "}
              {(placedOrder?.delivery?.method ?? confirmMethod) === "PICKUP"
                ? "到店提货"
                : "等待发货"}
            </span>
          </div>
          <button
            type="button"
            className="sf-modal-close"
            disabled={busy}
            onClick={handleRequestClose}
            aria-label="关闭结算弹窗"
          >
            <SfIcon name="close" size={20} />
          </button>
        </div>

        {step === "confirm" && (
          <CheckoutConfirmStep
            user={user}
            selections={selections}
            fromCart={fromCart}
            health={health}
            shop={shop}
            onShopLoaded={setShop}
            onFallbackSellerType={setFallbackSellerType}
            onMethodSync={setConfirmMethod}
            onClose={handleRequestClose}
            onCartSynced={onCartSynced}
            onListingUnavailable={onListingUnavailable}
            onReturnToMarket={onReturnToMarket}
            onReturnToCart={onReturnToCart}
            onOrderCommitted={handleOrderCommitted}
            onViewOrderInCenter={onViewOrderInCenter}
            onBusyChange={handleBusyChange}
            onNotify={onNotify}
          />
        )}

        {step === "pay" && placedOrder && (
          <CheckoutPaymentStep
            user={user}
            initialOrder={initialOrder}
            placedOrder={placedOrder}
            health={health}
            shop={shop}
            fallbackSellerType={fallbackSellerType}
            onShopLoaded={setShop}
            onOrderUpdated={setPlacedOrder}
            onOrderPaid={onOrderPaid}
            onPaymentCompleted={() => setStep("done")}
            onViewOrderInCenter={onViewOrderInCenter}
            onBusyChange={handleBusyChange}
            onNotify={onNotify}
          />
        )}

        {step === "done" && placedOrder && (
          <CheckoutDoneStep
            placedOrder={placedOrder}
            onViewOrderInCenter={onViewOrderInCenter}
            onClose={handleRequestClose}
          />
        )}
      </div>
    </div>
  );
}
