import { useCallback, useEffect, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { ArrowRight, X } from "lucide-react";
import { useStorefrontHealthQuery } from "../../queries/storefrontQueries";
import type { LiveUser } from "../../types";
import { CheckoutConfirmStep } from "./checkout/CheckoutConfirmStep";
import { clearCheckoutDeliveryDraft } from "./checkout/checkoutDraftStorage";
import { CheckoutDoneStep } from "./checkout/CheckoutDoneStep";
import { CheckoutPaymentStep } from "./checkout/CheckoutPaymentStep";
import { StorefrontDialog } from "./StorefrontPrimitives";
import type {
  BuyerOrder,
  CartView,
  CheckoutSelection,
  ShopDetail,
} from "./storefrontTypes";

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
  const healthQuery = useStorefrontHealthQuery();
  const health = healthQuery.data ?? null;

  const [step, setStep] = useState<"confirm" | "pay" | "done">(
    initialOrder ? "pay" : "confirm",
  );
  const [shop, setShop] = useState<ShopDetail | null>(null);
  const [placedOrder, setPlacedOrder] = useState<BuyerOrder | null>(
    initialOrder,
  );
  const [confirmMethod, setConfirmMethod] = useState<"SHIP" | "PICKUP">("SHIP");
  const [fallbackSellerType, setFallbackSellerType] = useState<
    string | undefined
  >(undefined);
  const [busy, setBusy] = useState(false);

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
      if (order.state === "AWAITING_FREIGHT_QUOTE") {
        setStep("done");
        return;
      }
      setStep("pay");
    },
    [onOrderCreated],
  );

  const isAwaitingFreightQuote =
    step === "done" && placedOrder?.state === "AWAITING_FREIGHT_QUOTE";

  const dialogLabel =
    step === "confirm"
      ? "确认订单"
      : step === "pay"
        ? "订单收银台"
        : isAwaitingFreightQuote
          ? "锁单成功（待核运费）"
          : "付款完成";

  const stepBadgeClass = (state: "active" | "done" | "idle") =>
    state === "active"
      ? "rounded-full bg-brand-storefront px-3 py-1 text-dense font-bold text-white shadow-xs"
      : state === "done"
        ? "rounded-full bg-brand-storefront-soft px-3 py-1 text-dense font-semibold text-brand-storefront"
        : "rounded-full bg-canvas-storefront px-3 py-1 text-dense font-medium text-ink-muted";

  return (
    <StorefrontDialog
      open
      onClose={handleRequestClose}
      ariaLabel={dialogLabel}
      maxWidthClass="max-w-3xl"
      disableDismiss={busy}
      headerSlot={
        <div className="flex items-center justify-between gap-3 border-b border-line bg-canvas-subtle px-5 py-3.5">
          <Dialog.Title className="sr-only">{dialogLabel}</Dialog.Title>
          <div className="flex flex-wrap items-center gap-2">
            {isAwaitingFreightQuote ? (
              <>
                <span className={stepBadgeClass("done")}>1. 确认锁单</span>
                <ArrowRight size={14} className="text-ink-placeholder" />
                <span className={stepBadgeClass("active")}>
                  2. 商家核定运费
                </span>
                <ArrowRight size={14} className="text-ink-placeholder" />
                <span className={stepBadgeClass("idle")}>
                  3. 确认运费并支付
                </span>
              </>
            ) : (
              <>
                <span
                  className={stepBadgeClass(
                    step === "confirm" ? "active" : "done",
                  )}
                >
                  1. 确认订单
                </span>
                <ArrowRight size={14} className="text-ink-placeholder" />
                <span
                  className={stepBadgeClass(
                    step === "pay"
                      ? "active"
                      : step === "done"
                        ? "done"
                        : "idle",
                  )}
                >
                  2. 在线收银台
                </span>
                <ArrowRight size={14} className="text-ink-placeholder" />
                <span
                  className={stepBadgeClass(step === "done" ? "active" : "idle")}
                >
                  3.{" "}
                  {(placedOrder?.delivery?.method ?? confirmMethod) === "PICKUP"
                    ? "到店提货"
                    : "等待发货"}
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleRequestClose}
            aria-label="关闭结算弹窗"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas-storefront hover:text-ink-storefront disabled:cursor-not-allowed disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>
      }
    >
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
    </StorefrontDialog>
  );
}
