import {
  resolveDashboardOrderVisualProduct,
  type MerchantStockAlertState,
} from "../../../domain/merchantStockAlert";
import { getOrderStatusTone, isOrderToShip } from "../../../domain/orderModel";
import { MerchantProductVisual } from "../../../components/MerchantProductVisual";
import { CopyId, EmptyState, Icon } from "../../../components/ui";
import type { Order, Product, Quote, Section } from "../../../types";
import { price } from "../shared";

export interface MerchantDashboardBottomPanelsProps {
  products: Product[];
  orders: Order[];
  pendingQuotes: Quote[];
  pendingQuoteCount: number;
  stockAlert: MerchantStockAlertState;
  canOrders: boolean;
  canQuotes: boolean;
  canInventory: boolean;
  loadingMoreProducts: boolean;
  onLoadMoreProducts?: () => void;
  onNavigate: (section: Section) => void;
}

/** 商家经营看板底部三栏面板：最近订单、待处理询价与库存预警。 */
export function MerchantDashboardBottomPanels({
  products,
  orders,
  pendingQuotes,
  pendingQuoteCount,
  stockAlert,
  canOrders,
  canQuotes,
  canInventory,
  loadingMoreProducts,
  onLoadMoreProducts,
  onNavigate,
}: MerchantDashboardBottomPanelsProps) {
  return (
    <div className="dashboard-bottom-grid">
      <section className="supplier-dashboard-panel recent-orders-panel">
        <div className="dashboard-panel-head">
          <h2>最近订单</h2>
          <button
            type="button"
            disabled={!canOrders}
            title={canOrders ? undefined : "当前岗位无订单访问权限"}
            onClick={() => onNavigate("orders")}
          >
            全部订单 <Icon name="chevron" size={14} />
          </button>
        </div>
        <div className="dashboard-mini-table">
          <div className="dashboard-mini-head">
            <span>订单编号</span>
            <span>商品信息</span>
            <span>金额</span>
            <span>状态</span>
            <span>操作</span>
          </div>
          {orders.slice(0, 5).map((order) => (
            <div className="dashboard-mini-row" key={order.id}>
              <span>
                <CopyId id={order.id} />
              </span>
              <span>
                <MerchantProductVisual
                  product={resolveDashboardOrderVisualProduct(order, products)}
                />
                <span>
                  <b>{order.item}</b>
                  <small>{order.buyer}</small>
                </span>
              </span>
              <b>{price(order.amount)}</b>
              <span>
                <i
                  className={`supplier-status-pill tone-${getOrderStatusTone(order)}`}
                >
                  {order.status}
                </i>
              </span>
              <button
                type="button"
                disabled={!canOrders}
                onClick={() => onNavigate("orders")}
              >
                {isOrderToShip(order) ? "去发货" : "查看"}
              </button>
            </div>
          ))}
          {orders.length === 0 && (
            <EmptyState
              title={canOrders ? "暂无订单" : "无订单读取权限"}
              desc={
                canOrders
                  ? "订单生成后会展示在这里"
                  : "当前岗位未授权读取订单列表"
              }
            />
          )}
        </div>
      </section>
      <section className="supplier-dashboard-panel dashboard-quotes-panel">
        <div className="dashboard-panel-head">
          <h2>
            待处理询价 <em>({pendingQuoteCount})</em>
          </h2>
          <button
            type="button"
            disabled={!canQuotes}
            title={canQuotes ? undefined : "当前岗位无询盘访问权限"}
            onClick={() => onNavigate("quotes")}
          >
            全部询盘 <Icon name="chevron" size={14} />
          </button>
        </div>
        <div className="dashboard-quote-list">
          {pendingQuotes.slice(0, 4).map((quote) => (
            <button
              type="button"
              key={quote.id}
              disabled={!canQuotes}
              onClick={() => onNavigate("quotes")}
            >
              <span>
                <b>{quote.product}</b>
                <small>{quote.buyer}</small>
              </span>
              <span>
                <small>截止</small>
                <b>{quote.expires}</b>
              </span>
              <em>去报价</em>
            </button>
          ))}
          {pendingQuotes.length === 0 && (
            <EmptyState
              title={canQuotes ? "暂无待处理询价" : "无询盘读取权限"}
              desc={
                canQuotes
                  ? "新的客户询价会显示在这里"
                  : "当前岗位未授权读取客户询盘"
              }
            />
          )}
        </div>
      </section>
      <section className="supplier-dashboard-panel stock-alert-panel">
        <div className="dashboard-panel-head">
          <h2>库存预警 ({stockAlert.headerCount})</h2>
          <button
            type="button"
            disabled={!canInventory}
            title={canInventory ? undefined : "当前岗位无库存访问权限"}
            onClick={() => onNavigate("inventory")}
          >
            库存明细 <Icon name="chevron" size={14} />
          </button>
        </div>
        <div className="dashboard-stock-list">
          {stockAlert.items.map((product) => (
            <button
              type="button"
              key={product.id}
              disabled={!canInventory}
              onClick={() => onNavigate("inventory")}
            >
              <MerchantProductVisual product={product} />
              <span>
                <b>{product.title}</b>
                <small>
                  当前可售 <em>{product.stock.toLocaleString()}</em>{" "}
                  {product.unit ?? "件"}
                </small>
              </span>
              <strong>补货</strong>
            </button>
          ))}
          {stockAlert.kind === "list" && stockAlert.desc && (
            <div className="dashboard-stock-more">
              <small>{stockAlert.desc}</small>
              {stockAlert.primaryAction === "load_more" && onLoadMoreProducts && (
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  disabled={loadingMoreProducts}
                  onClick={onLoadMoreProducts}
                >
                  {loadingMoreProducts ? "正在加载…" : "立即加载更多商品"}
                </button>
              )}
            </div>
          )}
          {stockAlert.kind !== "list" && stockAlert.primaryAction === null && (
            <EmptyState title={stockAlert.title} desc={stockAlert.desc} />
          )}
          {stockAlert.kind !== "list" && stockAlert.primaryAction !== null && (
            <div className="empty-state">
              <div className="empty-illustration">
                <Icon name="box" size={28} strokeWidth={1.5} />
              </div>
              <b>{stockAlert.title}</b>
              <span>{stockAlert.desc}</span>
              {stockAlert.primaryAction === "load_more" && onLoadMoreProducts ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  disabled={loadingMoreProducts}
                  onClick={onLoadMoreProducts}
                >
                  {loadingMoreProducts ? "正在加载…" : "立即加载更多商品"}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => onNavigate("inventory")}
                >
                  前往库存明细
                </button>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
