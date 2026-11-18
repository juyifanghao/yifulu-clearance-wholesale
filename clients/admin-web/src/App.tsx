import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import type { AfterSalesItem, LiveUser, Merchant, Order, Product, ProductMode, ProductStatus, Quote, Section, ToastMessage, Workspace } from "./types";
import { merchants as merchantSeed, initialProducts, orders as orderSeed, productStatusLabel, quotes as quoteSeed } from "./mock";
import { api } from "./services/api";

const money = (value: number) => `¥${value.toLocaleString("zh-CN", { minimumFractionDigits: value < 10 && value % 1 !== 0 ? 2 : 0, maximumFractionDigits: 2 })}`;
const compactMoney = (value: number) => value >= 10000 ? `¥${(value / 10000).toFixed(1)}万` : money(value);
const modeLabel: Record<ProductMode, string> = { clearance: "企业清仓", wholesale: "批发市场" };

const iconPaths: Record<string, ReactNode> = {
  grid: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  shop: <><path d="M4 10h16v10H4z"/><path d="M3 10 5 4h14l2 6M8 10v10M16 10v10"/></>,
  box: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/></>,
  clipboard: <><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4.5V3h6v1.5M8 10h8M8 14h5"/></>,
  truck: <><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></>,
  chart: <><path d="M4 19V5M4 19h17"/><path d="m7 15 3-4 3 2 5-7"/></>,
  shield: <><path d="M12 3 20 6v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6Z"/><path d="m8.5 12 2.3 2.3 4.8-5"/></>,
  users: <><circle cx="9" cy="8" r="3"/><path d="M3 20c.4-3.2 2.4-5 6-5s5.6 1.8 6 5"/><path d="M16 5.5a3 3 0 0 1 0 5.7M17 15c2.5.3 3.8 2 4 4"/></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></>,
  bell: <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></>,
  plus: <><path d="M12 5v14M5 12h14"/></>,
  arrow: <><path d="M5 12h14M13 6l6 6-6 6"/></>,
  chevron: <path d="m9 18 6-6-6-6"/>,
  down: <path d="m6 9 6 6 6-6"/>,
  close: <><path d="m6 6 12 12M18 6 6 18"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  filter: <path d="M4 6h16M7 12h10M10 18h4"/>,
  more: <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18"/></>,
  cart: <><path d="M3 4h2l2 11h10l3-8H6"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/></>,
  heart: <path d="M20.8 8.6c0 5.4-8.8 10-8.8 10s-8.8-4.6-8.8-10A4.6 4.6 0 0 1 12 6a4.6 4.6 0 0 1 8.8 2.6Z"/>,
  home: <><path d="m3 10 9-7 9 7v10H3z"/><path d="M9 20v-6h6v6"/></>,
  user: <><circle cx="12" cy="8" r="3.5"/><path d="M4 21c.4-4 3-6 8-6s7.6 2 8 6"/></>,
  back: <path d="m15 18-6-6 6-6"/>,
  download: <><path d="M12 3v12M7 10l5 5 5-5M4 20h16"/></>,
  eye: <><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
  edit: <><path d="m4 16-.8 4.8L8 20l11-11-4-4Z"/><path d="m13 6 4 4"/></>,
  logout: <><path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/></>,
  question: <><circle cx="12" cy="12" r="9"/><path d="M9.8 9a2.4 2.4 0 0 1 4.7.8c0 1.6-2.5 2-2.5 3.5M12 16.5h.01"/></>
};

function Icon({ name, size = 18, strokeWidth = 1.8 }: { name: string; size?: number; strokeWidth?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{iconPaths[name] || iconPaths.grid}</svg>;
}

function StatusBadge({ status, tone }: { status: string; tone?: "blue" | "green" | "orange" | "red" | "gray" }) {
  const inferred = tone || (status.includes("待") || status === "PENDING_REVIEW" ? "orange" : status.includes("完成") || status === "PUBLISHED" || status === "ACTIVE" ? "green" : status.includes("售后") || status === "REJECTED" || status === "SUSPENDED" || status === "SUSPENDED" ? "red" : "gray");
  const text = productStatusLabel[status as ProductStatus] || status;
  return <span className={`status status-${inferred}`}><i />{text}</span>;
}

function Avatar({ text, className = "" }: { text: string; className?: string }) { return <span className={`avatar ${className}`}>{text.slice(0, 1)}</span>; }

function Toasts({ messages }: { messages: ToastMessage[] }) {
  return <div className="toast-stack">{messages.map((message) => <div key={message.id} className={`toast toast-${message.tone}`}><span className="toast-dot" />{message.text}</div>)}</div>;
}

const platformMenu: { section: Section; label: string; icon: string; divider?: boolean }[] = [
  { section: "dashboard", label: "经营概览", icon: "grid" },
  { section: "merchants", label: "商家与店铺", icon: "shop", divider: true },
  { section: "clearance", label: "企业清仓审核", icon: "box" },
  { section: "wholesale", label: "批发商品审核", icon: "box" },
  { section: "products", label: "类目与商品", icon: "clipboard" },
  { section: "orders", label: "订单监管", icon: "truck" },
  { section: "aftersales", label: "售后与纠纷", icon: "shield" },
  { section: "permissions", label: "角色与权限", icon: "users", divider: true },
  { section: "settings", label: "系统设置", icon: "chart" }
];

const merchantMenu: { section: Section; label: string; icon: string; divider?: boolean }[] = [
  { section: "dashboard", label: "经营概览", icon: "grid" },
  { section: "clearance", label: "企业清仓", icon: "box" },
  { section: "wholesale", label: "批发商品", icon: "box" },
  { section: "inventory", label: "库存与价格", icon: "chart", divider: true },
  { section: "quotes", label: "询价与报价", icon: "clipboard" },
  { section: "orders", label: "交易订单", icon: "truck" },
  { section: "aftersales", label: "售后服务", icon: "shield" },
  { section: "permissions", label: "员工与权限", icon: "users", divider: true },
  { section: "settings", label: "店铺设置", icon: "shop" }
];

function canSeeSection(workspace: "platform" | "merchant", section: Section, permissions?: string[]) {
  if (!permissions) return true;
  if (section === "dashboard" || section === "settings") return true;
  const required: Record<string, string> = workspace === "platform" ? {
    merchants: "platform.merchant.review", clearance: "platform.clearance.review", wholesale: "platform.wholesale.review",
    products: "platform.catalog.manage", orders: "platform.order.read", aftersales: "platform.aftersales.decide", permissions: "platform.role.manage"
  } : {
    clearance: "merchant.clearance.create", wholesale: "merchant.wholesale.create", inventory: "merchant.inventory.read",
    quotes: "merchant.quote.read", orders: "merchant.order.read", aftersales: "merchant.aftersales.read", permissions: "merchant.staff.manage"
  };
  return Boolean(required[section] && permissions.includes(required[section]));
}

function Shell({ workspace, section, permissions, merchantName = "华东商用设备仓", onWorkspaceChange, onSectionChange, children }: { workspace: "platform" | "merchant"; section: Section; permissions?: string[]; merchantName?: string; onWorkspaceChange: (workspace: Workspace) => void; onSectionChange: (section: Section) => void; children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const menu = (workspace === "platform" ? platformMenu : merchantMenu).filter((item) => canSeeSection(workspace, item.section, permissions));
  const title = workspace === "platform" ? "平台管理" : "商家工作台";
  return <div className={`console-shell ${mobileOpen ? "sidebar-open" : ""}`}>
    <aside className="sidebar">
      <div className="brand-wrap"><div className="brand-mark">易</div><div><div className="brand-name">易富路</div><div className="brand-caption">双板块交易平台</div></div><button className="sidebar-close" onClick={() => setMobileOpen(false)}><Icon name="close" size={18}/></button></div>
      <div className="workspace-switch"><span className="workspace-icon"><Icon name={workspace === "platform" ? "shield" : "shop"} size={15}/></span><select value={workspace} onChange={(e) => onWorkspaceChange(e.target.value as Workspace)} aria-label="切换工作台"><option value="platform">平台管理端</option><option value="merchant">商家工作台</option><option value="buyer">买家小程序预览</option></select><Icon name="down" size={14}/></div>
      <div className="sidebar-label">工作台</div>
      <nav className="side-nav">{menu.map((item) => <div key={item.section}>{item.divider && <div className="menu-divider" />}<button className={`side-link ${section === item.section ? "active" : ""}`} onClick={() => { onSectionChange(item.section); setMobileOpen(false); }}><Icon name={item.icon} size={17}/><span>{item.label}</span>{item.section === "orders" && <span className="menu-count">12</span>}</button></div>)}</nav>
      <div className="sidebar-bottom"><div className="help-card"><div className="help-icon"><Icon name="question" size={16}/></div><div><b>需要帮助？</b><span>查看操作指引</span></div><Icon name="chevron" size={14}/></div><div className="sidebar-user"><Avatar text={workspace === "platform" ? "管" : merchantName} /><div><b>{workspace === "platform" ? "平台管理员" : merchantName}</b><span>{workspace === "platform" ? "运营审核" : "店铺负责人"}</span></div><Icon name="more" size={16}/></div></div>
    </aside>
    <div className="shell-body">
      <header className="topbar"><button className="mobile-menu" onClick={() => setMobileOpen(true)}><Icon name="grid" size={20}/></button><div className="breadcrumb"><span>{title}</span><Icon name="chevron" size={14}/><strong>{menu.find((item) => item.section === section)?.label || "经营概览"}</strong></div><div className="topbar-actions"><div className="global-search"><Icon name="search" size={16}/><input placeholder="搜索商品、订单、商家" /></div><button className="icon-button"><Icon name="bell" size={18}/><i className="notification-dot" /></button><button className="top-avatar"><Avatar text={workspace === "platform" ? "管" : "华"}/><span>{workspace === "platform" ? "管理员" : "华东设备仓"}</span><Icon name="down" size={14}/></button></div></header>
      <main className="main-content">{children}</main>
    </div>
  </div>;
}

function PageTitle({ eyebrow, title, desc, action, children }: { eyebrow?: string; title: string; desc?: string; action?: ReactNode; children?: ReactNode }) {
  return <div className="page-title"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1>{desc && <p>{desc}</p>}</div><div className="page-title-actions">{action}{children}</div></div>;
}

function StatCard({ label, value, delta, icon, tone = "blue", onClick }: { label: string; value: string; delta?: string; icon: string; tone?: string; onClick?: () => void }) {
  return <button className={`stat-card stat-${tone}`} onClick={onClick}><div className="stat-head"><span>{label}</span><span className="stat-icon"><Icon name={icon} size={18}/></span></div><strong>{value}</strong>{delta && <div className="stat-foot"><span className={delta.startsWith("-") ? "negative" : "positive"}>{delta.startsWith("-") ? "↓" : "↑"} {delta.replace("-", "")} </span><span>较昨日</span><Icon name="arrow" size={14}/></div>}</button>;
}

function TrendChart({ color = "#2f6df6" }: { color?: string }) {
  return <div className="trend-chart"><svg viewBox="0 0 700 190" preserveAspectRatio="none" role="img" aria-label="近七日趋势图"><defs><linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".18"/><stop offset="1" stopColor={color} stopOpacity="0"/></linearGradient></defs><path d="M0 158 C54 149 63 116 104 130 S174 117 218 126 S287 97 332 111 S394 100 440 90 S490 114 535 84 S600 86 700 40 L700 190 L0 190Z" fill="url(#chartFill)"/><path d="M0 158 C54 149 63 116 104 130 S174 117 218 126 S287 97 332 111 S394 100 440 90 S490 114 535 84 S600 86 700 40" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round"/></svg><div className="chart-labels"><span>11/10</span><span>11/11</span><span>11/12</span><span>11/13</span><span>11/14</span><span>11/15</span><span>11/16</span></div></div>;
}

function Panel({ title, action, children, className = "" }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`}><div className="panel-head"><h2>{title}</h2>{action}</div>{children}</section>;
}

function EmptyState({ title = "暂无数据", desc = "换个筛选条件再试试" }: { title?: string; desc?: string }) {
  return <div className="empty-state"><div className="empty-illustration"><Icon name="box" size={30}/></div><b>{title}</b><span>{desc}</span></div>;
}

function PlatformDashboard({ products, orders, merchants, onNavigate }: { products: Product[]; orders: Order[]; merchants: Merchant[]; onNavigate: (section: Section) => void }) {
  const pendingMerchants = merchants.filter((item) => item.status === "PENDING");
  const pendingProducts = products.filter((item) => item.status === "PENDING_REVIEW");
  const paidOrders = orders.filter((item) => item.status !== "待付款");
  const paidAmount = paidOrders.reduce((sum, item) => sum + item.amount, 0);
  return <div className="dashboard-page"><PageTitle eyebrow="PLATFORM OVERVIEW" title="经营概览" desc="今天是 2026 年 11 月 16 日，平台有 4 项待处理事项。" action={<button className="btn btn-primary" onClick={() => onNavigate("merchants")}><Icon name="users" size={16}/>查看待办</button>} />
    <div className="stat-grid"><StatCard label="成交额" value={money(paidAmount)} icon="chart" tone="blue" onClick={() => onNavigate("orders")}/><StatCard label="支付订单" value={String(paidOrders.length)} icon="clipboard" tone="purple" onClick={() => onNavigate("orders")}/><StatCard label="待审核商家" value={String(pendingMerchants.length).padStart(2, "0")} icon="shop" tone="orange" onClick={() => onNavigate("merchants")}/><StatCard label="待审核商品" value={String(pendingProducts.length).padStart(2, "0")} icon="box" tone="green" onClick={() => onNavigate("clearance")}/></div>
    <div className="dashboard-grid"><Panel title="成交趋势" action={<div className="segmented"><button className="selected">近 7 天</button><button>近 30 天</button></div>}><div className="chart-summary"><div><span>成交金额</span><strong>¥342,860</strong><em>↑ 15.2%</em></div><div><span>成交订单</span><strong>486</strong><em>↑ 8.6%</em></div></div><TrendChart /></Panel><Panel title="待处理事项" action={<button className="link-button" onClick={() => onNavigate("merchants")}>全部处理 <Icon name="arrow" size={14}/></button>}><div className="todo-list"><button onClick={() => onNavigate("merchants")}><span className="todo-icon todo-orange"><Icon name="shop" size={17}/></span><span><b>商家入驻审核</b><small>{pendingMerchants.length} 家商家等待审核</small></span><strong>{pendingMerchants.length}</strong><Icon name="chevron" size={15}/></button><button onClick={() => onNavigate("clearance")}><span className="todo-icon todo-blue"><Icon name="box" size={17}/></span><span><b>商品发布审核</b><small>{pendingProducts.length} 个商品等待审核</small></span><strong>{pendingProducts.length}</strong><Icon name="chevron" size={15}/></button><button onClick={() => onNavigate("aftersales")}><span className="todo-icon todo-red"><Icon name="shield" size={17}/></span><span><b>售后纠纷处理</b><small>3 个订单需要平台介入</small></span><strong>3</strong><Icon name="chevron" size={15}/></button><button onClick={() => onNavigate("orders")}><span className="todo-icon todo-green"><Icon name="truck" size={17}/></span><span><b>交易异常</b><small>2 笔订单支付状态待确认</small></span><strong>2</strong><Icon name="chevron" size={15}/></button></div></Panel></div>
    <div className="dashboard-grid bottom-grid"><Panel title="最新订单" action={<button className="link-button" onClick={() => onNavigate("orders")}>查看全部 <Icon name="arrow" size={14}/></button>}><OrderMiniTable orders={orders.slice(0, 4)} /></Panel><Panel title="平台商品概况" action={<button className="link-button" onClick={() => onNavigate("products")}>商品管理 <Icon name="arrow" size={14}/></button>}><div className="mini-bars"><div className="bar-row"><span>企业清仓</span><div><i style={{width: "72%"}} /></div><b>86 个</b></div><div className="bar-row"><span>批发市场</span><div><i className="bar-purple" style={{width: "88%"}} /></div><b>142 个</b></div><div className="bar-row"><span>待审核</span><div><i className="bar-orange" style={{width: "18%"}} /></div><b>{pendingProducts.length} 个</b></div><div className="bar-row"><span>已下架</span><div><i className="bar-red" style={{width: "12%"}} /></div><b>12 个</b></div></div></Panel></div>
  </div>;
}

function MerchantDashboard({ products, orders, quotes, merchantId = "m-001", merchantName = "华东商用设备仓", onNavigate }: { products: Product[]; orders: Order[]; quotes: Quote[]; merchantId?: string; merchantName?: string; onNavigate: (section: Section) => void }) {
  const merchantProducts = products.filter((item) => item.merchantId === merchantId);
  const merchantOrders = orders.filter((item) => item.merchant === merchantName);
  const pendingQuotes = quotes.filter((item) => item.status === "待回复");
  const paidOrders = merchantOrders.filter((item) => item.status !== "待付款");
  const paidAmount = paidOrders.reduce((sum, item) => sum + item.amount, 0);
  const pendingShipments = merchantOrders.filter((item) => item.status === "待发货").length;
  const lowStock = merchantProducts.filter((item) => item.stock < 10).length;
  return <div className="dashboard-page"><PageTitle eyebrow="MERCHANT WORKSPACE" title={`早上好，${merchantName}`} desc="这是你的经营概览，先处理最紧急的订单吧。" action={<button className="btn btn-primary" onClick={() => onNavigate("clearance")}><Icon name="plus" size={16}/>发布商品</button>} />
    <div className="stat-grid"><StatCard label="成交额" value={money(paidAmount)} icon="chart" tone="blue" onClick={() => onNavigate("orders")}/><StatCard label="支付订单" value={String(paidOrders.length)} icon="clipboard" tone="purple" onClick={() => onNavigate("orders")}/><StatCard label="待发货" value={String(pendingShipments)} icon="truck" tone="orange" onClick={() => onNavigate("orders")}/><StatCard label="库存预警" value={String(lowStock).padStart(2, "0")} icon="box" tone="red" onClick={() => onNavigate("inventory")}/></div>
    <div className="dashboard-grid"><Panel title="销售趋势" action={<div className="segmented"><button className="selected">近 7 天</button><button>近 30 天</button></div>}><div className="chart-summary"><div><span>销售额</span><strong>¥172,630</strong><em>↑ 12.4%</em></div><div><span>订单数</span><strong>238</strong><em>↑ 9.1%</em></div></div><TrendChart color="#2f6df6" /></Panel><Panel title="待办事项" action={<button className="link-button" onClick={() => onNavigate("orders")}>去处理 <Icon name="arrow" size={14}/></button>}><div className="todo-list"><button onClick={() => onNavigate("orders")}><span className="todo-icon todo-orange"><Icon name="truck" size={17}/></span><span><b>待发货订单</b><small>有 12 笔订单等待发货</small></span><strong>12</strong><Icon name="chevron" size={15}/></button><button onClick={() => onNavigate("quotes")}><span className="todo-icon todo-blue"><Icon name="clipboard" size={17}/></span><span><b>询价待回复</b><small>{pendingQuotes.length} 个买家正在等你的报价</small></span><strong>{pendingQuotes.length}</strong><Icon name="chevron" size={15}/></button><button onClick={() => onNavigate("aftersales")}><span className="todo-icon todo-red"><Icon name="shield" size={17}/></span><span><b>售后待处理</b><small>2 个订单需要处理</small></span><strong>2</strong><Icon name="chevron" size={15}/></button><button onClick={() => onNavigate("inventory")}><span className="todo-icon todo-purple"><Icon name="box" size={17}/></span><span><b>库存预警</b><small>8 个 SKU 库存低于安全线</small></span><strong>8</strong><Icon name="chevron" size={15}/></button></div></Panel></div>
    <div className="dashboard-grid bottom-grid"><Panel title="商品表现" action={<button className="link-button" onClick={() => onNavigate("products")}>管理商品 <Icon name="arrow" size={14}/></button>}><div className="product-performance"><div className="performance-head"><span>商品</span><span>销量</span><span>成交额</span></div>{merchantProducts.slice(0, 4).map((product) => <div className="performance-row" key={product.id}><div className="product-cell"><div className={`product-thumb thumb-${product.accent}`}>{product.cover}</div><span>{product.title}</span></div><b>{product.sold}</b><strong>{compactMoney(product.sold * product.price)}</strong></div>)}</div></Panel><Panel title="快捷操作"><div className="quick-actions"><button onClick={() => onNavigate("clearance")}><span className="quick-icon quick-blue"><Icon name="box" size={19}/></span><b>发布清仓商品</b><small>尾货、闲置设备</small></button><button onClick={() => onNavigate("wholesale")}><span className="quick-icon quick-purple"><Icon name="box" size={19}/></span><b>发布批发商品</b><small>设置 SKU 和阶梯价</small></button><button onClick={() => onNavigate("orders")}><span className="quick-icon quick-orange"><Icon name="truck" size={19}/></span><b>处理订单</b><small>发货或安排自提</small></button><button onClick={() => onNavigate("quotes")}><span className="quick-icon quick-green"><Icon name="clipboard" size={19}/></span><b>回复询价</b><small>给买家一个好报价</small></button></div></Panel></div>
  </div>;
}

function OrderMiniTable({ orders }: { orders: Order[] }) {
  return <div className="mini-order-table"><div className="table-head"><span>订单号</span><span>买家</span><span>金额</span><span>状态</span></div>{orders.map((order) => <div className="table-row" key={order.id}><b>{order.id.slice(-8)}</b><span>{order.buyer}</span><strong>{money(order.amount)}</strong><StatusBadge status={order.status}/></div>)}</div>;
}

function ProductThumb({ product, large = false }: { product: Product; large?: boolean }) { return <div className={`product-thumb ${large ? "thumb-large" : ""} thumb-${product.accent}`}><span>{product.cover}</span><i>{product.mode === "clearance" ? "清仓" : "批发"}</i></div>; }

function ProductPage({ mode, products, isPlatform, merchantId, onSave, onStatus, onNavigate }: { mode: ProductMode | "all"; products: Product[]; isPlatform: boolean; merchantId?: string; onSave: (product: Product) => void; onStatus: (product: Product, status: ProductStatus) => void; onNavigate: (section: Section) => void }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("全部状态");
  const [editor, setEditor] = useState<{ open: boolean; mode: ProductMode }>({ open: false, mode: mode === "wholesale" ? "wholesale" : "clearance" });
  const filtered = products.filter((product) => (mode === "all" || product.mode === mode) && (!query || `${product.title}${product.merchantName}${product.category}`.includes(query)) && (status === "全部状态" || productStatusLabel[product.status] === status));
  const title = isPlatform ? (mode === "clearance" ? "企业清仓审核" : mode === "wholesale" ? "批发商品审核" : "类目与商品") : (mode === "clearance" ? "企业清仓" : "批发商品");
  const desc = isPlatform ? "审核商品信息，确保买家看到的内容真实清楚。" : (mode === "clearance" ? "管理尾货、闲置资产和二手商业设备。" : "管理 SKU、起批量和阶梯价格。");
  const openEditor = () => setEditor({ open: true, mode: mode === "wholesale" ? "wholesale" : "clearance" });
  return <div className="list-page"><PageTitle eyebrow={isPlatform ? "PRODUCT REVIEW" : mode === "clearance" ? "CLEARANCE" : "WHOLESALE"} title={title} desc={desc} action={!isPlatform && <button className="btn btn-primary" onClick={openEditor}><Icon name="plus" size={16}/>{mode === "clearance" ? "发布清仓商品" : "发布批发商品"}</button>}>{isPlatform && <button className="btn btn-secondary" onClick={() => onNavigate("products")}><Icon name="filter" size={16}/>类目设置</button>}</PageTitle>
    <div className="filter-bar"><div className="filter-search"><Icon name="search" size={17}/><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索商品名称、商家或类目" /></div><select value={status} onChange={(e) => setStatus(e.target.value)}><option>全部状态</option><option>已上架</option><option>待审核</option><option>需修改</option><option>已下架</option></select><select defaultValue="全部类目"><option>全部类目</option><option>商用设备</option><option>商用家具</option><option>家居百货</option><option>餐饮耗材</option></select><button className="btn btn-light"><Icon name="filter" size={16}/>更多筛选</button><span className="filter-spacer"/><button className="icon-text-button"><Icon name="download" size={15}/>导出</button></div>
    <div className="table-card"><div className="table-toolbar"><div className="table-tabs"><button className={status === "全部状态" ? "active" : ""} onClick={() => setStatus("全部状态")}>全部 <em>{filtered.length}</em></button><button className={status === "待审核" ? "active" : ""} onClick={() => setStatus("待审核")}>待审核 <em>{products.filter((p) => p.status === "PENDING_REVIEW" && (mode === "all" || p.mode === mode)).length}</em></button><button className={status === "已上架" ? "active" : ""} onClick={() => setStatus("已上架")}>已上架 <em>{products.filter((p) => p.status === "PUBLISHED" && (mode === "all" || p.mode === mode)).length}</em></button></div><div className="table-actions"><span>共 {filtered.length} 条</span><button className="icon-button"><Icon name="more" size={18}/></button></div></div><div className="data-table product-table"><div className="data-thead"><span className="check-cell"><input type="checkbox" aria-label="全选"/></span><span>商品信息</span><span>{isPlatform ? "商家" : "销售方式"}</span><span>{mode === "wholesale" ? "起批 / SKU" : "价格"}</span><span>库存 / 销量</span><span>状态</span><span>更新时间</span><span>操作</span></div>{filtered.map((product) => <div className="data-tr" key={product.id}><span className="check-cell"><input type="checkbox" aria-label={`选择${product.title}`}/></span><span className="product-info-cell"><ProductThumb product={product}/><span><b>{product.title}</b><small>{product.category} · {product.id}</small></span></span><span>{isPlatform ? <span className="merchant-inline"><Avatar text={product.merchantName}/>{product.merchantName}</span> : product.mode === "clearance" ? (product.saleMode === "TAKE_ALL" ? "整批全包" : "按件出售") : "同商家混批"}</span><span>{product.mode === "wholesale" ? <><b>≥ {product.minOrderQty}</b><small>{product.skuCount} 个 SKU</small></> : <><strong className="price-text">{money(product.price)}</strong><small>{product.saleMode === "TAKE_ALL" ? "整批价" : "单件价"}</small></>}</span><span><b>{product.stock.toLocaleString()}</b><small>已售 {product.sold.toLocaleString()}</small></span><span><StatusBadge status={product.status}/>{product.reason && <small className="warning-text">{product.reason}</small>}</span><span className="muted-text">{product.updatedAt}</span><span className="row-actions"><button className="link-button" onClick={() => setEditor({ open: true, mode: product.mode })}>查看</button>{isPlatform && product.status === "PENDING_REVIEW" && <button className="link-button link-green" onClick={() => onStatus(product, "PUBLISHED")}>通过</button>}{!isPlatform && product.status === "PUBLISHED" && <button className="link-button link-red" onClick={() => onStatus(product, "SUSPENDED")}>下架</button>}<button className="icon-button small"><Icon name="more" size={16}/></button></span></div>)}</div>{filtered.length === 0 && <EmptyState title="没有找到商品" desc="试试修改关键词或筛选条件"/>}</div>
    {editor.open && <ProductEditor mode={editor.mode} merchantId={merchantId} onClose={() => setEditor({ ...editor, open: false })} onSave={(product) => { onSave(product); setEditor({ ...editor, open: false }); }} />}
  </div>;
}

function ProductEditor({ mode, merchantId, onClose, onSave }: { mode: ProductMode; merchantId?: string; onClose: () => void; onSave: (product: Product) => void }) {
  const [step, setStep] = useState(1);
  const [title, setTitle] = useState(mode === "clearance" ? "" : "");
  const [category, setCategory] = useState(mode === "clearance" ? "商用设备" : "家居百货");
  const [price, setPrice] = useState(mode === "clearance" ? "" : "9.80");
  const [stock, setStock] = useState(mode === "clearance" ? "1" : "1000");
  const [saleMode, setSaleMode] = useState<"PIECE" | "TAKE_ALL">("PIECE");
  const [minOrderQty, setMinOrderQty] = useState("20");
  const [stepQty, setStepQty] = useState("10");
  const [condition, setCondition] = useState("全新库存");
  const [assetRef, setAssetRef] = useState("");
  const [defects, setDefects] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [liveError, setLiveError] = useState("");
  const [saved, setSaved] = useState(false);
  const fieldError = !title.trim() ? "请先填写商品名称" : !price || Number(price) <= 0 ? "请填写有效价格" : !stock || Number(stock) <= 0 ? "请填写库存" : "";
  const submit = async () => {
    if (fieldError) { setSaved(false); return; }
    if (api.isLive()) {
      if (!merchantId) { setLiveError("当前账号没有可经营的商家"); return; }
      if (!imageFile) { setLiveError("请上传至少一张商品图片"); return; }
      if (mode === "clearance" && (!assetRef.trim() || !defects.trim())) { setLiveError("清仓商品需要填写资产编号和瑕疵说明"); return; }
      setLiveError(""); setBusy(true);
      try {
        const evidence = await api.uploadEvidence(imageFile);
        const priceCents = Math.round(Number(price) * 100);
        let created: any;
        if (mode === "clearance") {
          const conditionCode = ({ "全新库存": "NEW_OVERSTOCK", "尾货积压": "MIXED_ASSETS", "闲置资产": "DISPLAY_SAMPLE", "二手设备": "USED_EQUIPMENT" } as Record<string, string>)[condition] ?? "OTHER";
          created = await api.createClearance({ merchantId, title, category, saleMode, assets: [{ assetRef: assetRef.trim(), name: title, quantity: saleMode === "TAKE_ALL" ? 1 : Number(stock), unit: "件" }], priceCents, negotiable: true, disclosure: { condition: conditionCode, defects, manufactureYear: null, publicLocation: "待补充公开地区", images: [evidence.id], handoverTerms: "物流或自提，具体以商家确认", afterSalesTerms: "按平台售后规则处理", policyVersion: "v2.1" }, deliveryMethods: ["SHIP", "PICKUP"], deliveryFeeCents: 0, expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() });
        } else {
          created = await api.createWholesale({ merchantId, spuId: `spu-${Date.now()}`, skuCode: `sku-${Date.now()}`, title, category, unit: "件", minOrderQty: Number(minOrderQty), purchaseStep: Number(stepQty), tiers: [{ threshold: 1, unitPriceCents: priceCents }, { threshold: Math.max(100, Number(minOrderQty)), unitPriceCents: Math.max(1, priceCents - 50) }], mixedGroupId: "", deliveryMethods: ["SHIP", "PICKUP"], deliveryFeeCents: 0, description: "请补充商品详情", images: [evidence.id], stock: Number(stock) });
        }
        const product: Product = { id: created.id, listingId: created.id, title, mode, status: "PENDING_REVIEW", merchantId, merchantName: "当前商家", category, price: Number(price), stock: Number(stock), sold: 0, updatedAt: "刚刚", cover: mode === "clearance" ? "新" : "批", accent: mode === "clearance" ? "steel" : "mint", saleMode: mode === "clearance" ? saleMode : undefined, condition: mode === "clearance" ? condition : undefined, minOrderQty: mode === "wholesale" ? Number(minOrderQty) : undefined, purchaseStep: mode === "wholesale" ? Number(stepQty) : undefined, skuCount: mode === "wholesale" ? 1 : undefined };
        onSave(product); setSaved(true);
      } catch (cause) { setLiveError(cause instanceof Error ? cause.message : "提交失败，请检查字段和图片"); }
      finally { setBusy(false); }
      return;
    }
    const product: Product = { id: `p-${Date.now()}`, title, mode, status: "PENDING_REVIEW", merchantId: "m-001", merchantName: "华东商用设备仓", category, price: Number(price), stock: Number(stock), sold: 0, updatedAt: "刚刚", cover: mode === "clearance" ? "新" : "批", accent: mode === "clearance" ? "steel" : "mint", saleMode: mode === "clearance" ? saleMode : undefined, condition: mode === "clearance" ? condition : undefined, minOrderQty: mode === "wholesale" ? Number(minOrderQty) : undefined, purchaseStep: mode === "wholesale" ? Number(stepQty) : undefined, skuCount: mode === "wholesale" ? 1 : undefined };
    onSave(product);
  };
  return <div className="modal-backdrop"><div className="editor-modal"><div className="modal-header"><div><span className="eyebrow">{mode === "clearance" ? "CLEARANCE LISTING" : "WHOLESALE LISTING"}</span><h2>{mode === "clearance" ? "发布清仓商品" : "发布批发商品"}</h2></div><button className="icon-button" onClick={onClose}><Icon name="close" size={20}/></button></div><div className="stepper"><div className={step >= 1 ? "step active" : "step"}><i>1</i><span>基本信息</span></div><div className="step-line"/><div className={step >= 2 ? "step active" : "step"}><i>2</i><span>{mode === "clearance" ? "资产与交付" : "规格与价格"}</span></div><div className="step-line"/><div className={step >= 3 ? "step active" : "step"}><i>3</i><span>预览提交</span></div></div><div className="editor-body">{step === 1 && <div className="editor-section"><div className="section-tip"><Icon name="question" size={17}/><span>买家会先看到商品名称、类目和主图，尽量用简单的话说清楚卖什么。</span></div><div className="form-grid"><label className="form-field full"><span>商品名称 <em>*</em></span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={mode === "clearance" ? "例如：商用四门冷柜 2024 年库存尾货" : "例如：家用收纳箱 透明款 60L"}/><small>建议包含品牌、规格和商品状态，最多 60 个字</small></label><label className="form-field"><span>商品类目 <em>*</em></span><select value={category} onChange={(e) => setCategory(e.target.value)}><option>商用设备</option><option>商用家具</option><option>家居百货</option><option>餐饮耗材</option><option>展示陈列</option></select></label><label className="form-field"><span>主图 <em>*</em></span><label className="upload-box"><input type="file" accept="image/png,image/jpeg" onChange={(event) => setImageFile(event.target.files?.[0] ?? null)} hidden/><Icon name="plus" size={22}/><span>{imageFile ? imageFile.name : "上传图片"}</span><small>PNG/JPG，最大 2MiB</small></label></label></div><div className="form-section-title">商品图片</div><div className="upload-grid"><div className="upload-box upload-main"><Icon name="plus" size={22}/><span>添加主图</span><small>第一张作为封面</small></div><div className="upload-box"><Icon name="plus" size={20}/><span>添加图片</span></div><div className="upload-box"><Icon name="plus" size={20}/><span>添加图片</span></div></div></div>}{step === 2 && mode === "clearance" && <div className="editor-section"><div className="mode-selector"><button className={saleMode === "PIECE" ? "selected" : ""} onClick={() => setSaleMode("PIECE")}><span className="mode-icon"><Icon name="box" size={19}/></span><span><b>按件出售</b><small>每件单独定价，买家可以选择数量</small></span><i>{saleMode === "PIECE" ? "✓" : ""}</i></button><button className={saleMode === "TAKE_ALL" ? "selected" : ""} onClick={() => setSaleMode("TAKE_ALL")}><span className="mode-icon mode-purple"><Icon name="shop" size={19}/></span><span><b>整批全包</b><small>整批资产一起出售，只能一次买下</small></span><i>{saleMode === "TAKE_ALL" ? "✓" : ""}</i></button></div><div className="form-grid"><label className="form-field"><span>{saleMode === "PIECE" ? "单件价格" : "整批价格"} <em>*</em></span><div className="input-prefix"><i>¥</i><input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" inputMode="decimal"/></div></label><label className="form-field"><span>{saleMode === "PIECE" ? "可售数量" : "批次数量"} <em>*</em></span><input value={stock} onChange={(e) => setStock(e.target.value)} type="number" min="1"/><small>{saleMode === "TAKE_ALL" ? "整批商品固定为 1 批" : "只能填写整数"}</small></label><label className="form-field"><span>商品状态</span><select value={condition} onChange={(e) => setCondition(e.target.value)}><option>全新库存</option><option>尾货积压</option><option>闲置资产</option><option>二手设备</option></select></label><label className="form-field"><span>交付方式</span><div className="check-group"><label><input type="checkbox" defaultChecked/>物流配送</label><label><input type="checkbox" defaultChecked/>到店自提</label></div></label></div><label className="form-field full"><span>资产编号 <em>*</em></span><input value={assetRef} onChange={(event) => setAssetRef(event.target.value)} placeholder="例如：EQ-2026-0001"/></label><label className="form-field full"><span>成色与瑕疵说明 <em>*</em></span><textarea value={defects} onChange={(event) => setDefects(event.target.value)} placeholder="请写清楚使用情况、外观瑕疵、是否能正常使用以及买家需要注意的事项。" rows={4}/></label><div className="section-tip tip-orange"><Icon name="shield" size={17}/><span>请如实填写商品状态。发布后会进入平台审核，审核通过后才会展示给买家。</span></div></div>}{step === 2 && mode === "wholesale" && <div className="editor-section"><div className="form-grid"><label className="form-field"><span>基础价格 <em>*</em></span><div className="input-prefix"><i>¥</i><input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00"/></div></label><label className="form-field"><span>可售库存 <em>*</em></span><input value={stock} onChange={(e) => setStock(e.target.value)} type="number" min="1"/></label><label className="form-field"><span>起批量 <em>*</em></span><div className="input-suffix"><input value={minOrderQty} onChange={(e) => setMinOrderQty(e.target.value)} type="number"/><i>件起</i></div></label><label className="form-field"><span>购买倍数 <em>*</em></span><div className="input-suffix"><input value={stepQty} onChange={(e) => setStepQty(e.target.value)} type="number"/><i>件/份</i></div></label></div><div className="form-section-title row-title"><span>规格与 SKU</span><button className="text-button"><Icon name="plus" size={15}/>添加规格</button></div><div className="sku-editor"><div className="sku-head"><span>颜色</span><span>规格</span><span>SKU 编码</span><span>价格</span><span>库存</span><span>操作</span></div>{["透明款 / 60L", "白色款 / 60L", "透明款 / 100L"].map((sku, index) => <div className="sku-row" key={sku}><input value={sku.split(" / ")[0]} readOnly/><input value={sku.split(" / ")[1]} readOnly/><input defaultValue={`SH-${index + 1}001`}/><input defaultValue={index === 0 ? price : (Number(price || 0) + index).toFixed(2)}/><input defaultValue={index === 0 ? stock : "600"}/><button className="icon-button small"><Icon name="more" size={16}/></button></div>)}</div><div className="tier-table"><div className="form-section-title"><span>阶梯价格</span><small>每个 SKU 可以单独设置</small></div><div className="tier-row tier-head"><span>购买数量</span><span>单价</span><span>节省</span></div>{[[20, price || "9.80", ""], [100, "8.90", "9%"], [500, "7.80", "20%"]].map(([qty, amount, save]) => <div className="tier-row" key={qty}><span>≥ {qty} 件</span><input defaultValue={amount as string}/><span className="save-tag">{save || "基础价"}</span></div>)}</div></div>}{step === 3 && <div className="editor-section preview-section"><div className="preview-title"><span>买家看到的样子</span><span className="preview-chip">{modeLabel[mode]}</span></div><div className="buyer-preview"><ProductThumb product={{ id: "preview", title: title || "商品名称", mode, status: "PENDING_REVIEW", merchantId: "m-001", merchantName: "华东商用设备仓", category, price: Number(price) || 0, stock: Number(stock) || 0, sold: 0, updatedAt: "刚刚", cover: mode === "clearance" ? "新" : "批", accent: mode === "clearance" ? "steel" : "mint" }} large/><div><h3>{title || "商品名称"}</h3><div className="preview-price">{money(Number(price) || 0)} <small>{mode === "clearance" && saleMode === "TAKE_ALL" ? "整批价" : "起"}</small></div><p>{mode === "clearance" ? `${condition} · ${saleMode === "TAKE_ALL" ? "整批全包" : "按件出售"}` : `起批 ${minOrderQty} 件 · 每次加购 ${stepQty} 件`}</p><div className="preview-skeleton"><i/><i/><i/></div></div></div><div className="preview-checks"><div><Icon name="check" size={16}/><span>商品信息已填写</span></div><div><Icon name="check" size={16}/><span>{mode === "clearance" ? "成色和交付已说明" : "起批和阶梯价已设置"}</span></div><div><Icon name="check" size={16}/><span>提交后进入平台审核</span></div></div>{fieldError && <div className="form-error"><Icon name="question" size={16}/>{fieldError}</div>}{liveError && <div className="form-error"><Icon name="question" size={16}/>{liveError}</div>}</div>}</div><div className="modal-footer"><button className="btn btn-secondary" onClick={step === 1 ? onClose : () => setStep(step - 1)}>{step === 1 ? "取消" : "上一步"}</button><div className="footer-right">{step < 3 ? <button className="btn btn-primary" onClick={() => setStep(step + 1)}>下一步 <Icon name="arrow" size={15}/></button> : <button className="btn btn-primary" onClick={submit} disabled={!!fieldError || busy}>{api.isLive() ? (busy ? "提交中…" : "提交审核") : saved ? "已提交" : "提交审核"}</button>}</div></div></div></div>;
}

function OrdersPage({ orders, isPlatform, merchantName, onNotify }: { orders: Order[]; isPlatform: boolean; merchantName?: string; onNotify: (text: string, tone?: ToastMessage["tone"]) => void }) {
  const [tab, setTab] = useState("全部订单");
  const [query, setQuery] = useState("");
  const tabs = ["全部订单", "待付款", "待发货", "配送中", "售后中", "已完成"];
  const visible = orders.filter((order) => (tab === "全部订单" || order.status === tab) && (!query || `${order.id}${order.buyer}${order.item}`.includes(query)));
  const pendingShipments = orders.filter((order) => order.status === "待发货").length;
  const afterSales = orders.filter((order) => order.status === "售后中").length;
  const paidAmount = orders.filter((order) => order.status !== "待付款").reduce((sum, order) => sum + order.amount, 0);
  return <div className="list-page"><PageTitle eyebrow="TRADE ORDERS" title={isPlatform ? "订单监管" : "交易订单"} desc={isPlatform ? "查看全平台交易状态，及时处理异常订单。" : "跟进订单、发货和自提核销。"} action={<button className="btn btn-secondary"><Icon name="download" size={16}/>导出订单</button>} /><div className="order-summary"><div><span>订单总数</span><b>{orders.length}</b><em>已载入</em></div><div><span>待发货</span><b>{pendingShipments}</b><em className="warn">需要处理</em></div><div><span>售后中</span><b>{afterSales}</b><em className="danger">请及时回复</em></div><div><span>成交额</span><b>{money(paidAmount)}</b><em>按当前数据</em></div></div><div className="filter-bar"><div className="filter-search"><Icon name="search" size={17}/><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索订单号、买家或商品" /></div><select defaultValue="全部场景"><option>全部场景</option><option>企业清仓</option><option>批发市场</option></select><button className="btn btn-light"><Icon name="calendar" size={16}/>近 30 天</button></div><div className="table-card"><div className="table-tabs large-tabs">{tabs.map((item) => <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}<em>{item === "全部订单" ? visible.length : orders.filter((order) => order.status === item).length}</em></button>)}</div><div className="data-table orders-table"><div className="data-thead"><span>订单信息</span><span>买家</span><span>商品</span><span>订单金额</span><span>交付方式</span><span>状态</span><span>下单时间</span><span>操作</span></div>{visible.map((order) => <div className="data-tr" key={order.id}><span><b>{order.id}</b><small>{modeLabel[order.mode]}</small></span><span className="buyer-cell"><Avatar text={order.buyer}/>{order.buyer}</span><span className="order-item-cell">{order.item}</span><span><strong className="price-text">{money(order.amount)}</strong></span><span><span className="delivery-tag"><Icon name={order.delivery === "自提" ? "shop" : "truck"} size={14}/>{order.delivery}</span></span><span><StatusBadge status={order.status}/></span><span className="muted-text">{order.createdAt}</span><span className="row-actions"><button className="link-button" onClick={() => onNotify(`已打开订单 ${order.id}`)}>查看详情</button>{order.status === "待发货" && <button className="link-button link-green" onClick={() => onNotify("已打开发货面板", "info")}>去发货</button>}</span></div>)}</div>{visible.length === 0 && <EmptyState title="没有匹配订单" desc="换个状态或关键词试试"/>}</div></div>;
}

function MerchantsPage({ merchants, onNotify }: { merchants: Merchant[]; onNotify: (text: string, tone?: ToastMessage["tone"]) => void }) {
  const [tab, setTab] = useState("全部商家");
  const [query, setQuery] = useState("");
  const visible = merchants.filter((merchant) => (tab === "全部商家" || (tab === "待审核" && merchant.status === "PENDING") || (tab === "经营中" && merchant.status === "ACTIVE") || (tab === "已暂停" && merchant.status === "SUSPENDED")) && (!query || `${merchant.name}${merchant.owner}${merchant.category}`.includes(query)));
  const active = merchants.filter((m) => m.status === "ACTIVE").length;
  const pending = merchants.filter((m) => m.status === "PENDING").length;
  const suspended = merchants.filter((m) => m.status === "SUSPENDED").length;
  return <div className="list-page"><PageTitle eyebrow="MERCHANTS" title="商家与店铺" desc="审核入驻申请，管理商家经营状态和店铺资料。" action={<button className="btn btn-primary" onClick={() => onNotify("入驻审核流程已打开", "info")}><Icon name="plus" size={16}/>查看入驻申请</button>} /><div className="merchant-kpis"><div><span>商家总数</span><b>{merchants.length}</b><small>按当前数据统计</small></div><div><span>经营中</span><b>{active}</b><small>占比 <em>{merchants.length ? `${(active / merchants.length * 100).toFixed(1)}%` : "0%"}</em></small></div><div><span>待审核</span><b>{pending}</b><small className="warn-text">需要处理</small></div><div><span>已暂停</span><b>{suspended}</b><small className="danger-text">请关注</small></div></div><div className="filter-bar"><div className="filter-search"><Icon name="search" size={17}/><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索商家名称、负责人或类目" /></div><select defaultValue="全部类目"><option>全部类目</option><option>商用设备</option><option>家居百货</option><option>工业耗材</option></select><button className="btn btn-light"><Icon name="filter" size={16}/>筛选</button></div><div className="table-card"><div className="table-tabs large-tabs">{["全部商家", "待审核", "经营中", "已暂停"].map((item) => <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}<em>{item === "全部商家" ? merchants.length : item === "待审核" ? pending : item === "经营中" ? active : suspended}</em></button>)}</div><div className="data-table merchants-table"><div className="data-thead"><span>商家</span><span>负责人</span><span>经营类目</span><span>商品数</span><span>成交额</span><span>状态</span><span>入驻时间</span><span>操作</span></div>{visible.map((merchant) => <div className="data-tr" key={merchant.id}><span className="merchant-cell"><Avatar text={merchant.logo}/><span><b>{merchant.name}</b><small>{merchant.id}</small></span></span><span>{merchant.owner}</span><span>{merchant.category}</span><span>{merchant.products}</span><span><strong>{compactMoney(merchant.paidAmount)}</strong></span><span><StatusBadge status={merchant.status === "ACTIVE" ? "经营中" : merchant.status === "PENDING" ? "待审核" : "已暂停"}/></span><span className="muted-text">{merchant.joinedAt}</span><span className="row-actions"><button className="link-button" onClick={() => onNotify(`已打开 ${merchant.name} 详情`)}>查看</button>{merchant.status === "PENDING" && <button className="link-button link-green" onClick={() => onNotify("审核通过，已通知商家", "success")}>审核</button>}<button className="icon-button small"><Icon name="more" size={16}/></button></span></div>)}</div>{visible.length === 0 && <EmptyState title="没有找到商家"/>}</div></div>;
}

function QuotesPage({ quotes, onNotify }: { quotes: Quote[]; onNotify: (text: string, tone?: ToastMessage["tone"]) => void }) {
  return <div className="list-page"><PageTitle eyebrow="QUOTES" title="询价与报价" desc="及时回复买家，报价不会自动锁定库存。" action={<button className="btn btn-secondary"><Icon name="filter" size={16}/>筛选</button>} /><div className="quote-banner"><div className="quote-banner-icon"><Icon name="clipboard" size={22}/></div><div><b>有 {quotes.filter((quote) => quote.status === "待回复").length} 个询价等待回复</b><span>建议在 24 小时内给出明确报价，买家接受后再进入下单。</span></div><button className="btn btn-primary" onClick={() => onNotify("已定位到待回复询价", "info")}>先处理待回复</button></div><div className="table-card"><div className="table-tabs large-tabs"><button className="active">全部询价 <em>{quotes.length}</em></button><button>待回复 <em>{quotes.filter((q) => q.status === "待回复").length}</em></button><button>已报价 <em>{quotes.filter((q) => q.status === "已报价").length}</em></button><button>已接受 <em>{quotes.filter((q) => q.status === "已接受").length}</em></button></div><div className="data-table quotes-table"><div className="data-thead"><span>询价信息</span><span>买家</span><span>数量</span><span>买家期望</span><span>状态</span><span>有效期</span><span>操作</span></div>{quotes.map((quote) => <div className="data-tr" key={quote.id}><span><b>{quote.product}</b><small>{quote.id}</small></span><span className="buyer-cell"><Avatar text={quote.buyer}/>{quote.buyer}</span><span>{quote.quantity} 件</span><span className="price-text">{money(quote.target)}</span><span><StatusBadge status={quote.status}/></span><span className="muted-text">{quote.expires}</span><span className="row-actions"><button className="link-button link-green" onClick={() => onNotify(quote.status === "待回复" ? "报价面板已打开" : "询价详情已打开", "info")}>{quote.status === "待回复" ? "去报价" : "查看"}</button></span></div>)}</div></div></div>;
}

function InventoryPage({ products, merchantId, onNotify }: { products: Product[]; merchantId?: string; onNotify: (text: string, tone?: ToastMessage["tone"]) => void }) {
  const wholesale = products.filter((item) => item.mode === "wholesale");
  const available = wholesale.reduce((sum, product) => sum + product.stock, 0);
  const warnings = wholesale.filter((product) => product.stock < 100).length;
  return <div className="list-page"><PageTitle eyebrow="INVENTORY" title="库存与价格" desc="盘点库存、调整价格，改价后商品会重新审核。" action={<button className="btn btn-primary" onClick={() => onNotify("盘点操作已打开", "info")}><Icon name="plus" size={16}/>库存盘点</button>} /><div className="inventory-cards"><div><span>可售库存总量</span><b>{available.toLocaleString()}</b><small>按当前商品统计</small></div><div><span>库存预警</span><b className="warn-text">{warnings}</b><small>低于安全库存</small></div><div><span>商品 SKU 数</span><b>{wholesale.reduce((sum, product) => sum + (product.skuCount ?? 0), 0)}</b><small>当前可管理</small></div><div><span>待审核改价</span><b className="danger-text">{wholesale.filter((product) => product.status === "PENDING_REVIEW").length}</b><small>平台审核中</small></div></div><div className="table-card"><div className="filter-bar inner-filter"><div className="filter-search"><Icon name="search" size={17}/><input placeholder="搜索 SKU、商品名称" /></div><select defaultValue="全部库存"><option>全部库存</option><option>库存预警</option><option>库存充足</option></select><button className="btn btn-light"><Icon name="filter" size={16}/>更多筛选</button></div><div className="data-table inventory-table"><div className="data-thead"><span>商品 / SKU</span><span>当前价格</span><span>起批 / 步进</span><span>可售库存</span><span>预警线</span><span>更新时间</span><span>操作</span></div>{wholesale.map((product, index) => <div className="data-tr" key={product.id}><span className="product-info-cell"><ProductThumb product={product}/><span><b>{product.title}</b><small>{product.skuCount} 个 SKU · {product.id}</small></span></span><span><strong className="price-text">{money(product.price)}</strong><small>基础价</small></span><span>≥ {product.minOrderQty} / 每次 {product.purchaseStep}</span><span><b className={product.stock < 1000 ? "warning-text" : ""}>{product.stock.toLocaleString()}</b><small>已售 {product.sold.toLocaleString()}</small></span><span>100</span><span className="muted-text">{product.updatedAt || `第 ${index + 1} 条`}</span><span className="row-actions"><button className="link-button" onClick={() => onNotify("库存编辑器已打开", "info")}>调整库存</button><button className="link-button link-blue" onClick={() => onNotify("价格编辑器已打开", "info")}>改价格</button></span></div>)}</div></div></div>;
}

function AfterSalesPage({ isPlatform, items: liveItems, onNotify }: { isPlatform: boolean; items?: AfterSalesItem[]; onNotify: (text: string, tone?: ToastMessage["tone"]) => void }) {
  const items: AfterSalesItem[] = api.isLive() ? (liveItems ?? []) : [{ id: "AS-20261116003", order: "YL202611150021", buyer: "宁波拾光便利店", item: "不锈钢操作台与货架整批", reason: "与描述不符", status: "待处理", time: "今天 10:20" }, { id: "AS-20261115008", order: "YL202611130006", buyer: "青岛麦田咖啡", item: "二手立式冰柜 500L", reason: "商品有运输损伤", status: "平台介入", time: "昨天 16:42" }, { id: "AS-20261114002", order: "YL202611140009", buyer: "王女士", item: "黑色展示架", reason: "少发 2 件", status: "已处理", time: "11-14 11:30" }];
  const pending = items.filter((item) => item.status === "待处理").length;
  const disputed = items.filter((item) => item.status === "平台介入").length;
  return <div className="list-page"><PageTitle eyebrow="AFTER-SALES" title={isPlatform ? "售后与纠纷" : "售后服务"} desc={isPlatform ? "审核退款申请，处理买卖双方无法解决的纠纷。" : "查看售后申请，按订单事实处理退款和退货。"} action={<button className="btn btn-secondary"><Icon name="filter" size={16}/>筛选</button>} /><div className="after-sales-cards"><div><span>待处理</span><b>{pending}</b><small>按当前数据统计</small></div><div><span>平台介入</span><b>{disputed}</b><small>等待判定</small></div><div><span>退款金额</span><b>—</b><small>{api.isLive() ? "待接入售后读模型" : "演示数据"}</small></div><div><span>处理及时率</span><b>—</b><small>{api.isLive() ? "待接入售后读模型" : "演示数据"}</small></div></div><div className="table-card"><div className="table-tabs large-tabs"><button className="active">全部 <em>{items.length}</em></button><button>待处理 <em>{pending}</em></button><button>平台介入 <em>{disputed}</em></button><button>已处理 <em>{items.filter((item) => item.status === "已处理").length}</em></button></div>{items.length === 0 ? <EmptyState title="暂无售后数据" desc={api.isLive() ? "后端售后读模型接入后会显示真实案件" : "暂无演示案件"}/> : <div className="data-table aftersales-table"><div className="data-thead"><span>售后单</span><span>订单 / 买家</span><span>商品</span><span>申请原因</span><span>状态</span><span>申请时间</span><span>操作</span></div>{items.map((item) => <div className="data-tr" key={item.id}><span><b>{item.id}</b><small>{item.order}</small></span><span className="buyer-cell"><Avatar text={item.buyer}/>{item.buyer}</span><span>{item.item}</span><span>{item.reason}</span><span><StatusBadge status={item.status}/></span><span className="muted-text">{item.time}</span><span className="row-actions"><button className="link-button" onClick={() => onNotify("售后详情已打开", "info")}>{item.status === "已处理" ? "查看" : "去处理"}</button></span></div>)}</div>}</div></div>;
}

function PermissionsPage({ isPlatform, liveUser, onNotify }: { isPlatform: boolean; liveUser?: LiveUser | null; onNotify: (text: string, tone?: ToastMessage["tone"]) => void }) {
  const [roleModal, setRoleModal] = useState(false);
  const [roleName, setRoleName] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [rolePermission, setRolePermission] = useState("platform.catalog.manage");
  const [roleBusy, setRoleBusy] = useState(false);
  const liveRoles = isPlatform ? (liveUser?.platformRoles ?? []) : (liveUser?.merchants[0]?.roles ?? []);
  const livePermissions = isPlatform ? (liveUser?.permissions ?? []) : (liveUser?.merchants[0]?.permissions ?? []);
  const roles = api.isLive() ? [{ name: liveRoles.length ? liveRoles.join(" / ") : "当前账号", scope: isPlatform ? "平台" : (liveUser?.merchants[0]?.name ?? "当前商家"), members: 1, permissions: livePermissions.length, color: "blue" }] : isPlatform ? [{ name: "平台管理员", scope: "平台", members: 2, permissions: 38, color: "blue" }, { name: "商品审核员", scope: "平台", members: 4, permissions: 12, color: "purple" }, { name: "财务核验员", scope: "平台", members: 2, permissions: 9, color: "orange" }, { name: "售后专员", scope: "平台", members: 3, permissions: 11, color: "green" }] : [{ name: "店铺负责人", scope: "华东商用设备仓", members: 1, permissions: 24, color: "blue" }, { name: "商品管理员", scope: "华东商用设备仓", members: 2, permissions: 12, color: "purple" }, { name: "订单专员", scope: "华东商用设备仓", members: 3, permissions: 9, color: "orange" }, { name: "售后专员", scope: "华东商用设备仓", members: 1, permissions: 8, color: "green" }];
  const createRole = async (event: FormEvent) => {
    event.preventDefault();
    if (!roleName.trim() || !roleCode.trim()) { onNotify("请填写角色名称和编码", "warning"); return; }
    setRoleBusy(true);
    try {
      if (api.isLive()) {
        await api.runCommand("role.create", { scopeType: isPlatform ? "PLATFORM" : "MERCHANT", scopeId: isPlatform ? "" : liveUser?.merchants[0]?.id ?? "", code: roleCode.trim().toUpperCase(), name: roleName.trim(), permissions: [rolePermission] });
        onNotify("角色已创建，下一次刷新后显示", "success");
      } else onNotify("演示角色已创建", "success");
      setRoleModal(false); setRoleName(""); setRoleCode("");
    } catch (cause) { onNotify(cause instanceof Error ? cause.message : "角色创建失败", "warning"); }
    finally { setRoleBusy(false); }
  };
  return <div className="list-page"><PageTitle eyebrow="ACCESS CONTROL" title={isPlatform ? "角色与权限" : "员工与权限"} desc={isPlatform ? "按岗位分配权限，平台角色和商家角色相互隔离。" : "给员工分配岗位，只能看到需要处理的内容。"} action={<button className="btn btn-primary" onClick={() => setRoleModal(true)}><Icon name="plus" size={16}/>新建角色</button>} /><div className="permission-notice"><div className="notice-icon"><Icon name="shield" size={18}/></div><div><b>权限调整会立即生效</b><span>菜单只是入口，服务端还会再次校验。商家成员无法访问平台审核和其他商家的订单。</span></div><Icon name="question" size={17}/></div><div className="role-grid">{roles.map((role) => <div className="role-card" key={role.name}><div className={`role-avatar role-${role.color}`}><Icon name="users" size={21}/></div><div className="role-body"><div className="role-title"><b>{role.name}</b><button className="icon-button small"><Icon name="more" size={16}/></button></div><span className="role-scope">{role.scope}</span><div className="role-meta"><span><b>{role.members}</b> 人员</span><span><b>{role.permissions}</b> 项权限</span></div><button className="role-edit" onClick={() => onNotify(`${role.name}权限已打开`, "info")}>管理权限 <Icon name="arrow" size={14}/></button></div></div>)}</div><Panel title="最近的权限变更" action={<button className="link-button">查看全部 <Icon name="arrow" size={14}/></button>}><div className="audit-list"><div><Avatar text="管"/><span><b>平台管理员</b> 给 <strong>商品审核员</strong> 增加了“审核清仓商品”权限<small>今天 10:24 · 变更成功</small></span></div><div><Avatar text="华"/><span><b>华东设备仓</b> 邀请 <strong>陈小雨</strong> 加入店铺，职位为“订单专员”<small>昨天 17:08 · 等待确认</small></span></div></div></Panel>{roleModal && <div className="modal-backdrop"><div className="editor-modal role-modal"><div className="modal-header"><div><span className="eyebrow">ROLE MANAGEMENT</span><h2>新建角色</h2></div><button className="icon-button" onClick={() => setRoleModal(false)}><Icon name="close" size={20}/></button></div><form className="editor-body" onSubmit={createRole}><label className="form-field"><span>角色名称 <em>*</em></span><input value={roleName} onChange={(event) => setRoleName(event.target.value)} placeholder="例如：库存编辑员" /></label><label className="form-field"><span>角色编码 <em>*</em></span><input value={roleCode} onChange={(event) => setRoleCode(event.target.value)} placeholder="例如：STOCK_EDITOR" /></label><label className="form-field"><span>首个权限</span><select value={rolePermission} onChange={(event) => setRolePermission(event.target.value)}>{(isPlatform ? ["platform.catalog.manage", "platform.order.read", "platform.aftersales.decide", "platform.payment.verify"] : ["merchant.inventory.adjust", "merchant.order.ship", "merchant.quote.reply", "merchant.aftersales.review"]).map((permission) => <option key={permission}>{permission}</option>)}</select></label><div className="section-tip"><Icon name="shield" size={17}/><span>权限码由服务端受控，角色创建后还需要绑定成员。</span></div><div className="modal-footer"><button type="button" className="btn btn-secondary" onClick={() => setRoleModal(false)}>取消</button><button className="btn btn-primary" disabled={roleBusy}>{roleBusy ? "保存中…" : "创建角色"}</button></div></form></div></div>}</div>;
}

function SettingsPage({ onNotify }: { onNotify: (text: string, tone?: ToastMessage["tone"]) => void }) {
  return <div className="list-page"><PageTitle eyebrow="SETTINGS" title="系统设置" desc="管理店铺资料、通知偏好和操作记录。" /><div className="settings-grid"><Panel title="店铺资料"><div className="settings-form"><label className="form-field"><span>店铺名称</span><input defaultValue="华东商用设备仓" /></label><label className="form-field"><span>客服电话</span><input defaultValue="400-820-1688" /></label><label className="form-field full"><span>店铺简介</span><textarea defaultValue="专注商用设备清仓与餐饮空间资产处置，为买家提供真实库存和透明交付信息。" rows={4}/></label><button className="btn btn-primary" onClick={() => onNotify("店铺资料已保存", "success")}>保存修改</button></div></Panel><Panel title="通知设置"><div className="toggle-list"><label><span><b>新订单提醒</b><small>有买家下单时通知店铺负责人</small></span><input type="checkbox" defaultChecked/><i/></label><label><span><b>询价提醒</b><small>有买家发起询价时通知报价人员</small></span><input type="checkbox" defaultChecked/><i/></label><label><span><b>售后提醒</b><small>有新的售后申请时通知售后人员</small></span><input type="checkbox" defaultChecked/><i/></label><label><span><b>库存预警</b><small>库存低于安全线时通知库存人员</small></span><input type="checkbox" defaultChecked/><i/></label></div></Panel></div></div>;
}

function BuyerApp({ products, onWorkspaceChange, onNotify }: { products: Product[]; onWorkspaceChange: (workspace: Workspace) => void; onNotify: (text: string, tone?: ToastMessage["tone"]) => void }) {
  const [tab, setTab] = useState<"home" | "clearance" | "wholesale" | "cart" | "orders">("home");
  const [detail, setDetail] = useState<Product | null>(null);
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<Product[]>([]);
  const [category, setCategory] = useState("全部");
  const visible = products.filter((product) => product.status === "PUBLISHED" && (!query || product.title.includes(query)) && (category === "全部" || product.category === category) && (tab === "home" || tab === "cart" || tab === "orders" || product.mode === tab));
  const addToCart = (product: Product) => { setCart((items) => items.some((item) => item.id === product.id) ? items : [...items, product]); onNotify("已加入进货车", "success"); };
  if (detail) return <div className="buyer-app"><div className="buyer-detail-top"><button onClick={() => setDetail(null)}><Icon name="back" size={20}/></button><b>商品详情</b><button onClick={() => setTab("cart")}><Icon name="cart" size={20}/>{cart.length > 0 && <i>{cart.length}</i>}</button></div><div className="buyer-detail-visual"><ProductThumb product={detail} large/><span className="detail-favorite"><Icon name="heart" size={19}/></span></div><div className="buyer-detail-body"><span className={`buyer-chip chip-${detail.mode}`}>{modeLabel[detail.mode]}</span><h1>{detail.title}</h1><div className="buyer-detail-price">{money(detail.price)}{detail.mode === "wholesale" && <small>起</small>}</div>{detail.mode === "clearance" ? <div className="detail-facts"><span><b>{detail.condition}</b><small>商品状态</small></span><span><b>{detail.saleMode === "TAKE_ALL" ? "整批 1 批" : `${detail.stock} 件`}</b><small>可售数量</small></span><span><b>{detail.saleMode === "TAKE_ALL" ? "可议价" : "支持自提"}</b><small>交易方式</small></span></div> : <div className="wholesale-rule"><div><span>起批量</span><b>{detail.minOrderQty} 件</b></div><div><span>购买倍数</span><b>每次 {detail.purchaseStep} 件</b></div><div><span>阶梯价</span><b>满 100 件 ¥8.90</b></div></div>}<div className="buyer-info-card"><div><Icon name="shop" size={17}/><span><b>{detail.merchantName}</b><small>已经营 2 年 · 近 30 天成交 128 笔</small></span><Icon name="chevron" size={16}/></div><div><Icon name="shield" size={17}/><span><b>平台保障</b><small>商品信息经过审核，交易更安心</small></span><Icon name="chevron" size={16}/></div></div><div className="detail-description"><h3>商品说明</h3><p>{detail.mode === "clearance" ? "库存真实，图片为实物拍摄。下单前请确认尺寸、数量和交付方式，成色和瑕疵以页面说明为准。" : "支持同商家混批。不同数量对应不同单价，实际价格以结算页为准。"}</p></div></div><div className="buyer-detail-actions"><button className="buyer-cart-btn" onClick={() => addToCart(detail)}><Icon name="cart" size={19}/>加入进货车</button><button className="buyer-buy-btn" onClick={() => { addToCart(detail); setTab("cart"); setDetail(null); }}>立即购买</button></div></div>;
  return <div className="buyer-app"><header className="buyer-topbar"><div className="buyer-brand"><div className="buyer-logo">易</div><span>易富路</span></div><div className="buyer-top-actions"><button onClick={() => setTab("cart")}><Icon name="cart" size={20}/>{cart.length > 0 && <i>{cart.length}</i>}</button><button onClick={() => onWorkspaceChange("merchant")}><Icon name="user" size={20}/></button></div></header><div className="buyer-scroll"><div className="buyer-search"><Icon name="search" size={17}/><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜清仓、批发商品" /></div>{tab === "home" && <><div className="buyer-hero"><div><span>易富路 · 双板块</span><h1>好货，直接买</h1><p>企业清仓找实惠，批发进货更简单</p><div><button onClick={() => setTab("clearance")}>逛企业清仓 <Icon name="arrow" size={14}/></button><button className="ghost" onClick={() => setTab("wholesale")}>去批发市场 <Icon name="arrow" size={14}/></button></div></div><div className="hero-orb"><span>1688</span><small>优选货源</small></div></div><div className="buyer-entry-grid"><button onClick={() => setTab("clearance")}><span className="entry-icon entry-blue"><Icon name="box" size={23}/></span><span><b>企业清仓</b><small>尾货 · 闲置设备 · 整批资产</small></span><Icon name="arrow" size={15}/></button><button onClick={() => setTab("wholesale")}><span className="entry-icon entry-purple"><Icon name="shop" size={23}/></span><span><b>批发市场</b><small>起批 · 阶梯价 · 同店混批</small></span><Icon name="arrow" size={15}/></button></div><div className="buyer-section-head"><h2>精选好货</h2><button onClick={() => setTab("clearance")}>查看全部 <Icon name="arrow" size={14}/></button></div></>}{tab !== "home" && tab !== "cart" && tab !== "orders" && <><div className="buyer-page-title"><button onClick={() => setTab("home")}><Icon name="back" size={18}/></button><div><h1>{modeLabel[tab]}</h1><p>{tab === "clearance" ? "真实库存，按件或整批购买" : "起批更划算，同商家可以混批"}</p></div></div><div className="buyer-chips">{["全部", "商用设备", "商用家具", "家居百货", "餐饮耗材"].map((item) => <button className={category === item ? "active" : ""} key={item} onClick={() => setCategory(item)}>{item}</button>)}</div></>}{tab === "cart" ? <BuyerCart cart={cart} onBack={() => setTab("home")} onRemove={(id) => setCart((items) => items.filter((item) => item.id !== id))} onNotify={onNotify}/> : tab === "orders" ? <BuyerOrders/> : <div className="buyer-products">{visible.map((product) => <button className="buyer-product-card" key={product.id} onClick={() => setDetail(product)}><ProductThumb product={product}/><div className="buyer-product-body"><span className={`buyer-chip chip-${product.mode}`}>{modeLabel[product.mode]}</span><h3>{product.title}</h3><p>{product.mode === "clearance" ? `${product.condition} · ${product.saleMode === "TAKE_ALL" ? "整批全包" : "按件出售"}` : `起批 ${product.minOrderQty} 件 · 每次加 ${product.purchaseStep} 件`}</p><div><strong>{money(product.price)}</strong>{product.mode === "wholesale" && <small>起</small>}<span>已售 {product.sold}</span></div></div></button>)}{visible.length === 0 && <EmptyState title="暂时没有找到商品" desc="换个关键词或类目试试"/>}</div>}</div><nav className="buyer-bottom-nav"><button className={tab === "home" ? "active" : ""} onClick={() => setTab("home")}><Icon name="home" size={20}/><span>首页</span></button><button className={tab === "clearance" ? "active" : ""} onClick={() => setTab("clearance")}><Icon name="box" size={20}/><span>企业清仓</span></button><button className={tab === "wholesale" ? "active" : ""} onClick={() => setTab("wholesale")}><Icon name="shop" size={20}/><span>批发市场</span></button><button className={tab === "cart" ? "active" : ""} onClick={() => setTab("cart")}><Icon name="cart" size={20}/>{cart.length > 0 && <i>{cart.length}</i>}<span>进货车</span></button><button className={tab === "orders" ? "active" : ""} onClick={() => setTab("orders")}><Icon name="user" size={20}/><span>我的</span></button></nav></div>;
}

function BuyerCart({ cart, onBack, onRemove, onNotify }: { cart: Product[]; onBack: () => void; onRemove: (id: string) => void; onNotify: (text: string, tone?: ToastMessage["tone"]) => void }) {
  const total = cart.reduce((sum, item) => sum + item.price, 0);
  return <div className="buyer-cart-page"><div className="cart-store"><div><Avatar text="华"/><span><b>华东商用设备仓</b><small>同一家店可以一起结算</small></span></div><Icon name="chevron" size={16}/></div>{cart.length === 0 ? <EmptyState title="进货车还是空的" desc="先去挑一些好货吧"/> : <>{cart.map((item) => <div className="cart-item" key={item.id}><ProductThumb product={item}/><div><h3>{item.title}</h3><p>{item.mode === "clearance" ? item.saleMode === "TAKE_ALL" ? "整批全包" : "按件购买" : `起批 ${item.minOrderQty} 件`}</p><strong>{money(item.price)}</strong></div><button onClick={() => onRemove(item.id)}><Icon name="close" size={16}/></button></div>)}<div className="cart-summary"><div><span>商品金额</span><b>{money(total)}</b></div><div><span>运费</span><b>待结算</b></div><div className="cart-total"><span>合计</span><strong>{money(total)}</strong></div></div><button className="buyer-checkout-btn" onClick={() => { onNotify("结算页已打开", "info"); onBack(); }}>去结算</button></>}</div>;
}

function BuyerOrders() { return <div className="buyer-orders-page"><div className="buyer-order-tabs"><button className="active">全部</button><button>待付款</button><button>待发货</button><button>配送中</button><button>售后</button></div>{orderSeed.slice(0, 3).map((order) => <div className="buyer-order-card" key={order.id}><div className="buyer-order-head"><span>{order.merchant}</span><StatusBadge status={order.status}/></div><div className="buyer-order-main"><div className={`order-art art-${order.mode}`}><span>{order.mode === "clearance" ? "清" : "批"}</span></div><div><b>{order.item}</b><small>{order.createdAt} · {order.delivery}</small><strong>{money(order.amount)}</strong></div></div><div className="buyer-order-actions"><button>查看详情</button>{order.status === "待付款" && <button className="primary">去付款</button>}{order.status === "待发货" && <button className="primary">催发货</button>}</div></div>)}</div>; }

function LiveLogin({ onLoggedIn }: { onLoggedIn: (user: LiveUser) => void }) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try { await api.login(login, password); onLoggedIn(await api.me()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "登录失败，请检查账号和密码"); }
    finally { setBusy(false); }
  };
  return <div className="live-login"><div className="live-login-card"><div className="brand-wrap"><div className="brand-mark">易</div><div><div className="brand-name">易富路</div><div className="brand-caption">双板块交易平台</div></div></div><div className="eyebrow">SECURE WORKSPACE</div><h1>登录管理工作台</h1><p>平台和商家账号由服务端分配工作空间与数据范围。</p><form onSubmit={submit}><label>登录名<input value={login} onChange={(event) => setLogin(event.target.value)} autoComplete="username" required placeholder="请输入登录名" /></label><label>密码<input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" required placeholder="请输入密码" /></label>{error && <div className="live-login-error">{error}</div>}<button className="btn btn-primary" disabled={busy}>{busy ? "正在登录…" : "登录并进入工作台"}</button></form><small>普通注册账号只能浏览和购买，不能自动获得商家或平台权限。</small></div></div>;
}

export default function App() {
  const [workspace, setWorkspace] = useState<Workspace>(() => window.location.hash === "#buyer" ? "buyer" : window.location.hash === "#merchant" ? "merchant" : "platform");
  const [section, setSection] = useState<Section>("dashboard");
  const [products, setProducts] = useState<Product[]>(initialProducts);
  const [toastMessages, setToastMessages] = useState<ToastMessage[]>([]);
  const [merchantList, setMerchantList] = useState<Merchant[]>(merchantSeed);
  const [orderList, setOrderList] = useState<Order[]>(orderSeed);
  const [quoteList, setQuoteList] = useState<Quote[]>(quoteSeed);
  const [afterSalesList, setAfterSalesList] = useState<AfterSalesItem[]>([]);
  const [liveUser, setLiveUser] = useState<LiveUser | null>(null);
  const [liveLoading, setLiveLoading] = useState(api.isLive() && workspace !== "buyer");
  const notify = (text: string, tone: ToastMessage["tone"] = "success") => { const id = Date.now() + Math.random(); setToastMessages((items) => [...items, { id, text, tone }]); window.setTimeout(() => setToastMessages((items) => items.filter((item) => item.id !== id)), 2800); };
  useEffect(() => { window.location.hash = workspace === "buyer" ? "buyer" : workspace; }, [workspace]);
  useEffect(() => {
    if (!api.isLive() || workspace === "buyer") { setLiveLoading(false); return; }
    if (!api.hasSession()) { setLiveLoading(false); return; }
    api.me().then(setLiveUser).catch(() => setLiveUser(null)).finally(() => setLiveLoading(false));
  }, [workspace]);
  useEffect(() => {
    const expired = () => { setLiveUser(null); notify("登录已过期，请重新登录", "warning"); };
    window.addEventListener("market-auth-expired", expired);
    return () => window.removeEventListener("market-auth-expired", expired);
  }, []);
  useEffect(() => {
    if (!api.isLive() || workspace === "buyer" || !liveUser) return;
    let cancelled = false;
    const merchantId = workspace === "merchant" ? liveUser.merchants[0]?.id : undefined;
    const load = async () => {
      setLiveLoading(true);
      try {
        const merchants = workspace === "platform"
          ? await api.loadMerchants("platform")
          : liveUser.merchants.map((item) => ({ id: item.id, name: item.name, owner: item.owner ? liveUser.login : "成员", category: "已授权经营类目", status: item.state === "ACTIVE" ? "ACTIVE" : "SUSPENDED", products: 0, paidAmount: 0, joinedAt: "—", logo: item.name.slice(0, 1) } as Merchant));
        const [products, orders, quotes, afterSales] = await Promise.all([
          api.loadProducts(workspace === "platform" ? "platform" : "merchant", merchantId, merchants),
          api.loadOrders(workspace === "platform" ? "platform" : "merchant", merchantId, merchants),
          api.loadQuotes(workspace === "platform" ? "platform" : "merchant", merchantId),
          api.loadAfterSales(workspace === "platform" ? "platform" : "merchant", merchantId)
        ]);
        if (!cancelled) { setMerchantList(merchants); setProducts(products); setOrderList(orders); setQuoteList(quotes); setAfterSalesList(afterSales); }
      } catch (cause) {
        if (!cancelled) notify(cause instanceof Error ? cause.message : "数据加载失败，请重试", "warning");
      } finally { if (!cancelled) setLiveLoading(false); }
    };
    void load();
    return () => { cancelled = true; };
  }, [workspace, liveUser]);
  const changeWorkspace = (next: Workspace) => { setWorkspace(next); setSection("dashboard"); };
  const saveProduct = (product: Product) => { setProducts((items) => [product, ...items]); notify(api.isLive() ? "商品已提交，等待平台审核" : "商品已保存，提交后等待平台审核", "success"); };
  const updateStatus = async (product: Product, status: ProductStatus) => { try { const updated = await api.updateProductStatus(product, status); setProducts((items) => items.map((item) => item.id === product.id ? updated : item)); notify(status === "PUBLISHED" ? "审核通过，商品已上架" : "商品已下架", "success"); } catch (error) { notify(error instanceof Error ? error.message : "操作失败，请重试", "warning"); } };
  const content = useMemo(() => {
    if (workspace === "buyer") return <BuyerApp products={products} onWorkspaceChange={changeWorkspace} onNotify={notify}/>;
    const isPlatform = workspace === "platform";
    const onNavigate = (next: Section) => setSection(next);
    let page: ReactNode;
    if (section === "dashboard") page = isPlatform ? <PlatformDashboard products={products} orders={orderList} merchants={merchantList} onNavigate={onNavigate}/> : <MerchantDashboard products={products} orders={orderList} quotes={quoteList} merchantId={liveUser?.merchants[0]?.id} merchantName={liveUser?.merchants[0]?.name} onNavigate={onNavigate}/>;
    else if (section === "merchants") page = <MerchantsPage merchants={merchantList} onNotify={notify}/>;
    else if (section === "clearance") page = <ProductPage mode="clearance" products={isPlatform ? products : products.filter((p) => p.merchantId === (liveUser?.merchants[0]?.id ?? "m-001"))} merchantId={liveUser?.merchants[0]?.id} isPlatform={isPlatform} onSave={saveProduct} onStatus={updateStatus} onNavigate={onNavigate}/>;
    else if (section === "wholesale") page = <ProductPage mode="wholesale" products={isPlatform ? products : products.filter((p) => p.merchantId === (liveUser?.merchants[0]?.id ?? "m-001"))} merchantId={liveUser?.merchants[0]?.id} isPlatform={isPlatform} onSave={saveProduct} onStatus={updateStatus} onNavigate={onNavigate}/>;
    else if (section === "products") page = <ProductPage mode="all" products={products} isPlatform={isPlatform} onSave={saveProduct} onStatus={updateStatus} onNavigate={onNavigate}/>;
    else if (section === "orders") page = <OrdersPage orders={isPlatform ? orderList : orderList.filter((order) => order.merchant === (liveUser?.merchants[0]?.name ?? "华东商用设备仓"))} merchantName={liveUser?.merchants[0]?.name} isPlatform={isPlatform} onNotify={notify}/>;
    else if (section === "quotes") page = <QuotesPage quotes={quoteList} onNotify={notify}/>;
    else if (section === "inventory") page = <InventoryPage products={products.filter((p) => p.merchantId === (liveUser?.merchants[0]?.id ?? "m-001"))} merchantId={liveUser?.merchants[0]?.id} onNotify={notify}/>;
    else if (section === "aftersales") page = <AfterSalesPage isPlatform={isPlatform} items={afterSalesList} onNotify={notify}/>;
    else if (section === "permissions") page = <PermissionsPage isPlatform={isPlatform} liveUser={liveUser} onNotify={notify}/>;
    else page = <SettingsPage onNotify={notify}/>;
    const permissions = isPlatform ? liveUser?.permissions : liveUser?.merchants[0]?.permissions;
    return <Shell workspace={workspace} section={section} permissions={permissions} merchantName={liveUser?.merchants[0]?.name} onWorkspaceChange={changeWorkspace} onSectionChange={setSection}>{page}</Shell>;
  }, [workspace, section, products, merchantList, orderList, quoteList, afterSalesList, liveUser]);
  if (api.isLive() && workspace !== "buyer" && !liveUser) return <><LiveLogin onLoggedIn={(user) => { setLiveUser(user); setWorkspace(user.platformRoles?.length ? "platform" : user.merchants.length ? "merchant" : "buyer"); setLiveLoading(false); }} /><Toasts messages={toastMessages}/></>;
  if (api.isLive() && workspace !== "buyer" && liveLoading) return <div className="live-loading"><div className="loading-spinner"/><span>正在读取权限和工作台数据…</span></div>;
  return <><div className="app-root">{content}</div><Toasts messages={toastMessages}/></>;
}
