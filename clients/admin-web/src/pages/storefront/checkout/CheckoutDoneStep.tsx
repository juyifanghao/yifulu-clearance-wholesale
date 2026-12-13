import { CheckCircle2, MapPin } from "lucide-react";
import { SF_BTN_OUTLINE, SF_BTN_PRIMARY } from "../StorefrontPrimitives";
import { formatYuan, shortDocNo } from "../storefrontFormat";
import type { BuyerOrder } from "../storefrontTypes";

export function CheckoutDoneStep({
  placedOrder,
  onViewOrderInCenter,
  onClose,
}: {
  placedOrder: BuyerOrder;
  onViewOrderInCenter: (orderId: string) => void;
  onClose: () => void;
}) {
  const awaitingFreightQuote = placedOrder.state === "AWAITING_FREIGHT_QUOTE";

  return (
    <div className="flex flex-col items-center gap-3 overflow-y-auto px-6 py-10 text-center">
      <div className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-status-success-soft text-status-success">
        <CheckCircle2 size={36} />
      </div>
      <h2 className="text-lg font-bold text-ink-storefront">
        {awaitingFreightQuote
          ? "锁单成功，已预占库存 · 等待商家核定运费"
          : "支付成功，订单已进入备货流程"}
      </h2>
      <p className="text-console text-ink-secondary">
        订单号{" "}
        <b className="font-semibold text-ink-storefront">
          {shortDocNo(placedOrder.id)}
        </b>{" "}
        · {awaitingFreightQuote ? "锁定货款 " : "实付 "}
        <b className="font-bold text-brand-storefront tabular-nums">
          ¥{formatYuan(placedOrder.totalCents)}
        </b>
      </p>
      {awaitingFreightQuote && (
        <div className="mt-1 w-full max-w-md rounded-xl border border-amber-300 bg-status-warning-soft/70 p-4 text-left text-dense text-status-warning-ink">
          <strong className="block font-bold">
            大宗协商运费说明（暂不可直接支付）
          </strong>
          <p className="mt-1">
            商家核定最终运费与装卸条款后，系统将通知您在“我的订单”中核对最终到手总额：确认运费后即可开放支付；如运费超出预期，也可直接拒绝并取消订单释放库存。
          </p>
          {placedOrder.freightNote && (
            <p className="mt-1 text-caption">
              装卸/物流条款：{placedOrder.freightNote}
            </p>
          )}
        </div>
      )}
      {placedOrder.delivery?.method === "PICKUP" && (
        <div className="mt-1 flex w-full max-w-md items-start gap-2.5 rounded-xl border border-emerald-200 bg-status-success-soft/60 p-4 text-left">
          <MapPin
            size={18}
            className="mt-0.5 shrink-0 text-status-success-emerald"
          />
          <div className="space-y-1">
            <strong className="block text-console font-bold text-ink-storefront">
              自提门店：
              {placedOrder.delivery.pickupPointName || "指定自提点"}
            </strong>
            <p className="text-dense text-ink-secondary">
              {placedOrder.delivery.address}
            </p>
            <small className="block text-caption text-ink-muted">
              门店备货完成后将在“我的订单”显示 8 位自提码，凭码到店取货。
            </small>
          </div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          className={SF_BTN_PRIMARY}
          onClick={() => onViewOrderInCenter(placedOrder.id)}
        >
          {placedOrder.delivery?.method === "PICKUP"
            ? "查看订单与自提码"
            : "查看订单"}
        </button>
        <button type="button" className={SF_BTN_OUTLINE} onClick={onClose}>
          继续采购
        </button>
      </div>
    </div>
  );
}
