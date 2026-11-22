import { useEffect, useState, type FormEvent } from "react";
import { api } from "../services/api";
import type {
  AfterSalesItem,
  LiveUser,
  Merchant,
  Order,
  Product,
  Quote,
  ShopInfo,
  ToastMessage,
} from "../types";
import {
  Avatar,
  EmptyState,
  Icon,
  PageTitle,
  Panel,
  StatusBadge,
  compactMoney,
  modeLabel,
  money,
} from "../components/ui";
import { ProductThumb } from "../components/ProductThumb";

const exportOrderRows = (orders: Order[]) => {
  const rows = [
    ["订单号", "所属商家", "买家", "板块", "商品", "金额", "交付方式", "状态", "下单时间"],
    ...orders.map((order) => [
      order.id,
      order.merchant,
      order.buyer,
      modeLabel[order.mode],
      order.item,
      String(order.amount),
      order.delivery,
      order.status,
      order.createdAt,
    ]),
  ];
  const csv = rows
    .map((row) =>
      row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `订单列表-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
};

export function OrdersPage({
  orders,
  isPlatform,
}: {
  orders: Order[];
  isPlatform: boolean;
  merchantName?: string;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部订单");
  const [query, setQuery] = useState("");
  const [scene, setScene] = useState("全部场景");
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const tabs = ["全部订单", "待付款", "待发货", "配送中", "售后中", "已完成"];
  const visible = orders.filter(
    (order) =>
      (tab === "全部订单" || order.status === tab) &&
      (scene === "全部场景" || modeLabel[order.mode] === scene) &&
      (!query ||
        `${order.id}${order.buyer}${order.merchant}${order.item}`.includes(
          query,
        )),
  );
  const pendingShipments = orders.filter(
    (order) => order.status === "待发货",
  ).length;
  const afterSales = orders.filter((order) => order.status === "售后中").length;
  const paidAmount = orders
    .filter((order) => order.status !== "待付款")
    .reduce((sum, order) => sum + order.amount, 0);
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="TRADE ORDERS"
        title={isPlatform ? "订单监管" : "交易订单"}
        desc={
          isPlatform
            ? "查看全平台交易状态，履约发货由所属商家独立执行。"
            : "跟进订单、发货和自提核销。"
        }
        action={
          <button
            className="btn btn-secondary"
            disabled={visible.length === 0}
            title={visible.length === 0 ? "当前没有可导出的订单" : undefined}
            onClick={() => exportOrderRows(visible)}
          >
            <Icon name="download" size={16} />
            导出订单
          </button>
        }
      />
      <div className="order-summary">
        <div>
          <span>订单总数</span>
          <b>{orders.length}</b>
          <em>已载入</em>
        </div>
        <div>
          <span>待发货</span>
          <b>{pendingShipments}</b>
          <em className="warn">需要关注</em>
        </div>
        <div>
          <span>售后中</span>
          <b>{afterSales}</b>
          <em className="danger">请及时跟进</em>
        </div>
        <div>
          <span>成交额</span>
          <b>{money(paidAmount)}</b>
          <em>按当前数据</em>
        </div>
      </div>
      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索订单号、商家、买家或商品"
          />
        </div>
        <select value={scene} onChange={(e) => setScene(e.target.value)}>
          <option>全部场景</option>
          <option>企业清仓</option>
          <option>批发市场</option>
        </select>
        <button
          className="btn btn-light"
          disabled
          title="按时间区间筛选将在后续步骤提供"
        >
          <Icon name="calendar" size={16} />近 30 天
        </button>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {tabs.map((item) => (
            <button
              key={item}
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
            >
              {item}
              <em>
                {item === "全部订单"
                  ? visible.length
                  : orders.filter((order) => order.status === item).length}
              </em>
            </button>
          ))}
        </div>
        <div className="data-table orders-table">
          <div className="data-thead">
            <span>订单信息</span>
            <span>买家</span>
            <span>商品</span>
            <span>订单金额</span>
            <span>交付方式</span>
            <span>状态</span>
            <span>下单时间</span>
            <span>操作</span>
          </div>
          {visible.map((order) => (
            <div className="data-tr" key={order.id}>
              <span>
                <b>{order.id}</b>
                <small>
                  {modeLabel[order.mode]} · {order.merchant}
                </small>
              </span>
              <span className="buyer-cell">
                <Avatar text={order.buyer} />
                {order.buyer}
              </span>
              <span className="order-item-cell">{order.item}</span>
              <span>
                <strong className="price-text">{money(order.amount)}</strong>
              </span>
              <span>
                <span className="delivery-tag">
                  <Icon
                    name={order.delivery === "自提" ? "shop" : "truck"}
                    size={14}
                  />
                  {order.delivery}
                </span>
              </span>
              <span>
                <StatusBadge status={order.status} />
              </span>
              <span className="muted-text">{order.createdAt}</span>
              <span className="row-actions">
                <button
                  className="link-button"
                  onClick={() => setDetailOrder(order)}
                >
                  查看详情
                </button>
                {order.status === "待发货" && (
                  <button
                    className="link-button"
                    disabled
                    title="平台仅监管订单履约，实际发货由所属商家在商家工作台执行"
                  >
                    去发货
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
        {visible.length === 0 && (
          <EmptyState title="没有匹配订单" desc="换个状态或关键词试试" />
        )}
      </div>
      {detailOrder && (
        <div className="modal-backdrop" onClick={() => setDetailOrder(null)}>
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">ORDER DETAIL</span>
                <h2>订单详情 · {detailOrder.id}</h2>
              </div>
              <button
                className="icon-button"
                onClick={() => setDetailOrder(null)}
                aria-label="关闭订单详情"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <div className="editor-body detail-modal-body">
              <dl className="detail-kv-grid">
                <div>
                  <dt>订单编号</dt>
                  <dd>{detailOrder.id}</dd>
                </div>
                <div>
                  <dt>所属商家</dt>
                  <dd>{detailOrder.merchant}</dd>
                </div>
                <div>
                  <dt>买家标识</dt>
                  <dd>{detailOrder.buyer}</dd>
                </div>
                <div>
                  <dt>交易板块</dt>
                  <dd>{modeLabel[detailOrder.mode]}</dd>
                </div>
                <div>
                  <dt>订单状态</dt>
                  <dd>
                    <StatusBadge status={detailOrder.status} />
                  </dd>
                </div>
                <div>
                  <dt>支付状态</dt>
                  <dd>{detailOrder.paymentState || "—"}</dd>
                </div>
                <div>
                  <dt>订单总额</dt>
                  <dd>{money(detailOrder.amount)}</dd>
                </div>
                <div>
                  <dt>交付方式</dt>
                  <dd>{detailOrder.delivery}</dd>
                </div>
                <div>
                  <dt>收货人 / 电话</dt>
                  <dd>
                    {detailOrder.deliveryInfo?.receiver || "—"} ·{" "}
                    {detailOrder.deliveryInfo?.phone || "—"}
                  </dd>
                </div>
                <div>
                  <dt>收货或自提地址</dt>
                  <dd>{detailOrder.deliveryInfo?.address || "—"}</dd>
                </div>
                <div className="full">
                  <dt>商品明细</dt>
                  <dd>
                    {detailOrder.lines?.length
                      ? detailOrder.lines
                          .map(
                            (line) =>
                              `${line.title} × ${line.quantity}（已发 ${line.shipped} / 已收 ${line.received}，${money(line.amount)}）`,
                          )
                          .join("；")
                      : detailOrder.item}
                  </dd>
                </div>
              </dl>
            </div>
            <div className="modal-footer">
              <span />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDetailOrder(null)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function MerchantsPage({
  merchants,
}: {
  merchants: Merchant[];
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部商家");
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("全部类目");
  const [detailMerchant, setDetailMerchant] = useState<Merchant | null>(null);
  const categories = Array.from(
    new Set(
      merchants
        .flatMap((merchant) => merchant.category.split(" / "))
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
  const visible = merchants.filter(
    (merchant) =>
      (tab === "全部商家" ||
        (tab === "待审核" && merchant.status === "PENDING") ||
        (tab === "经营中" && merchant.status === "ACTIVE") ||
        (tab === "已暂停" && merchant.status === "SUSPENDED")) &&
      (categoryFilter === "全部类目" ||
        merchant.category.includes(categoryFilter)) &&
      (!query ||
        `${merchant.name}${merchant.owner}${merchant.category}`.includes(
          query,
        )),
  );
  const active = merchants.filter((m) => m.status === "ACTIVE").length;
  const pending = merchants.filter((m) => m.status === "PENDING").length;
  const suspended = merchants.filter((m) => m.status === "SUSPENDED").length;
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="MERCHANTS"
        title="商家与店铺"
        desc="查看商家主体与经营状态；准入审核弹窗（含收款主体与卖家类型）将在后续步骤提供。"
        action={
          <button
            className="btn btn-primary"
            onClick={() => setTab("待审核")}
          >
            <Icon name="filter" size={16} />
            筛选待审核（{pending}）
          </button>
        }
      />
      <div className="merchant-kpis">
        <div>
          <span>商家总数</span>
          <b>{merchants.length}</b>
          <small>按当前数据统计</small>
        </div>
        <div>
          <span>经营中</span>
          <b>{active}</b>
          <small>
            占比{" "}
            <em>
              {merchants.length
                ? `${((active / merchants.length) * 100).toFixed(1)}%`
                : "0%"}
            </em>
          </small>
        </div>
        <div>
          <span>待审核</span>
          <b>{pending}</b>
          <small className="warn-text">需要处理</small>
        </div>
        <div>
          <span>已暂停</span>
          <b>{suspended}</b>
          <small className="danger-text">请关注</small>
        </div>
      </div>
      <div className="filter-bar">
        <div className="filter-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索商家名称、负责人或类目"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
        >
          <option>全部类目</option>
          {categories.map((cat) => (
            <option key={cat}>{cat}</option>
          ))}
        </select>
        <button
          className="btn btn-light"
          disabled
          title="输入关键词或选择类目即可实时过滤"
        >
          <Icon name="filter" size={16} />
          高级筛选
        </button>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {["全部商家", "待审核", "经营中", "已暂停"].map((item) => (
            <button
              key={item}
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
            >
              {item}
              <em>
                {item === "全部商家"
                  ? merchants.length
                  : item === "待审核"
                    ? pending
                    : item === "经营中"
                      ? active
                      : suspended}
              </em>
            </button>
          ))}
        </div>
        <div className="data-table merchants-table">
          <div className="data-thead">
            <span>商家</span>
            <span>负责人</span>
            <span>经营类目</span>
            <span>商品数</span>
            <span>成交额</span>
            <span>状态</span>
            <span>入驻时间</span>
            <span>操作</span>
          </div>
          {visible.map((merchant) => (
            <div className="data-tr" key={merchant.id}>
              <span className="merchant-cell">
                <Avatar text={merchant.logo} />
                <span>
                  <b>{merchant.name}</b>
                  <small>{merchant.id}</small>
                </span>
              </span>
              <span>{merchant.owner}</span>
              <span>{merchant.category}</span>
              <span>{merchant.products}</span>
              <span>
                <strong>{compactMoney(merchant.paidAmount)}</strong>
              </span>
              <span>
                <StatusBadge
                  status={
                    merchant.status === "ACTIVE"
                      ? "经营中"
                      : merchant.status === "PENDING"
                        ? "待审核"
                        : "已暂停"
                  }
                />
              </span>
              <span className="muted-text">{merchant.joinedAt}</span>
              <span className="row-actions">
                <button
                  className="link-button"
                  onClick={() => setDetailMerchant(merchant)}
                >
                  查看
                </button>
                {merchant.status === "PENDING" && (
                  <button
                    className="link-button"
                    disabled
                    title="商家准入审核弹窗（通过/驳回、收款主体与卖家类型）将在后续步骤提供"
                  >
                    审核
                  </button>
                )}
                <button
                  className="icon-button small"
                  disabled
                  title="暂停/恢复等更多治理操作将在后续步骤提供"
                >
                  <Icon name="more" size={16} />
                </button>
              </span>
            </div>
          ))}
        </div>
        {visible.length === 0 && <EmptyState title="没有找到商家" />}
      </div>
      {detailMerchant && (
        <div
          className="modal-backdrop"
          onClick={() => setDetailMerchant(null)}
        >
          <div
            className="editor-modal detail-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="eyebrow">MERCHANT DETAIL</span>
                <h2>{detailMerchant.name}</h2>
              </div>
              <button
                className="icon-button"
                onClick={() => setDetailMerchant(null)}
                aria-label="关闭商家详情"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <div className="editor-body detail-modal-body">
              <dl className="detail-kv-grid">
                <div>
                  <dt>商家主体 ID</dt>
                  <dd>{detailMerchant.id}</dd>
                </div>
                <div>
                  <dt>主账号 / 负责人</dt>
                  <dd>{detailMerchant.owner}</dd>
                </div>
                <div>
                  <dt>申请经营类目</dt>
                  <dd>{detailMerchant.category}</dd>
                </div>
                <div>
                  <dt>当前准入状态</dt>
                  <dd>
                    <StatusBadge
                      status={
                        detailMerchant.status === "ACTIVE"
                          ? "经营中"
                          : detailMerchant.status === "PENDING"
                            ? "待审核"
                            : "已暂停"
                      }
                    />
                  </dd>
                </div>
                <div>
                  <dt>入驻时间</dt>
                  <dd>{detailMerchant.joinedAt}</dd>
                </div>
                <div>
                  <dt>审核操作说明</dt>
                  <dd>准入审核（含收款账户引用与卖家类型）将在后续步骤开放</dd>
                </div>
              </dl>
            </div>
            <div className="modal-footer">
              <span />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDetailMerchant(null)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function QuotesPage({
  quotes,
}: {
  quotes: Quote[];
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部询价");
  const visible = quotes.filter(
    (quote) => tab === "全部询价" || quote.status === tab,
  );
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="QUOTES"
        title="询价与报价"
        desc="及时回复买家，报价不会自动锁定库存。"
        action={
          <button
            className="btn btn-secondary"
            disabled
            title="高级询价筛选将在后续步骤提供"
          >
            <Icon name="filter" size={16} />
            筛选
          </button>
        }
      />
      <div className="quote-banner">
        <div className="quote-banner-icon">
          <Icon name="clipboard" size={22} />
        </div>
        <div>
          <b>
            有 {quotes.filter((quote) => quote.status === "待回复").length}{" "}
            个询价等待回复
          </b>
          <span>建议在 24 小时内给出明确报价，买家接受后再进入下单。</span>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => setTab("待回复")}
        >
          筛选待回复
        </button>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {["全部询价", "待回复", "已报价", "已接受"].map((item) => (
            <button
              key={item}
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
            >
              {item}{" "}
              <em>
                {item === "全部询价"
                  ? quotes.length
                  : quotes.filter((q) => q.status === item).length}
              </em>
            </button>
          ))}
        </div>
        <div className="data-table quotes-table">
          <div className="data-thead">
            <span>询价信息</span>
            <span>买家</span>
            <span>数量</span>
            <span>买家期望</span>
            <span>状态</span>
            <span>有效期</span>
            <span>操作</span>
          </div>
          {visible.map((quote) => (
            <div className="data-tr" key={quote.id}>
              <span>
                <b>{quote.product}</b>
                <small>{quote.id}</small>
              </span>
              <span className="buyer-cell">
                <Avatar text={quote.buyer} />
                {quote.buyer}
              </span>
              <span>{quote.quantity} 件</span>
              <span className="price-text">{money(quote.target)}</span>
              <span>
                <StatusBadge status={quote.status} />
              </span>
              <span className="muted-text">{quote.expires}</span>
              <span className="row-actions">
                <button
                  className="link-button"
                  disabled
                  title="询盘回复请由商家在商家工作台「客户询盘」中操作"
                >
                  {quote.status === "待回复" ? "去报价" : "查看"}
                </button>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function InventoryPage({
  products,
}: {
  products: Product[];
  merchantId?: string;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [query, setQuery] = useState("");
  const [stockFilter, setStockFilter] = useState("全部库存");
  const warningLine = api.isLive() ? 5 : 100;
  const wholesale = products.filter((item) => item.mode === "wholesale");
  const visible = wholesale.filter((product) => {
    if (
      query &&
      !`${product.title}${product.skuCode ?? ""}${product.id}`.includes(query)
    )
      return false;
    if (stockFilter === "库存预警" && product.stock > warningLine) return false;
    if (stockFilter === "库存充足" && product.stock <= warningLine)
      return false;
    return true;
  });
  const available = wholesale.reduce((sum, product) => sum + product.stock, 0);
  const warnings = wholesale.filter(
    (product) => product.stock <= warningLine,
  ).length;
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="INVENTORY"
        title="库存与价格"
        desc="查看当前商品库存状态；库存调整将在后续步骤提供，阶梯价维护请前往「商品与报价」。"
        action={
          <button
            className="btn btn-primary"
            disabled
            title="批量库存盘点将在后续步骤提供"
          >
            <Icon name="plus" size={16} />
            库存盘点
          </button>
        }
      />
      <div className="inventory-cards">
        <div>
          <span>可售库存总量</span>
          <b>{available.toLocaleString()}</b>
          <small>按当前商品统计</small>
        </div>
        <div>
          <span>库存预警</span>
          <b className="warn-text">{warnings}</b>
          <small>低于或等于预警线（{warningLine}）</small>
        </div>
        <div>
          <span>商品 SKU 数</span>
          <b>
            {wholesale.reduce(
              (sum, product) => sum + (product.skuCount ?? 0),
              0,
            )}
          </b>
          <small>当前可管理</small>
        </div>
        <div>
          <span>待审核改价</span>
          <b className="danger-text">
            {
              wholesale.filter((product) => product.status === "PENDING_REVIEW")
                .length
            }
          </b>
          <small>平台审核中</small>
        </div>
      </div>
      <div className="table-card">
        <div className="filter-bar inner-filter">
          <div className="filter-search">
            <Icon name="search" size={17} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索 SKU、商品名称"
            />
          </div>
          <select
            value={stockFilter}
            onChange={(event) => setStockFilter(event.target.value)}
          >
            <option>全部库存</option>
            <option>库存预警</option>
            <option>库存充足</option>
          </select>
          <button
            className="btn btn-light"
            disabled
            title="更多库存筛选将在后续步骤提供"
          >
            <Icon name="filter" size={16} />
            更多筛选
          </button>
        </div>
        <div className="data-table inventory-table">
          <div className="data-thead">
            <span>商品 / SKU</span>
            <span>当前价格</span>
            <span>起批 / 步进</span>
            <span>可售库存</span>
            <span>预警线</span>
            <span>更新时间</span>
            <span>操作</span>
          </div>
          {visible.map((product, index) => (
            <div className="data-tr" key={product.id}>
              <span className="product-info-cell">
                <ProductThumb product={product} />
                <span>
                  <b>{product.title}</b>
                  <small>
                    {product.skuCount} 个 SKU · {product.id}
                  </small>
                </span>
              </span>
              <span>
                <strong className="price-text">{money(product.price)}</strong>
                <small>基础价</small>
              </span>
              <span>
                ≥ {product.minOrderQty} / 每次 {product.purchaseStep}
              </span>
              <span>
                <b
                  className={
                    product.stock <= warningLine ? "warning-text" : ""
                  }
                >
                  {product.stock.toLocaleString()}
                </b>
                <small>已售 {product.sold.toLocaleString()}</small>
              </span>
              <span>{warningLine}</span>
              <span className="muted-text">
                {product.updatedAt || `第 ${index + 1} 条`}
              </span>
              <span className="row-actions">
                <button
                  className="link-button"
                  disabled
                  title="库存增减调整弹窗将在后续步骤提供"
                >
                  调整库存
                </button>
                <button
                  className="link-button link-blue"
                  disabled
                  title="请前往左侧导航「商品与报价」页面维护阶梯报价"
                >
                  改价格
                </button>
              </span>
            </div>
          ))}
        </div>
        {visible.length === 0 && (
          <EmptyState title="没有匹配的库存商品" desc="调整关键词或库存筛选试试" />
        )}
      </div>
    </div>
  );
}

export function AfterSalesPage({
  isPlatform,
  items: liveItems,
}: {
  isPlatform: boolean;
  items?: AfterSalesItem[];
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部");
  const items: AfterSalesItem[] = api.isLive()
    ? (liveItems ?? [])
    : [
        {
          id: "AS-20261116003",
          order: "YL202611150021",
          buyer: "宁波拾光便利店",
          item: "不锈钢操作台与货架整批",
          reason: "与描述不符",
          status: "待处理",
          time: "今天 10:20",
        },
        {
          id: "AS-20261115008",
          order: "YL202611130006",
          buyer: "青岛麦田咖啡",
          item: "二手立式冰柜 500L",
          reason: "商品有运输损伤",
          status: "平台介入",
          time: "昨天 16:42",
        },
        {
          id: "AS-20261114002",
          order: "YL202611140009",
          buyer: "王女士",
          item: "黑色展示架",
          reason: "少发 2 件",
          status: "已处理",
          time: "11-14 11:30",
        },
      ];
  const pending = items.filter((item) => item.status === "待处理").length;
  const disputed = items.filter((item) => item.status === "平台介入").length;
  const resolved = items.filter((item) => item.status === "已处理").length;
  const visible = items.filter(
    (item) => tab === "全部" || item.status === tab,
  );
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="AFTER-SALES"
        title={isPlatform ? "售后与纠纷" : "售后服务"}
        desc={
          isPlatform
            ? "查看售后与争议案件；争议裁决与退款执行工作流将在后续步骤提供。"
            : "查看买家售后申请；商家售后审核与退款申请工作流将在后续步骤提供。"
        }
        action={
          <button
            className="btn btn-secondary"
            disabled
            title="售后高级筛选将在后续步骤提供"
          >
            <Icon name="filter" size={16} />
            筛选
          </button>
        }
      />
      <div className="after-sales-cards">
        <div>
          <span>待处理</span>
          <b>{pending}</b>
          <small>按当前数据统计</small>
        </div>
        <div>
          <span>平台介入</span>
          <b>{disputed}</b>
          <small>等待判定</small>
        </div>
        <div>
          <span>退款金额</span>
          <b>—</b>
          <small>{api.isLive() ? "待接入售后读模型" : "演示数据"}</small>
        </div>
        <div>
          <span>处理及时率</span>
          <b>—</b>
          <small>{api.isLive() ? "待接入售后读模型" : "演示数据"}</small>
        </div>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          {[
            { label: "全部", count: items.length },
            { label: "待处理", count: pending },
            { label: "平台介入", count: disputed },
            { label: "已处理", count: resolved },
          ].map((entry) => (
            <button
              key={entry.label}
              className={tab === entry.label ? "active" : ""}
              onClick={() => setTab(entry.label)}
            >
              {entry.label} <em>{entry.count}</em>
            </button>
          ))}
        </div>
        {visible.length === 0 ? (
          <EmptyState
            title="暂无售后数据"
            desc={
              api.isLive()
                ? "当前筛选条件下没有售后案件"
                : "暂无演示案件"
            }
          />
        ) : (
          <div className="data-table aftersales-table">
            <div className="data-thead">
              <span>售后单</span>
              <span>订单 / 买家</span>
              <span>商品</span>
              <span>申请原因</span>
              <span>状态</span>
              <span>申请时间</span>
              <span>操作</span>
            </div>
            {visible.map((item) => (
              <div className="data-tr" key={item.id}>
                <span>
                  <b>{item.id}</b>
                  <small>{item.order}</small>
                </span>
                <span className="buyer-cell">
                  <Avatar text={item.buyer} />
                  {item.buyer}
                </span>
                <span>{item.item}</span>
                <span>{item.reason}</span>
                <span>
                  <StatusBadge status={item.status} />
                </span>
                <span className="muted-text">{item.time}</span>
                <span className="row-actions">
                  <button
                    className="link-button"
                    disabled
                    title="售后审核、争议裁决与退款申请工作流将在后续步骤提供"
                  >
                    {item.status === "已处理" ? "查看" : "去处理"}
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function PermissionsPage({
  isPlatform,
  liveUser,
  onNotify,
}: {
  isPlatform: boolean;
  liveUser?: LiveUser | null;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [roleModal, setRoleModal] = useState(false);
  const [roleName, setRoleName] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [rolePermission, setRolePermission] = useState(
    isPlatform ? "platform.catalog.manage" : "merchant.inventory.adjust",
  );
  const [roleBusy, setRoleBusy] = useState(false);
  const [remoteRoles, setRemoteRoles] = useState<
    Array<{ code: string; name: string; permissions: string[] }>
  >([]);
  const merchantId = liveUser?.merchants[0]?.id ?? "";
  const liveRoles = isPlatform
    ? (liveUser?.platformRoles ?? [])
    : (liveUser?.merchants[0]?.roles ?? []);
  const livePermissions = isPlatform
    ? (liveUser?.permissions ?? [])
    : (liveUser?.merchants[0]?.permissions ?? []);
  const canManageRoles = !api.isLive()
    ? true
    : isPlatform
      ? Boolean(livePermissions.includes("platform.role.manage"))
      : Boolean(livePermissions.includes("merchant.staff.manage"));

  useEffect(() => {
    if (!api.isLive() || !canManageRoles) {
      setRemoteRoles([]);
      return;
    }
    let cancelled = false;
    api
      .query<any>(
        "roles",
        isPlatform ? "platform" : "merchant",
        isPlatform ? undefined : merchantId,
      )
      .then((page) => {
        if (!cancelled) {
          setRemoteRoles(
            page.items.map((item: any) => ({
              code: String(item.code ?? item.id ?? ""),
              name: String(item.name ?? item.code ?? "自定义角色"),
              permissions: Array.isArray(item.permissions)
                ? item.permissions
                : [],
            })),
          );
        }
      })
      .catch(() => {
        if (!cancelled) setRemoteRoles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isPlatform, merchantId, canManageRoles]);

  const scopeLabel = isPlatform
    ? "平台"
    : (liveUser?.merchants[0]?.name ?? "当前商家");
  const roles = api.isLive()
    ? [
        {
          name: liveRoles.length ? liveRoles.join(" / ") : "当前登录身份",
          scope: `${scopeLabel} · 当前会话`,
          members: 1,
          permissions: livePermissions.length,
          color: "blue",
        },
        ...remoteRoles.map((item, idx) => ({
          name: `${item.name} (${item.code})`,
          scope: scopeLabel,
          members: 0,
          permissions: item.permissions.length,
          color: ["purple", "orange", "green"][idx % 3],
        })),
      ]
    : isPlatform
      ? [
          {
            name: "平台管理员",
            scope: "平台",
            members: 2,
            permissions: 38,
            color: "blue",
          },
          {
            name: "商品审核员",
            scope: "平台",
            members: 4,
            permissions: 12,
            color: "purple",
          },
          {
            name: "财务核验员",
            scope: "平台",
            members: 2,
            permissions: 9,
            color: "orange",
          },
          {
            name: "售后专员",
            scope: "平台",
            members: 3,
            permissions: 11,
            color: "green",
          },
        ]
      : [
          {
            name: "店铺负责人",
            scope: "演示商家",
            members: 1,
            permissions: 24,
            color: "blue",
          },
          {
            name: "商品管理员",
            scope: "演示商家",
            members: 2,
            permissions: 12,
            color: "purple",
          },
          {
            name: "订单专员",
            scope: "演示商家",
            members: 3,
            permissions: 9,
            color: "orange",
          },
          {
            name: "售后专员",
            scope: "演示商家",
            members: 1,
            permissions: 8,
            color: "green",
          },
        ];
  const createRole = async (event: FormEvent) => {
    event.preventDefault();
    if (!roleName.trim() || !roleCode.trim()) {
      onNotify("请填写角色名称和编码", "warning");
      return;
    }
    setRoleBusy(true);
    try {
      const normalizedCode = roleCode.trim().toUpperCase();
      if (api.isLive()) {
        await api.runCommand("role.create", {
          scopeType: isPlatform ? "PLATFORM" : "MERCHANT",
          scopeId: isPlatform ? "" : merchantId,
          code: normalizedCode,
          name: roleName.trim(),
          permissions: [rolePermission],
        });
        setRemoteRoles((prev) => [
          ...prev.filter((item) => item.code !== normalizedCode),
          {
            code: normalizedCode,
            name: roleName.trim(),
            permissions: [rolePermission],
          },
        ]);
        onNotify("角色已创建并写入服务端", "success");
      } else onNotify("演示角色已创建", "success");
      setRoleModal(false);
      setRoleName("");
      setRoleCode("");
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "角色创建失败",
        "warning",
      );
    } finally {
      setRoleBusy(false);
    }
  };
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="ACCESS CONTROL"
        title={isPlatform ? "角色与权限" : "员工与权限"}
        desc={
          isPlatform
            ? "按岗位分配权限，平台角色和商家角色相互隔离。"
            : "给员工分配岗位，只能看到需要处理的内容。"
        }
        action={
          <button
            className="btn btn-primary"
            disabled={!canManageRoles}
            title={canManageRoles ? undefined : "当前账号无角色管理权限"}
            onClick={() => setRoleModal(true)}
          >
            <Icon name="plus" size={16} />
            新建角色
          </button>
        }
      />
      <div className="permission-notice">
        <div className="notice-icon">
          <Icon name="shield" size={18} />
        </div>
        <div>
          <b>权限调整会立即生效</b>
          <span>
            菜单只是入口，服务端还会再次校验。商家成员无法访问平台审核和其他商家的订单。
          </span>
        </div>
        <Icon name="question" size={17} />
      </div>
      <div className="role-grid">
        {roles.map((role) => (
          <div className="role-card" key={role.name}>
            <div className={`role-avatar role-${role.color}`}>
              <Icon name="users" size={21} />
            </div>
            <div className="role-body">
              <div className="role-title">
                <b>{role.name}</b>
                <button
                  className="icon-button small"
                  disabled
                  title="更多角色操作将在后续步骤提供"
                >
                  <Icon name="more" size={16} />
                </button>
              </div>
              <span className="role-scope">{role.scope}</span>
              <div className="role-meta">
                <span>
                  <b>{role.members}</b> 人员
                </span>
                <span>
                  <b>{role.permissions}</b> 项权限
                </span>
              </div>
              <button
                className="role-edit"
                disabled
                title="角色成员绑定与权限编辑界面将在后续步骤提供"
              >
                管理权限 <Icon name="arrow" size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>
      <Panel
        title="最近的权限变更"
        action={
          <button
            className="link-button"
            disabled
            title="完整权限审计日志查询将在后续步骤提供"
          >
            查看全部 <Icon name="arrow" size={14} />
          </button>
        }
      >
        {api.isLive() ? (
          <div className="empty-inline">
            成员角色授权界面与权限审计时间线将在后续步骤提供。
          </div>
        ) : (
          <div className="audit-list">
            <div>
              <Avatar text="管" />
              <span>
                <b>平台管理员</b> 给 <strong>商品审核员</strong>{" "}
                增加了“审核清仓商品”权限<small>今天 10:24 · 变更成功</small>
              </span>
            </div>
          </div>
        )}
      </Panel>
      {roleModal && (
        <div className="modal-backdrop">
          <div className="editor-modal role-modal">
            <div className="modal-header">
              <div>
                <span className="eyebrow">ROLE MANAGEMENT</span>
                <h2>新建角色</h2>
              </div>
              <button
                className="icon-button"
                onClick={() => setRoleModal(false)}
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <form className="editor-body" onSubmit={createRole}>
              <label className="form-field">
                <span>
                  角色名称 <em>*</em>
                </span>
                <input
                  value={roleName}
                  onChange={(event) => setRoleName(event.target.value)}
                  placeholder="例如：库存编辑员"
                />
              </label>
              <label className="form-field">
                <span>
                  角色编码 <em>*</em>
                </span>
                <input
                  value={roleCode}
                  onChange={(event) => setRoleCode(event.target.value)}
                  placeholder="例如：STOCK_EDITOR"
                />
              </label>
              <label className="form-field">
                <span>首个权限</span>
                <select
                  value={rolePermission}
                  onChange={(event) => setRolePermission(event.target.value)}
                >
                  {(isPlatform
                    ? [
                        "platform.catalog.manage",
                        "platform.order.read",
                        "platform.aftersales.decide",
                        "platform.payment.verify",
                      ]
                    : [
                        "merchant.inventory.adjust",
                        "merchant.order.ship",
                        "merchant.quote.reply",
                        "merchant.aftersales.review",
                      ]
                  ).map((permission) => (
                    <option key={permission}>{permission}</option>
                  ))}
                </select>
              </label>
              <div className="section-tip">
                <Icon name="shield" size={17} />
                <span>权限码由服务端受控，角色创建后还需要绑定成员。</span>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setRoleModal(false)}
                >
                  取消
                </button>
                <button className="btn btn-primary" disabled={roleBusy}>
                  {roleBusy ? "保存中…" : "创建角色"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function SettingsPage({
  isPlatform = false,
  liveUser,
  merchantName,
  shopInfo,
}: {
  isPlatform?: boolean;
  liveUser?: LiveUser | null;
  merchantName?: string;
  shopInfo?: ShopInfo | null;
  onNotify?: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const displayShopName = isPlatform
    ? "易富路双板块交易平台"
    : shopInfo?.shopName || merchantName || "当前商家";
  const displayPhone = isPlatform
    ? "平台内控工作台"
    : shopInfo?.servicePhone || "暂未设置客服电话";
  const displayIntro = isPlatform
    ? `当前登录账号：${liveUser?.login ?? "平台账号"}（角色：${liveUser?.platformRoles?.join(" / ") || "平台岗位"}）`
    : shopInfo?.intro ||
      (shopInfo?.pickupAddress
        ? `默认自提地址：${shopInfo.pickupAddress}`
        : "暂未设置店铺简介与自提地址，店铺资料编辑将在后续步骤开放。");
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="SETTINGS"
        title={isPlatform ? "系统设置" : "企业设置"}
        desc="当前展示已生效账号与主体资料；店铺资料编辑与通知偏好保存将在后续步骤提供。"
      />
      <div className="settings-grid">
        <Panel title={isPlatform ? "平台账号信息" : "店铺与主体资料"}>
          <div className="settings-form">
            <label className="form-field">
              <span>{isPlatform ? "工作台主体" : "店铺 / 企业名称"}</span>
              <input value={displayShopName} readOnly />
            </label>
            <label className="form-field">
              <span>{isPlatform ? "工作台类型" : "客服电话"}</span>
              <input value={displayPhone} readOnly />
            </label>
            <label className="form-field full">
              <span>{isPlatform ? "当前会话角色说明" : "店铺简介 / 自提地址"}</span>
              <textarea value={displayIntro} readOnly rows={4} />
            </label>
            <button
              className="btn btn-primary"
              disabled
              title="店铺资料编辑保存将在后续步骤（D2）提供"
            >
              保存修改（后续步骤提供）
            </button>
          </div>
        </Panel>
        <Panel title="通知设置（后续步骤提供）">
          <div className="toggle-list">
            <label title="通知偏好保存将在后续步骤提供">
              <span>
                <b>新订单提醒</b>
                <small>有买家下单时通知店铺负责人</small>
              </span>
              <input type="checkbox" defaultChecked disabled />
              <i />
            </label>
            <label title="通知偏好保存将在后续步骤提供">
              <span>
                <b>询价提醒</b>
                <small>有买家发起询价时通知报价人员</small>
              </span>
              <input type="checkbox" defaultChecked disabled />
              <i />
            </label>
            <label title="通知偏好保存将在后续步骤提供">
              <span>
                <b>售后提醒</b>
                <small>有新的售后申请时通知售后人员</small>
              </span>
              <input type="checkbox" defaultChecked disabled />
              <i />
            </label>
            <label title="通知偏好保存将在后续步骤提供">
              <span>
                <b>库存预警</b>
                <small>库存低于安全线时通知库存人员</small>
              </span>
              <input type="checkbox" defaultChecked disabled />
              <i />
            </label>
          </div>
        </Panel>
      </div>
    </div>
  );
}
