import type { BuyerOrder } from "../storefrontTypes";
import { formatYuan, shortDocNo } from "../storefrontFormat";
import { SfIcon } from "../StorefrontIcons";

export function CheckoutDoneStep({
  placedOrder,
  onViewOrderInCenter,
  onClose,
}: {
  placedOrder: BuyerOrder;
  onViewOrderInCenter: (orderId: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="sf-checkout-body sf-pay-success-body">
      <div className="sf-pay-success-icon">
        <SfIcon name="check" size={32} />
      </div>
      <h2>支付成功，订单已进入备货流程</h2>
      <p>
        订单号 <b>{shortDocNo(placedOrder.id)}</b> · 实付{" "}
        <b>¥{formatYuan(placedOrder.totalCents)}</b>
      </p>
      {placedOrder.delivery?.method === "PICKUP" && (
        <div className="sf-pickup-success-card">
          <SfIcon name="location" size={18} />
          <div>
            <strong>
              自提门店：
              {placedOrder.delivery.pickupPointName || "指定自提点"}
            </strong>
            <p>{placedOrder.delivery.address}</p>
            <small>
              门店备货完成后将在“我的订单”显示 8 位自提码，凭码到店取货。
            </small>
          </div>
        </div>
      )}
      <div className="sf-pay-success-actions">
        <button
          type="button"
          className="sf-btn sf-btn-primary"
          onClick={() => onViewOrderInCenter(placedOrder.id)}
        >
          {placedOrder.delivery?.method === "PICKUP"
            ? "查看订单与自提码"
            : "查看订单"}
        </button>
        <button
          type="button"
          className="sf-btn sf-btn-outline"
          onClick={onClose}
        >
          继续采购
        </button>
      </div>
    </div>
  );
}
