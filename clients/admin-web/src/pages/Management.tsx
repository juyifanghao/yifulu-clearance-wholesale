import { useState, type FormEvent } from "react";
import { api } from "../services/api";
import type {
  AfterSalesItem,
  LiveUser,
  Merchant,
  Order,
  Product,
  Quote,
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

export function OrdersPage({
  orders,
  isPlatform,
  merchantName,
  onNotify,
}: {
  orders: Order[];
  isPlatform: boolean;
  merchantName?: string;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部订单");
  const [query, setQuery] = useState("");
  const tabs = ["全部订单", "待付款", "待发货", "配送中", "售后中", "已完成"];
  const visible = orders.filter(
    (order) =>
      (tab === "全部订单" || order.status === tab) &&
      (!query || `${order.id}${order.buyer}${order.item}`.includes(query)),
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
            ? "查看全平台交易状态，及时处理异常订单。"
            : "跟进订单、发货和自提核销。"
        }
        action={
          <button className="btn btn-secondary">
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
          <em className="warn">需要处理</em>
        </div>
        <div>
          <span>售后中</span>
          <b>{afterSales}</b>
          <em className="danger">请及时回复</em>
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
            placeholder="搜索订单号、买家或商品"
          />
        </div>
        <select defaultValue="全部场景">
          <option>全部场景</option>
          <option>企业清仓</option>
          <option>批发市场</option>
        </select>
        <button className="btn btn-light">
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
                <small>{modeLabel[order.mode]}</small>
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
                  onClick={() => onNotify(`已打开订单 ${order.id}`)}
                >
                  查看详情
                </button>
                {order.status === "待发货" && (
                  <button
                    className="link-button link-green"
                    onClick={() => onNotify("已打开发货面板", "info")}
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
    </div>
  );
}

export function MerchantsPage({
  merchants,
  onNotify,
}: {
  merchants: Merchant[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState("全部商家");
  const [query, setQuery] = useState("");
  const visible = merchants.filter(
    (merchant) =>
      (tab === "全部商家" ||
        (tab === "待审核" && merchant.status === "PENDING") ||
        (tab === "经营中" && merchant.status === "ACTIVE") ||
        (tab === "已暂停" && merchant.status === "SUSPENDED")) &&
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
        desc="审核入驻申请，管理商家经营状态和店铺资料。"
        action={
          <button
            className="btn btn-primary"
            onClick={() => onNotify("入驻审核流程已打开", "info")}
          >
            <Icon name="plus" size={16} />
            查看入驻申请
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
        <select defaultValue="全部类目">
          <option>全部类目</option>
          <option>商用设备</option>
          <option>家居百货</option>
          <option>工业耗材</option>
        </select>
        <button className="btn btn-light">
          <Icon name="filter" size={16} />
          筛选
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
                  onClick={() => onNotify(`已打开 ${merchant.name} 详情`)}
                >
                  查看
                </button>
                {merchant.status === "PENDING" && (
                  <button
                    className="link-button link-green"
                    onClick={() => onNotify("审核通过，已通知商家", "success")}
                  >
                    审核
                  </button>
                )}
                <button className="icon-button small">
                  <Icon name="more" size={16} />
                </button>
              </span>
            </div>
          ))}
        </div>
        {visible.length === 0 && <EmptyState title="没有找到商家" />}
      </div>
    </div>
  );
}

export function QuotesPage({
  quotes,
  onNotify,
}: {
  quotes: Quote[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="QUOTES"
        title="询价与报价"
        desc="及时回复买家，报价不会自动锁定库存。"
        action={
          <button className="btn btn-secondary">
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
          onClick={() => onNotify("已定位到待回复询价", "info")}
        >
          先处理待回复
        </button>
      </div>
      <div className="table-card">
        <div className="table-tabs large-tabs">
          <button className="active">
            全部询价 <em>{quotes.length}</em>
          </button>
          <button>
            待回复 <em>{quotes.filter((q) => q.status === "待回复").length}</em>
          </button>
          <button>
            已报价 <em>{quotes.filter((q) => q.status === "已报价").length}</em>
          </button>
          <button>
            已接受 <em>{quotes.filter((q) => q.status === "已接受").length}</em>
          </button>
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
          {quotes.map((quote) => (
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
                  className="link-button link-green"
                  onClick={() =>
                    onNotify(
                      quote.status === "待回复"
                        ? "报价面板已打开"
                        : "询价详情已打开",
                      "info",
                    )
                  }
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
  merchantId,
  onNotify,
}: {
  products: Product[];
  merchantId?: string;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const wholesale = products.filter((item) => item.mode === "wholesale");
  const available = wholesale.reduce((sum, product) => sum + product.stock, 0);
  const warnings = wholesale.filter((product) => product.stock < 100).length;
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="INVENTORY"
        title="库存与价格"
        desc="盘点库存、调整价格，改价后商品会重新审核。"
        action={
          <button
            className="btn btn-primary"
            onClick={() => onNotify("盘点操作已打开", "info")}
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
          <small>低于安全库存</small>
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
            <input placeholder="搜索 SKU、商品名称" />
          </div>
          <select defaultValue="全部库存">
            <option>全部库存</option>
            <option>库存预警</option>
            <option>库存充足</option>
          </select>
          <button className="btn btn-light">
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
          {wholesale.map((product, index) => (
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
                <b className={product.stock < 1000 ? "warning-text" : ""}>
                  {product.stock.toLocaleString()}
                </b>
                <small>已售 {product.sold.toLocaleString()}</small>
              </span>
              <span>100</span>
              <span className="muted-text">
                {product.updatedAt || `第 ${index + 1} 条`}
              </span>
              <span className="row-actions">
                <button
                  className="link-button"
                  onClick={() => onNotify("库存编辑器已打开", "info")}
                >
                  调整库存
                </button>
                <button
                  className="link-button link-blue"
                  onClick={() => onNotify("价格编辑器已打开", "info")}
                >
                  改价格
                </button>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AfterSalesPage({
  isPlatform,
  items: liveItems,
  onNotify,
}: {
  isPlatform: boolean;
  items?: AfterSalesItem[];
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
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
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="AFTER-SALES"
        title={isPlatform ? "售后与纠纷" : "售后服务"}
        desc={
          isPlatform
            ? "审核退款申请，处理买卖双方无法解决的纠纷。"
            : "查看售后申请，按订单事实处理退款和退货。"
        }
        action={
          <button className="btn btn-secondary">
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
          <button className="active">
            全部 <em>{items.length}</em>
          </button>
          <button>
            待处理 <em>{pending}</em>
          </button>
          <button>
            平台介入 <em>{disputed}</em>
          </button>
          <button>
            已处理{" "}
            <em>{items.filter((item) => item.status === "已处理").length}</em>
          </button>
        </div>
        {items.length === 0 ? (
          <EmptyState
            title="暂无售后数据"
            desc={
              api.isLive()
                ? "后端售后读模型接入后会显示真实案件"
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
            {items.map((item) => (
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
                    onClick={() => onNotify("售后详情已打开", "info")}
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
    "platform.catalog.manage",
  );
  const [roleBusy, setRoleBusy] = useState(false);
  const liveRoles = isPlatform
    ? (liveUser?.platformRoles ?? [])
    : (liveUser?.merchants[0]?.roles ?? []);
  const livePermissions = isPlatform
    ? (liveUser?.permissions ?? [])
    : (liveUser?.merchants[0]?.permissions ?? []);
  const roles = api.isLive()
    ? [
        {
          name: liveRoles.length ? liveRoles.join(" / ") : "当前账号",
          scope: isPlatform
            ? "平台"
            : (liveUser?.merchants[0]?.name ?? "当前商家"),
          members: 1,
          permissions: livePermissions.length,
          color: "blue",
        },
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
            scope: "华东商用设备仓",
            members: 1,
            permissions: 24,
            color: "blue",
          },
          {
            name: "商品管理员",
            scope: "华东商用设备仓",
            members: 2,
            permissions: 12,
            color: "purple",
          },
          {
            name: "订单专员",
            scope: "华东商用设备仓",
            members: 3,
            permissions: 9,
            color: "orange",
          },
          {
            name: "售后专员",
            scope: "华东商用设备仓",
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
      if (api.isLive()) {
        await api.runCommand("role.create", {
          scopeType: isPlatform ? "PLATFORM" : "MERCHANT",
          scopeId: isPlatform ? "" : (liveUser?.merchants[0]?.id ?? ""),
          code: roleCode.trim().toUpperCase(),
          name: roleName.trim(),
          permissions: [rolePermission],
        });
        onNotify("角色已创建，下一次刷新后显示", "success");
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
                <button className="icon-button small">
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
                onClick={() => onNotify(`${role.name}权限已打开`, "info")}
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
          <button className="link-button">
            查看全部 <Icon name="arrow" size={14} />
          </button>
        }
      >
        <div className="audit-list">
          <div>
            <Avatar text="管" />
            <span>
              <b>平台管理员</b> 给 <strong>商品审核员</strong>{" "}
              增加了“审核清仓商品”权限<small>今天 10:24 · 变更成功</small>
            </span>
          </div>
          <div>
            <Avatar text="华" />
            <span>
              <b>华东设备仓</b> 邀请 <strong>陈小雨</strong>{" "}
              加入店铺，职位为“订单专员”<small>昨天 17:08 · 等待确认</small>
            </span>
          </div>
        </div>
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
  onNotify,
}: {
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  return (
    <div className="list-page">
      <PageTitle
        eyebrow="SETTINGS"
        title="系统设置"
        desc="管理店铺资料、通知偏好和操作记录。"
      />
      <div className="settings-grid">
        <Panel title="店铺资料">
          <div className="settings-form">
            <label className="form-field">
              <span>店铺名称</span>
              <input defaultValue="华东商用设备仓" />
            </label>
            <label className="form-field">
              <span>客服电话</span>
              <input defaultValue="400-820-1688" />
            </label>
            <label className="form-field full">
              <span>店铺简介</span>
              <textarea
                defaultValue="专注商用设备清仓与餐饮空间资产处置，为买家提供真实库存和透明交付信息。"
                rows={4}
              />
            </label>
            <button
              className="btn btn-primary"
              onClick={() => onNotify("店铺资料已保存", "success")}
            >
              保存修改
            </button>
          </div>
        </Panel>
        <Panel title="通知设置">
          <div className="toggle-list">
            <label>
              <span>
                <b>新订单提醒</b>
                <small>有买家下单时通知店铺负责人</small>
              </span>
              <input type="checkbox" defaultChecked />
              <i />
            </label>
            <label>
              <span>
                <b>询价提醒</b>
                <small>有买家发起询价时通知报价人员</small>
              </span>
              <input type="checkbox" defaultChecked />
              <i />
            </label>
            <label>
              <span>
                <b>售后提醒</b>
                <small>有新的售后申请时通知售后人员</small>
              </span>
              <input type="checkbox" defaultChecked />
              <i />
            </label>
            <label>
              <span>
                <b>库存预警</b>
                <small>库存低于安全线时通知库存人员</small>
              </span>
              <input type="checkbox" defaultChecked />
              <i />
            </label>
          </div>
        </Panel>
      </div>
    </div>
  );
}
