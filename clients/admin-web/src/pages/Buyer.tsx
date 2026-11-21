import { useState, type FormEvent } from "react";
import { orders as orderSeed } from "../mock";
import { api } from "../services/api";
import type { LiveUser, Product, ToastMessage, Workspace } from "../types";
import { ProductThumb } from "../components/ProductThumb";
import {
  Avatar,
  EmptyState,
  Icon,
  StatusBadge,
  modeLabel,
  money,
} from "../components/ui";

export function BuyerApp({
  products,
  onWorkspaceChange,
  onNotify,
}: {
  products: Product[];
  onWorkspaceChange: (workspace: Workspace) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [tab, setTab] = useState<
    "home" | "clearance" | "wholesale" | "cart" | "orders"
  >("home");
  const [detail, setDetail] = useState<Product | null>(null);
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<Product[]>([]);
  const [category, setCategory] = useState("全部");
  const visible = products.filter(
    (product) =>
      product.status === "PUBLISHED" &&
      (!query || product.title.includes(query)) &&
      (category === "全部" || product.category === category) &&
      (tab === "home" ||
        tab === "cart" ||
        tab === "orders" ||
        product.mode === tab),
  );
  const addToCart = (product: Product) => {
    setCart((items) =>
      items.some((item) => item.id === product.id)
        ? items
        : [...items, product],
    );
    onNotify("已加入进货车", "success");
  };
  if (detail)
    return (
      <div className="buyer-app">
        <div className="buyer-detail-top">
          <button onClick={() => setDetail(null)}>
            <Icon name="back" size={20} />
          </button>
          <b>商品详情</b>
          <button onClick={() => setTab("cart")}>
            <Icon name="cart" size={20} />
            {cart.length > 0 && <i>{cart.length}</i>}
          </button>
        </div>
        <div className="buyer-detail-visual">
          <ProductThumb product={detail} large />
          <span className="detail-favorite">
            <Icon name="heart" size={19} />
          </span>
        </div>
        <div className="buyer-detail-body">
          <span className={`buyer-chip chip-${detail.mode}`}>
            {modeLabel[detail.mode]}
          </span>
          <h1>{detail.title}</h1>
          <div className="buyer-detail-price">
            {money(detail.price)}
            {detail.mode === "wholesale" && <small>起</small>}
          </div>
          {detail.mode === "clearance" ? (
            <div className="detail-facts">
              <span>
                <b>{detail.condition}</b>
                <small>商品状态</small>
              </span>
              <span>
                <b>
                  {detail.saleMode === "TAKE_ALL"
                    ? "整批 1 批"
                    : `${detail.stock} 件`}
                </b>
                <small>可售数量</small>
              </span>
              <span>
                <b>{detail.saleMode === "TAKE_ALL" ? "可议价" : "支持自提"}</b>
                <small>交易方式</small>
              </span>
            </div>
          ) : (
            <div className="wholesale-rule">
              <div>
                <span>起批量</span>
                <b>{detail.minOrderQty} 件</b>
              </div>
              <div>
                <span>购买倍数</span>
                <b>每次 {detail.purchaseStep} 件</b>
              </div>
              <div>
                <span>阶梯价</span>
                <b>满 100 件 ¥8.90</b>
              </div>
            </div>
          )}
          <div className="buyer-info-card">
            <div>
              <Icon name="shop" size={17} />
              <span>
                <b>{detail.merchantName}</b>
                <small>已经营 2 年 · 近 30 天成交 128 笔</small>
              </span>
              <Icon name="chevron" size={16} />
            </div>
            <div>
              <Icon name="shield" size={17} />
              <span>
                <b>平台保障</b>
                <small>商品信息经过审核，交易更安心</small>
              </span>
              <Icon name="chevron" size={16} />
            </div>
          </div>
          <div className="detail-description">
            <h3>商品说明</h3>
            <p>
              {detail.mode === "clearance"
                ? "库存真实，图片为实物拍摄。下单前请确认尺寸、数量和交付方式，成色和瑕疵以页面说明为准。"
                : "支持同商家混批。不同数量对应不同单价，实际价格以结算页为准。"}
            </p>
          </div>
        </div>
        <div className="buyer-detail-actions">
          <button className="buyer-cart-btn" onClick={() => addToCart(detail)}>
            <Icon name="cart" size={19} />
            加入进货车
          </button>
          <button
            className="buyer-buy-btn"
            onClick={() => {
              addToCart(detail);
              setTab("cart");
              setDetail(null);
            }}
          >
            立即购买
          </button>
        </div>
      </div>
    );
  return (
    <div className="buyer-app">
      <header className="buyer-topbar">
        <div className="buyer-brand">
          <div className="buyer-logo">易</div>
          <span>易富路</span>
        </div>
        <div className="buyer-top-actions">
          <button onClick={() => setTab("cart")}>
            <Icon name="cart" size={20} />
            {cart.length > 0 && <i>{cart.length}</i>}
          </button>
          <button onClick={() => onWorkspaceChange("merchant")}>
            <Icon name="user" size={20} />
          </button>
        </div>
      </header>
      <div className="buyer-scroll">
        <div className="buyer-search">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜清仓、批发商品"
          />
        </div>
        {tab === "home" && (
          <>
            <div className="buyer-hero">
              <div>
                <span>易富路 · 双板块</span>
                <h1>好货，直接买</h1>
                <p>企业清仓找实惠，批发进货更简单</p>
                <div>
                  <button onClick={() => setTab("clearance")}>
                    逛企业清仓 <Icon name="arrow" size={14} />
                  </button>
                  <button className="ghost" onClick={() => setTab("wholesale")}>
                    去批发市场 <Icon name="arrow" size={14} />
                  </button>
                </div>
              </div>
              <div className="hero-orb">
                <span>1688</span>
                <small>优选货源</small>
              </div>
            </div>
            <div className="buyer-entry-grid">
              <button onClick={() => setTab("clearance")}>
                <span className="entry-icon entry-blue">
                  <Icon name="box" size={23} />
                </span>
                <span>
                  <b>企业清仓</b>
                  <small>尾货 · 闲置设备 · 整批资产</small>
                </span>
                <Icon name="arrow" size={15} />
              </button>
              <button onClick={() => setTab("wholesale")}>
                <span className="entry-icon entry-purple">
                  <Icon name="shop" size={23} />
                </span>
                <span>
                  <b>批发市场</b>
                  <small>起批 · 阶梯价 · 同店混批</small>
                </span>
                <Icon name="arrow" size={15} />
              </button>
            </div>
            <div className="buyer-section-head">
              <h2>精选好货</h2>
              <button onClick={() => setTab("clearance")}>
                查看全部 <Icon name="arrow" size={14} />
              </button>
            </div>
          </>
        )}
        {tab !== "home" && tab !== "cart" && tab !== "orders" && (
          <>
            <div className="buyer-page-title">
              <button onClick={() => setTab("home")}>
                <Icon name="back" size={18} />
              </button>
              <div>
                <h1>{modeLabel[tab]}</h1>
                <p>
                  {tab === "clearance"
                    ? "真实库存，按件或整批购买"
                    : "起批更划算，同商家可以混批"}
                </p>
              </div>
            </div>
            <div className="buyer-chips">
              {["全部", "商用设备", "商用家具", "家居百货", "餐饮耗材"].map(
                (item) => (
                  <button
                    className={category === item ? "active" : ""}
                    key={item}
                    onClick={() => setCategory(item)}
                  >
                    {item}
                  </button>
                ),
              )}
            </div>
          </>
        )}
        {tab === "cart" ? (
          <BuyerCart
            cart={cart}
            onBack={() => setTab("home")}
            onRemove={(id) =>
              setCart((items) => items.filter((item) => item.id !== id))
            }
            onNotify={onNotify}
          />
        ) : tab === "orders" ? (
          <BuyerOrders />
        ) : (
          <div className="buyer-products">
            {visible.map((product) => (
              <button
                className="buyer-product-card"
                key={product.id}
                onClick={() => setDetail(product)}
              >
                <ProductThumb product={product} />
                <div className="buyer-product-body">
                  <span className={`buyer-chip chip-${product.mode}`}>
                    {modeLabel[product.mode]}
                  </span>
                  <h3>{product.title}</h3>
                  <p>
                    {product.mode === "clearance"
                      ? `${product.condition} · ${product.saleMode === "TAKE_ALL" ? "整批全包" : "按件出售"}`
                      : `起批 ${product.minOrderQty} 件 · 每次加 ${product.purchaseStep} 件`}
                  </p>
                  <div>
                    <strong>{money(product.price)}</strong>
                    {product.mode === "wholesale" && <small>起</small>}
                    <span>已售 {product.sold}</span>
                  </div>
                </div>
              </button>
            ))}
            {visible.length === 0 && (
              <EmptyState
                title="暂时没有找到商品"
                desc="换个关键词或类目试试"
              />
            )}
          </div>
        )}
      </div>
      <nav className="buyer-bottom-nav">
        <button
          className={tab === "home" ? "active" : ""}
          onClick={() => setTab("home")}
        >
          <Icon name="home" size={20} />
          <span>首页</span>
        </button>
        <button
          className={tab === "clearance" ? "active" : ""}
          onClick={() => setTab("clearance")}
        >
          <Icon name="box" size={20} />
          <span>企业清仓</span>
        </button>
        <button
          className={tab === "wholesale" ? "active" : ""}
          onClick={() => setTab("wholesale")}
        >
          <Icon name="shop" size={20} />
          <span>批发市场</span>
        </button>
        <button
          className={tab === "cart" ? "active" : ""}
          onClick={() => setTab("cart")}
        >
          <Icon name="cart" size={20} />
          {cart.length > 0 && <i>{cart.length}</i>}
          <span>进货车</span>
        </button>
        <button
          className={tab === "orders" ? "active" : ""}
          onClick={() => setTab("orders")}
        >
          <Icon name="user" size={20} />
          <span>我的</span>
        </button>
      </nav>
    </div>
  );
}

export function BuyerCart({
  cart,
  onBack,
  onRemove,
  onNotify,
}: {
  cart: Product[];
  onBack: () => void;
  onRemove: (id: string) => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const total = cart.reduce((sum, item) => sum + item.price, 0);
  return (
    <div className="buyer-cart-page">
      <div className="cart-store">
        <div>
          <Avatar text="华" />
          <span>
            <b>华东商用设备仓</b>
            <small>同一家店可以一起结算</small>
          </span>
        </div>
        <Icon name="chevron" size={16} />
      </div>
      {cart.length === 0 ? (
        <EmptyState title="进货车还是空的" desc="先去挑一些好货吧" />
      ) : (
        <>
          {cart.map((item) => (
            <div className="cart-item" key={item.id}>
              <ProductThumb product={item} />
              <div>
                <h3>{item.title}</h3>
                <p>
                  {item.mode === "clearance"
                    ? item.saleMode === "TAKE_ALL"
                      ? "整批全包"
                      : "按件购买"
                    : `起批 ${item.minOrderQty} 件`}
                </p>
                <strong>{money(item.price)}</strong>
              </div>
              <button onClick={() => onRemove(item.id)}>
                <Icon name="close" size={16} />
              </button>
            </div>
          ))}
          <div className="cart-summary">
            <div>
              <span>商品金额</span>
              <b>{money(total)}</b>
            </div>
            <div>
              <span>运费</span>
              <b>待结算</b>
            </div>
            <div className="cart-total">
              <span>合计</span>
              <strong>{money(total)}</strong>
            </div>
          </div>
          <button
            className="buyer-checkout-btn"
            onClick={() => {
              onNotify("结算页已打开", "info");
              onBack();
            }}
          >
            去结算
          </button>
        </>
      )}
    </div>
  );
}

export function BuyerOrders() {
  return (
    <div className="buyer-orders-page">
      <div className="buyer-order-tabs">
        <button className="active">全部</button>
        <button>待付款</button>
        <button>待发货</button>
        <button>配送中</button>
        <button>售后</button>
      </div>
      {orderSeed.slice(0, 3).map((order) => (
        <div className="buyer-order-card" key={order.id}>
          <div className="buyer-order-head">
            <span>{order.merchant}</span>
            <StatusBadge status={order.status} />
          </div>
          <div className="buyer-order-main">
            <div className={`order-art art-${order.mode}`}>
              <span>{order.mode === "clearance" ? "清" : "批"}</span>
            </div>
            <div>
              <b>{order.item}</b>
              <small>
                {order.createdAt} · {order.delivery}
              </small>
              <strong>{money(order.amount)}</strong>
            </div>
          </div>
          <div className="buyer-order-actions">
            <button>查看详情</button>
            {order.status === "待付款" && (
              <button className="primary">去付款</button>
            )}
            {order.status === "待发货" && (
              <button className="primary">催发货</button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export function LiveLogin({
  onLoggedIn,
}: {
  onLoggedIn: (user: LiveUser) => void;
}) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api.login(login, password);
      onLoggedIn(await api.me());
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "登录失败，请检查账号和密码",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="live-login">
      <div className="live-login-card">
        <div className="brand-wrap">
          <div className="brand-mark">易</div>
          <div>
            <div className="brand-name">易富路</div>
            <div className="brand-caption">双板块交易平台</div>
          </div>
        </div>
        <div className="eyebrow">SECURE WORKSPACE</div>
        <h1>登录管理工作台</h1>
        <p>平台和商家账号由服务端分配工作空间与数据范围。</p>
        <form onSubmit={submit}>
          <label>
            登录名
            <input
              value={login}
              onChange={(event) => setLogin(event.target.value)}
              autoComplete="username"
              required
              placeholder="请输入登录名"
            />
          </label>
          <label>
            密码
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              autoComplete="current-password"
              required
              placeholder="请输入密码"
            />
          </label>
          {error && <div className="live-login-error">{error}</div>}
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "正在登录…" : "登录并进入工作台"}
          </button>
        </form>
        <small>普通注册账号只能浏览和购买，不能自动获得商家或平台权限。</small>
      </div>
    </div>
  );
}
