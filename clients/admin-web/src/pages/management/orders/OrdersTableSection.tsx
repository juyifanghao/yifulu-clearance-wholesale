import { ProductThumb } from "../../../components/ProductThumb";
import {
  Avatar,
  CopyId,
  EmptyState,
  Icon,
  StatusBadge,
  modeLabel,
  money,
} from "../../../components/ui";
import {
  PLATFORM_ORDER_TABS,
  PLATFORM_ORDER_TAB_LABELS,
  type PlatformOrderTab,
} from "../../../domain/orderModel";
import type { Order, Product } from "../../../types";

export interface OrdersTableSectionProps {
  visible: Order[];
  tab: PlatformOrderTab;
  tabCounts: Record<PlatformOrderTab, number>;
  hasMoreOrders: boolean;
  loadingMoreOrders: boolean;
  resolveThumbProduct: (order: Order) => Product;
  onTabChange: (tab: PlatformOrderTab) => void;
  onOpenDetail: (order: Order) => void;
  onLoadMoreOrders?: () => void;
}

/** 订单页状态页签与无状态订单数据表格子组件 */
export function OrdersTableSection({
  visible,
  tab,
  tabCounts,
  hasMoreOrders,
  loadingMoreOrders,
  resolveThumbProduct,
  onTabChange,
  onOpenDetail,
  onLoadMoreOrders,
}: OrdersTableSectionProps) {
  return (
    <div className="table-card">
      <div className="table-tabs large-tabs">
        {PLATFORM_ORDER_TABS.map((item) => (
          <button
            type="button"
            key={item}
            className={tab === item ? "active" : ""}
            onClick={() => onTabChange(item)}
          >
            {PLATFORM_ORDER_TAB_LABELS[item]}
            <em>{tabCounts[item]}</em>
          </button>
        ))}
      </div>
      <div className="data-table orders-table">
        <div className="data-thead">
          <span>订单信息</span>
          <span>收货买家</span>
          <span>商品明细</span>
          <span>订单金额</span>
          <span>配送方式</span>
          <span>状态</span>
          <span>下单时间</span>
          <span>操作</span>
        </div>
        {visible.map((order) => {
          const thumbProduct = resolveThumbProduct(order);
          return (
            <div className="data-tr" key={order.id}>
              <span>
                <CopyId id={order.id} />
                <small>
                  {modeLabel[order.mode]} · {order.merchant}
                </small>
              </span>
              <span className="buyer-cell">
                <Avatar text={order.buyer} />
                <span>
                  <b>{order.buyer}</b>
                  {order.deliveryInfo?.address &&
                    order.deliveryInfo.address !== "—" && (
                      <small className="muted-text">
                        {order.deliveryInfo.address}
                      </small>
                    )}
                </span>
              </span>
              <span className="product-info-cell">
                <ProductThumb product={thumbProduct} />
                <span>
                  <b>{order.item}</b>
                  {order.lines && order.lines.length > 1 && (
                    <small>共 {order.lines.length} 项商品</small>
                  )}
                </span>
              </span>
              <span>
                <strong className="price-text">{money(order.amount)}</strong>
              </span>
              <span>
                <span className="delivery-tag">
                  <Icon
                    name={order.delivery === "自提" ? "shop" : "truck"}
                    size={14}
                  />
                  {order.delivery === "自提" ? "到店自提" : "快递发货"}
                </span>
                {order.deliveryInfo?.pickupPointName && (
                  <small className="muted-text">
                    {order.deliveryInfo.pickupPointName}
                  </small>
                )}
              </span>
              <span>
                <StatusBadge status={order.status} />
              </span>
              <span className="muted-text">{order.createdAt}</span>
              <span className="row-actions">
                <button
                  type="button"
                  className="link-button"
                  onClick={() => onOpenDetail(order)}
                >
                  查看详情
                </button>
              </span>
            </div>
          );
        })}
      </div>
      {visible.length === 0 && (
        <EmptyState title="没有匹配订单" desc="换个状态标签或关键词试试" />
      )}
      {hasMoreOrders && onLoadMoreOrders && (
        <div className="table-load-more-bar">
          <button
            type="button"
            className="btn btn-secondary btn-xs"
            disabled={loadingMoreOrders}
            onClick={onLoadMoreOrders}
          >
            {loadingMoreOrders ? "正在加载…" : "加载更多订单"}
          </button>
        </div>
      )}
    </div>
  );
}
