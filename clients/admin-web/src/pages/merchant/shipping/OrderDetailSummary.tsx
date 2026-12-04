import { isOrderAwaitingShipment, isOrderPartiallyShipped } from "../../../domain/orderModel";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { CopyId } from "../../../components/ui";
import type { Order, OrderLineItem, Product } from "../../../types";
import { price } from "../shared";
import {
  deliveryDisplayLabel,
  quantityToShip,
  type DrawerMode,
} from "./shippingHelpers";

export function OrderDetailSummary({
  order,
  product,
  lines,
  mode,
  total,
  shipped,
  copiedAddr,
  onCopyReceiver,
}: {
  order: Order;
  product: Product;
  lines: OrderLineItem[];
  mode: DrawerMode;
  total: number;
  shipped: number;
  copiedAddr: boolean;
  onCopyReceiver: () => void;
}) {
  const receiverAddress = order.deliveryInfo?.pickupPointName
    ? `${order.deliveryInfo.pickupPointName} · ${order.deliveryInfo.address}`
    : (order.deliveryInfo?.address ?? "—");
  const receiverContact = `${order.deliveryInfo?.receiver || order.buyer}${
    order.deliveryInfo?.phone && order.deliveryInfo.phone !== "—"
      ? ` · ${order.deliveryInfo.phone}`
      : ""
  }`;

  return (
    <>
      <div className="order-drawer-product">
        <MerchantProductVisual product={product} />
        <div>
          <b>{lines[0]?.title ?? order.item}</b>
          <span>{receiverAddress}</span>
          <small>
            应发 {total.toLocaleString()} · 已发 {shipped.toLocaleString()}
          </small>
        </div>
      </div>

      <div className="order-section-head">
        <span className="order-section-title">收件与交付信息</span>
        <button
          type="button"
          className="copy-action-btn"
          onClick={onCopyReceiver}
        >
          {copiedAddr ? "已复制收件信息" : "复制收件信息"}
        </button>
      </div>

      {mode === "detail" ? (
        <dl className="order-info-list">
          <div>
            <dt>订单编号</dt>
            <dd>
              <CopyId id={order.id} />
            </dd>
          </div>
          <div>
            <dt>收货联系人</dt>
            <dd>{receiverContact}</dd>
          </div>
          <div>
            <dt>收货 / 自提地址</dt>
            <dd>{receiverAddress}</dd>
          </div>
          <div>
            <dt>交付方式</dt>
            <dd>{deliveryDisplayLabel(order.delivery)}</dd>
          </div>
          <div>
            <dt>订单总额</dt>
            <dd className="is-price">{price(order.amount)}</dd>
          </div>
        </dl>
      ) : (
        <div className="shipment-compact-info">
          <div>
            <span>收货联系人</span>
            <b>{receiverContact}</b>
          </div>
          <div>
            <span>详细地址</span>
            <b>{order.deliveryInfo?.address ?? "—"}</b>
          </div>
        </div>
      )}

      <div className="fulfillment-progress">
        <div>
          <span>商品发货进度</span>
          <b>
            {shipped.toLocaleString()} / {total.toLocaleString()} 件
          </b>
        </div>
        <svg
          className="fulfillment-progress-svg"
          viewBox="0 0 100 6"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <rect x="0" y="0" width="100" height="6" rx="3" fill="#ebeff5" />
          <rect
            x="0"
            y="0"
            width={total ? Math.min(100, (shipped / total) * 100) : 0}
            height="6"
            rx="3"
            fill="#ff5b0a"
          />
        </svg>
      </div>

      {mode === "detail" && (
        <>
          <div className="order-section-title">商品明细</div>
          <div className="order-line-list">
            {lines.map((line) => (
              <div key={line.id}>
                <span>
                  <b>{line.title}</b>
                  <small>
                    应发 {quantityToShip(line).toLocaleString()} · 已发{" "}
                    {line.shipped.toLocaleString()}
                    {(line.frozenUnshippedQty ?? 0) > 0 &&
                      ` · 待核实暂缓发货 ${line.frozenUnshippedQty} 件`}
                    {line.received > 0
                      ? ` · 已签收 ${line.received.toLocaleString()}`
                      : ""}
                  </small>
                </span>
                <b>{price(line.amount)}</b>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

export function OrderDrawerFooter({
  order,
  mode,
  canShip,
  busy,
  onModeChange,
  onConfirmShipment,
  onClose,
}: {
  order: Order;
  mode: DrawerMode;
  canShip: boolean;
  busy: boolean;
  onModeChange: (mode: DrawerMode) => void;
  onConfirmShipment: () => void;
  onClose: () => void;
}) {
  return (
    <div className="supplier-drawer-footer order-drawer-footer">
      {mode === "detail" ? (
        <>
          <button
            type="button"
            className="supplier-outline-button"
            onClick={onClose}
          >
            关闭
          </button>
          {isOrderAwaitingShipment(order) &&
            (order.delivery === "自提" ? (
              <button
                type="button"
                className="supplier-primary-button wide"
                disabled={!canShip || busy}
                onClick={onConfirmShipment}
              >
                {busy
                  ? "通知中…"
                  : canShip
                    ? "备妥通知自提"
                    : "无发货权限"}
              </button>
            ) : (
              <button
                type="button"
                className="supplier-primary-button wide"
                disabled={!canShip}
                onClick={() => onModeChange("ship")}
              >
                {canShip
                  ? isOrderPartiallyShipped(order)
                    ? "继续发货"
                    : "去发货"
                  : "无发货权限"}
              </button>
            ))}
        </>
      ) : (
        <>
          <button
            type="button"
            className="supplier-outline-button"
            disabled={busy}
            onClick={() => onModeChange("detail")}
          >
            返回详情
          </button>
          <button
            type="button"
            className="supplier-primary-button"
            disabled={!canShip || busy}
            onClick={onConfirmShipment}
          >
            {busy ? "提交中…" : "确认发货"}
          </button>
        </>
      )}
    </div>
  );
}
