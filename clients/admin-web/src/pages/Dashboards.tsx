import type { Merchant, Order, Product, Quote, Section } from "../types";
import {
  Avatar,
  EmptyState,
  Icon,
  PageTitle,
  Panel,
  StatCard,
  StatusBadge,
  TrendChart,
  compactMoney,
  money,
} from "../components/ui";

export function PlatformDashboard({
  products,
  orders,
  merchants,
  onNavigate,
}: {
  products: Product[];
  orders: Order[];
  merchants: Merchant[];
  onNavigate: (section: Section) => void;
}) {
  const pendingMerchants = merchants.filter(
    (item) => item.status === "PENDING",
  );
  const pendingProducts = products.filter(
    (item) => item.status === "PENDING_REVIEW",
  );
  const paidOrders = orders.filter((item) => item.status !== "待付款");
  const paidAmount = paidOrders.reduce((sum, item) => sum + item.amount, 0);
  return (
    <div className="dashboard-page">
      <PageTitle
        eyebrow="PLATFORM OVERVIEW"
        title="经营概览"
        desc="今天是 2026 年 11 月 16 日，平台有 4 项待处理事项。"
        action={
          <button
            className="btn btn-primary"
            onClick={() => onNavigate("merchants")}
          >
            <Icon name="users" size={16} />
            查看待办
          </button>
        }
      />
      <div className="stat-grid">
        <StatCard
          label="成交额"
          value={money(paidAmount)}
          icon="chart"
          tone="blue"
          onClick={() => onNavigate("orders")}
        />
        <StatCard
          label="支付订单"
          value={String(paidOrders.length)}
          icon="clipboard"
          tone="purple"
          onClick={() => onNavigate("orders")}
        />
        <StatCard
          label="待审核商家"
          value={String(pendingMerchants.length).padStart(2, "0")}
          icon="shop"
          tone="orange"
          onClick={() => onNavigate("merchants")}
        />
        <StatCard
          label="待审核商品"
          value={String(pendingProducts.length).padStart(2, "0")}
          icon="box"
          tone="green"
          onClick={() => onNavigate("clearance")}
        />
      </div>
      <div className="dashboard-grid">
        <Panel
          title="成交趋势"
          action={
            <div className="segmented">
              <button className="selected">近 7 天</button>
              <button>近 30 天</button>
            </div>
          }
        >
          <div className="chart-summary">
            <div>
              <span>成交金额</span>
              <strong>¥342,860</strong>
              <em>↑ 15.2%</em>
            </div>
            <div>
              <span>成交订单</span>
              <strong>486</strong>
              <em>↑ 8.6%</em>
            </div>
          </div>
          <TrendChart />
        </Panel>
        <Panel
          title="待处理事项"
          action={
            <button
              className="link-button"
              onClick={() => onNavigate("merchants")}
            >
              全部处理 <Icon name="arrow" size={14} />
            </button>
          }
        >
          <div className="todo-list">
            <button onClick={() => onNavigate("merchants")}>
              <span className="todo-icon todo-orange">
                <Icon name="shop" size={17} />
              </span>
              <span>
                <b>商家入驻审核</b>
                <small>{pendingMerchants.length} 家商家等待审核</small>
              </span>
              <strong>{pendingMerchants.length}</strong>
              <Icon name="chevron" size={15} />
            </button>
            <button onClick={() => onNavigate("clearance")}>
              <span className="todo-icon todo-blue">
                <Icon name="box" size={17} />
              </span>
              <span>
                <b>商品发布审核</b>
                <small>{pendingProducts.length} 个商品等待审核</small>
              </span>
              <strong>{pendingProducts.length}</strong>
              <Icon name="chevron" size={15} />
            </button>
            <button onClick={() => onNavigate("aftersales")}>
              <span className="todo-icon todo-red">
                <Icon name="shield" size={17} />
              </span>
              <span>
                <b>售后纠纷处理</b>
                <small>3 个订单需要平台介入</small>
              </span>
              <strong>3</strong>
              <Icon name="chevron" size={15} />
            </button>
            <button onClick={() => onNavigate("orders")}>
              <span className="todo-icon todo-green">
                <Icon name="truck" size={17} />
              </span>
              <span>
                <b>交易异常</b>
                <small>2 笔订单支付状态待确认</small>
              </span>
              <strong>2</strong>
              <Icon name="chevron" size={15} />
            </button>
          </div>
        </Panel>
      </div>
      <div className="dashboard-grid bottom-grid">
        <Panel
          title="最新订单"
          action={
            <button
              className="link-button"
              onClick={() => onNavigate("orders")}
            >
              查看全部 <Icon name="arrow" size={14} />
            </button>
          }
        >
          <OrderMiniTable orders={orders.slice(0, 4)} />
        </Panel>
        <Panel
          title="平台商品概况"
          action={
            <button
              className="link-button"
              onClick={() => onNavigate("products")}
            >
              商品管理 <Icon name="arrow" size={14} />
            </button>
          }
        >
          <div className="mini-bars">
            <div className="bar-row">
              <span>企业清仓</span>
              <div>
                <i style={{ width: "72%" }} />
              </div>
              <b>86 个</b>
            </div>
            <div className="bar-row">
              <span>批发市场</span>
              <div>
                <i className="bar-purple" style={{ width: "88%" }} />
              </div>
              <b>142 个</b>
            </div>
            <div className="bar-row">
              <span>待审核</span>
              <div>
                <i className="bar-orange" style={{ width: "18%" }} />
              </div>
              <b>{pendingProducts.length} 个</b>
            </div>
            <div className="bar-row">
              <span>已下架</span>
              <div>
                <i className="bar-red" style={{ width: "12%" }} />
              </div>
              <b>12 个</b>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}

export function MerchantDashboard({
  products,
  orders,
  quotes,
  merchantId = "m-001",
  merchantName = "华东商用设备仓",
  onNavigate,
}: {
  products: Product[];
  orders: Order[];
  quotes: Quote[];
  merchantId?: string;
  merchantName?: string;
  onNavigate: (section: Section) => void;
}) {
  const merchantProducts = products.filter(
    (item) => item.merchantId === merchantId,
  );
  const merchantOrders = orders.filter(
    (item) => item.merchant === merchantName,
  );
  const pendingQuotes = quotes.filter((item) => item.status === "待回复");
  const paidOrders = merchantOrders.filter((item) => item.status !== "待付款");
  const paidAmount = paidOrders.reduce((sum, item) => sum + item.amount, 0);
  const pendingShipments = merchantOrders.filter(
    (item) => item.status === "待发货",
  ).length;
  const lowStock = merchantProducts.filter((item) => item.stock < 10).length;
  return (
    <div className="dashboard-page">
      <PageTitle
        eyebrow="MERCHANT WORKSPACE"
        title={`早上好，${merchantName}`}
        desc="这是你的经营概览，先处理最紧急的订单吧。"
        action={
          <button
            className="btn btn-primary"
            onClick={() => onNavigate("clearance")}
          >
            <Icon name="plus" size={16} />
            发布商品
          </button>
        }
      />
      <div className="stat-grid">
        <StatCard
          label="成交额"
          value={money(paidAmount)}
          icon="chart"
          tone="blue"
          onClick={() => onNavigate("orders")}
        />
        <StatCard
          label="支付订单"
          value={String(paidOrders.length)}
          icon="clipboard"
          tone="purple"
          onClick={() => onNavigate("orders")}
        />
        <StatCard
          label="待发货"
          value={String(pendingShipments)}
          icon="truck"
          tone="orange"
          onClick={() => onNavigate("orders")}
        />
        <StatCard
          label="库存预警"
          value={String(lowStock).padStart(2, "0")}
          icon="box"
          tone="red"
          onClick={() => onNavigate("inventory")}
        />
      </div>
      <div className="dashboard-grid">
        <Panel
          title="销售趋势"
          action={
            <div className="segmented">
              <button className="selected">近 7 天</button>
              <button>近 30 天</button>
            </div>
          }
        >
          <div className="chart-summary">
            <div>
              <span>销售额</span>
              <strong>¥172,630</strong>
              <em>↑ 12.4%</em>
            </div>
            <div>
              <span>订单数</span>
              <strong>238</strong>
              <em>↑ 9.1%</em>
            </div>
          </div>
          <TrendChart color="#2f6df6" />
        </Panel>
        <Panel
          title="待办事项"
          action={
            <button
              className="link-button"
              onClick={() => onNavigate("orders")}
            >
              去处理 <Icon name="arrow" size={14} />
            </button>
          }
        >
          <div className="todo-list">
            <button onClick={() => onNavigate("orders")}>
              <span className="todo-icon todo-orange">
                <Icon name="truck" size={17} />
              </span>
              <span>
                <b>待发货订单</b>
                <small>有 12 笔订单等待发货</small>
              </span>
              <strong>12</strong>
              <Icon name="chevron" size={15} />
            </button>
            <button onClick={() => onNavigate("quotes")}>
              <span className="todo-icon todo-blue">
                <Icon name="clipboard" size={17} />
              </span>
              <span>
                <b>询价待回复</b>
                <small>{pendingQuotes.length} 个买家正在等你的报价</small>
              </span>
              <strong>{pendingQuotes.length}</strong>
              <Icon name="chevron" size={15} />
            </button>
            <button onClick={() => onNavigate("aftersales")}>
              <span className="todo-icon todo-red">
                <Icon name="shield" size={17} />
              </span>
              <span>
                <b>售后待处理</b>
                <small>2 个订单需要处理</small>
              </span>
              <strong>2</strong>
              <Icon name="chevron" size={15} />
            </button>
            <button onClick={() => onNavigate("inventory")}>
              <span className="todo-icon todo-purple">
                <Icon name="box" size={17} />
              </span>
              <span>
                <b>库存预警</b>
                <small>8 个 SKU 库存低于安全线</small>
              </span>
              <strong>8</strong>
              <Icon name="chevron" size={15} />
            </button>
          </div>
        </Panel>
      </div>
      <div className="dashboard-grid bottom-grid">
        <Panel
          title="商品表现"
          action={
            <button
              className="link-button"
              onClick={() => onNavigate("products")}
            >
              管理商品 <Icon name="arrow" size={14} />
            </button>
          }
        >
          <div className="product-performance">
            <div className="performance-head">
              <span>商品</span>
              <span>销量</span>
              <span>成交额</span>
            </div>
            {merchantProducts.slice(0, 4).map((product) => (
              <div className="performance-row" key={product.id}>
                <div className="product-cell">
                  <div className={`product-thumb thumb-${product.accent}`}>
                    {product.cover}
                  </div>
                  <span>{product.title}</span>
                </div>
                <b>{product.sold}</b>
                <strong>{compactMoney(product.sold * product.price)}</strong>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="快捷操作">
          <div className="quick-actions">
            <button onClick={() => onNavigate("clearance")}>
              <span className="quick-icon quick-blue">
                <Icon name="box" size={19} />
              </span>
              <b>发布清仓商品</b>
              <small>尾货、闲置设备</small>
            </button>
            <button onClick={() => onNavigate("wholesale")}>
              <span className="quick-icon quick-purple">
                <Icon name="box" size={19} />
              </span>
              <b>发布批发商品</b>
              <small>设置 SKU 和阶梯价</small>
            </button>
            <button onClick={() => onNavigate("orders")}>
              <span className="quick-icon quick-orange">
                <Icon name="truck" size={19} />
              </span>
              <b>处理订单</b>
              <small>发货或安排自提</small>
            </button>
            <button onClick={() => onNavigate("quotes")}>
              <span className="quick-icon quick-green">
                <Icon name="clipboard" size={19} />
              </span>
              <b>回复询价</b>
              <small>给买家一个好报价</small>
            </button>
          </div>
        </Panel>
      </div>
    </div>
  );
}

export function OrderMiniTable({ orders }: { orders: Order[] }) {
  return (
    <div className="mini-order-table">
      <div className="table-head">
        <span>订单号</span>
        <span>买家</span>
        <span>金额</span>
        <span>状态</span>
      </div>
      {orders.map((order) => (
        <div className="table-row" key={order.id}>
          <b>{order.id.slice(-8)}</b>
          <span>{order.buyer}</span>
          <strong>{money(order.amount)}</strong>
          <StatusBadge status={order.status} />
        </div>
      ))}
    </div>
  );
}
