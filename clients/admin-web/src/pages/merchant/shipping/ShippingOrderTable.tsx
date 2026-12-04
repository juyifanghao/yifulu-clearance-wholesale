import {
  isOrderAwaitingShipment,
  isOrderPartiallyShipped,
} from "../../../domain/orderModel";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { CopyId, EmptyState } from "../../../components/ui";
import type { Order, Product } from "../../../types";
import type { MerchantShipment } from "../api/merchantShippingApi";
import { SupplierTableSkeleton, price } from "../shared";
import {
  availableToShip,
  deliveryDisplayLabel,
  orderStatusTone,
  orderVisualProduct,
  quantityToShip,
  warehouseLines,
} from "./shippingHelpers";

export function ShippingOrderTable({
  loading,
  filtered,
  products,
  shipmentsByOrder,
  selected,
  selectedOrderId,
  canShip,
  canVerifyPickup,
  quickBusyOrderId,
  rowPickupCodes,
  stationBusy,
  hasMoreCursor,
  loadingMore,
  onToggleSelectAll,
  onToggleSelectOrder,
  onOpenDetail,
  onOpenShip,
  onQuickReadyPickup,
  onRowPickupCodeChange,
  onInlinePickupLookup,
  onExportSelected,
  onLoadMore,
}: {
  loading: boolean;
  filtered: Order[];
  products: Product[];
  shipmentsByOrder: Map<string, MerchantShipment[]>;
  selected: Set<string>;
  selectedOrderId: string | null;
  canShip: boolean;
  canVerifyPickup: boolean;
  quickBusyOrderId: string | null;
  rowPickupCodes: Record<string, string>;
  stationBusy: boolean;
  hasMoreCursor: boolean;
  loadingMore: boolean;
  onToggleSelectAll: (checked: boolean) => void;
  onToggleSelectOrder: (orderId: string) => void;
  onOpenDetail: (orderId: string) => void;
  onOpenShip: (orderId: string) => void;
  onQuickReadyPickup: (order: Order) => void;
  onRowPickupCodeChange: (shipmentId: string, code: string) => void;
  onInlinePickupLookup: (code: string, shipment: MerchantShipment) => void;
  onExportSelected: () => void;
  onLoadMore: () => void;
}) {
  return (
    <>
      {loading ? (
        <SupplierTableSkeleton rows={6} />
      ) : (
        <div className="supplier-table shipping-table">
          <div className="supplier-table-head">
            <label className="supplier-checkbox">
              <input
                type="checkbox"
                aria-label="全选订单"
                checked={
                  filtered.length > 0 &&
                  filtered.every((o) => selected.has(o.id))
                }
                onChange={(event) => onToggleSelectAll(event.target.checked)}
              />
              <i />
            </label>
            <span>订单与网点</span>
            <span>收货联系人</span>
            <span>商品与发货进度</span>
            <span>订单金额</span>
            <span>状态</span>
            <span>下单时间</span>
            <span>快捷操作</span>
          </div>
          {filtered.map((order) => {
            const lines = warehouseLines(order);
            const total = lines.reduce(
              (sum, line) => sum + quantityToShip(line),
              0,
            );
            const shipped = lines.reduce((sum, line) => sum + line.shipped, 0);
            const orderShips = shipmentsByOrder.get(order.id) ?? [];
            const readyPickupShipment = orderShips.find(
              (s) => s.method === "PICKUP" && s.state === "READY",
            );
            const hasReadyPickup = Boolean(readyPickupShipment);
            return (
              <div
                className={`supplier-table-row ${
                  selectedOrderId === order.id ? "is-selected" : ""
                }`}
                key={order.id}
                onClick={() => onOpenDetail(order.id)}
              >
                <label
                  className="supplier-checkbox"
                  onClick={(event) => event.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(order.id)}
                    onChange={() => onToggleSelectOrder(order.id)}
                    aria-label={`选择订单${order.id}`}
                  />
                  <i />
                </label>
                <span className="shipping-order-id">
                  <CopyId id={order.id} />
                  <small>
                    {deliveryDisplayLabel(order.delivery)}
                    {order.deliveryInfo?.pickupPointName
                      ? ` · ${order.deliveryInfo.pickupPointName}`
                      : order.warehouse
                        ? ` · ${order.warehouse}`
                        : ""}
                  </small>
                </span>
                <span className="shipping-buyer">{order.buyer}</span>
                <span className="shipping-product">
                  <MerchantProductVisual
                    product={orderVisualProduct(order, products)}
                  />
                  <span>
                    <b>{lines[0]?.title ?? order.item}</b>
                    <small>
                      应发 {total.toLocaleString()} · 已发{" "}
                      {shipped.toLocaleString()}
                    </small>
                  </span>
                </span>
                <span className="shipping-amount">{price(order.amount)}</span>
                <span>
                  <i
                    className={`supplier-status-pill tone-${orderStatusTone(
                      order,
                      hasReadyPickup,
                    )}`}
                  >
                    {hasReadyPickup ? "待自提" : order.status}
                  </i>
                </span>
                <span>{order.createdAt}</span>
                <span
                  className="shipping-row-actions"
                  onClick={(event) => event.stopPropagation()}
                >
                  {isOrderAwaitingShipment(order) &&
                  lines.some((line) => availableToShip(line) > 0) ? (
                    order.delivery === "自提" && !readyPickupShipment ? (
                      <button
                        type="button"
                        className="is-primary"
                        disabled={!canShip || quickBusyOrderId === order.id}
                        onClick={() => onQuickReadyPickup(order)}
                      >
                        {quickBusyOrderId === order.id
                          ? "通知中…"
                          : "备妥通知自提"}
                      </button>
                    ) : order.delivery === "物流" ? (
                      <button
                        type="button"
                        className="is-primary"
                        onClick={() => onOpenShip(order.id)}
                      >
                        {isOrderPartiallyShipped(order) ? "继续发货" : "去发货"}
                      </button>
                    ) : null
                  ) : null}
                  {readyPickupShipment ? (
                    <div className="inline-pickup-verify">
                      <input
                        value={rowPickupCodes[readyPickupShipment.id] ?? ""}
                        onChange={(e) =>
                          onRowPickupCodeChange(
                            readyPickupShipment.id,
                            e.target.value,
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            onInlinePickupLookup(
                              rowPickupCodes[readyPickupShipment.id] ?? "",
                              readyPickupShipment,
                            );
                          }
                        }}
                        placeholder="提货码"
                        aria-label="列表快捷提货码输入"
                      />
                      <button
                        type="button"
                        className="is-primary"
                        disabled={!canVerifyPickup || stationBusy}
                        onClick={() =>
                          onInlinePickupLookup(
                            rowPickupCodes[readyPickupShipment.id] ?? "",
                            readyPickupShipment,
                          )
                        }
                      >
                        核对交付数量
                      </button>
                    </div>
                  ) : (
                    !isOrderAwaitingShipment(order) && (
                      <button
                        type="button"
                        onClick={() => onOpenDetail(order.id)}
                      >
                        查看详情
                      </button>
                    )
                  )}
                </span>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <EmptyState
              title="当前没有匹配订单"
              desc="切换状态标签或调整筛选条件后再试"
            />
          )}
        </div>
      )}
      <div className="supplier-table-footer shipping-footer">
        <div>
          <span>已选 {selected.size} 单</span>
          {selected.size > 0 && (
            <button type="button" onClick={onExportSelected}>
              导出已选订单
            </button>
          )}
        </div>
        <div>
          <span>共 {filtered.length} 条</span>
          {hasMoreCursor && (
            <button
              type="button"
              className="is-primary"
              disabled={loadingMore}
              onClick={onLoadMore}
            >
              {loadingMore ? "加载中…" : "加载更多"}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
