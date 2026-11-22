import { useEffect, useState, type FormEvent } from "react";
import { orders as orderSeed } from "../mock";
import { api } from "../services/api";
import type {
  CategoryOption,
  LiveUser,
  Product,
  ToastMessage,
  Workspace,
} from "../types";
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
            disabled
            title="采购结算请使用买家微信小程序"
          >
            去结算（请在微信小程序操作）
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
        <button disabled>待付款</button>
        <button disabled>待发货</button>
        <button disabled>配送中</button>
        <button disabled>售后</button>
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
            <button disabled title="离线静态预览">
              查看详情
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function LiveLogin({
  onLoggedIn,
}: {
  onLoggedIn: (user: LiveUser, registered?: boolean) => void;
}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const switchMode = (next: "login" | "register") => {
    setMode(next);
    setError("");
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = login.trim().toLowerCase();
    if (mode === "register") {
      if (
        !/^[a-z0-9][a-z0-9_.-]{2,79}$/.test(normalized) ||
        normalized.startsWith("wx_")
      ) {
        setError("登录名需为 3-80 位字母、数字或 _.-，且不能以 wx_ 开头");
        return;
      }
      if (password.length < 12) {
        setError("密码长度至少需要 12 位字符");
        return;
      }
      if (password !== confirmPassword) {
        setError("两次输入的密码不一致，请重新确认");
        return;
      }
    }
    setError("");
    setBusy(true);
    try {
      if (mode === "register") {
        await api.register(normalized, password);
        onLoggedIn(await api.me(), true);
      } else {
        await api.login(normalized, password);
        onLoggedIn(await api.me(), false);
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : mode === "register"
            ? "注册失败，请检查账号格式和密码长度"
            : "登录失败，请检查账号和密码",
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
        <div className="live-auth-tabs" role="tablist" aria-label="登录与注册切换">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={mode === "login" ? "is-active" : ""}
            onClick={() => switchMode("login")}
          >
            账号登录
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={mode === "register" ? "is-active" : ""}
            onClick={() => switchMode("register")}
          >
            注册新账号
          </button>
        </div>
        <div className="eyebrow">SECURE WORKSPACE</div>
        <h1>{mode === "login" ? "登录管理工作台" : "注册平台与商家账号"}</h1>
        <p>
          {mode === "login"
            ? "平台和商家账号由服务端分配工作空间与数据范围。"
            : "注册后可申请商家入驻，或将账号 ID 提供给管理员授予平台岗位角色。"}
        </p>
        <form onSubmit={submit}>
          <label>
            登录名
            <input
              value={login}
              onChange={(event) => setLogin(event.target.value)}
              autoComplete="username"
              required
              placeholder={
                mode === "register"
                  ? "3-80 位字母、数字或 _.-"
                  : "请输入登录名"
              }
            />
          </label>
          <label>
            {mode === "register" ? "设置密码（至少 12 位）" : "密码"}
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              autoComplete={
                mode === "register" ? "new-password" : "current-password"
              }
              required
              placeholder={
                mode === "register" ? "请输入至少 12 位密码" : "请输入密码"
              }
            />
          </label>
          {mode === "register" && (
            <label>
              确认密码
              <input
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                type="password"
                autoComplete="new-password"
                required
                placeholder="请再次输入密码"
              />
            </label>
          )}
          {error && <div className="live-login-error">{error}</div>}
          <button className="btn btn-primary" disabled={busy}>
            {busy
              ? mode === "register"
                ? "正在注册…"
                : "正在登录…"
              : mode === "register"
                ? "注册并进入工作台"
                : "登录并进入工作台"}
          </button>
        </form>
        <small>
          普通注册账号不会自动获得平台或商家管理权限；买家采购请使用微信小程序。
        </small>
      </div>
    </div>
  );
}

export function LiveOnboarding({
  user,
  onRefreshUser,
  onLogout,
  onNotify,
}: {
  user: LiveUser;
  onRefreshUser: (next: LiveUser) => void;
  onLogout: () => void;
  onNotify: (text: string, tone?: ToastMessage["tone"]) => void;
}) {
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [legalName, setLegalName] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    "GENERAL",
  ]);
  const [qualificationFile, setQualificationFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .loadCategories()
      .then((items) => {
        if (items.length > 0) {
          setCategories(items);
          setSelectedCategories([items[0].code]);
        }
      })
      .catch(() => undefined);
  }, []);

  const toggleCategory = (code: string) => {
    setSelectedCategories((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code],
    );
  };

  const refreshAccess = async () => {
    setRefreshing(true);
    try {
      const next = await api.me();
      onRefreshUser(next);
      if (!next.permissions?.length && !next.merchants?.length) {
        onNotify("权限已刷新，当前仍未分配平台角色或商家主体", "info");
      }
    } catch (cause) {
      onNotify(
        cause instanceof Error ? cause.message : "刷新权限状态失败",
        "warning",
      );
    } finally {
      setRefreshing(false);
    }
  };

  const submitMerchantApply = async (event: FormEvent) => {
    event.preventDefault();
    if (!legalName.trim()) {
      setError("请填写企业或个体工商户法定名称");
      return;
    }
    if (selectedCategories.length === 0) {
      setError("请至少选择一个经营类目");
      return;
    }
    if (!qualificationFile) {
      setError("请上传营业执照或主体资质图片");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const proof = await api.uploadEvidence(
        qualificationFile,
        "QUALIFICATION",
      );
      await api.runCommand("merchant.apply", {
        legalName: legalName.trim(),
        qualificationRef: proof.id,
        categories: selectedCategories,
      });
      const updatedUser = await api.me();
      onNotify("商家入驻申请已提交，等待平台审核", "success");
      onRefreshUser(updatedUser);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "入驻申请提交失败，请重试",
      );
    } finally {
      setBusy(false);
    }
  };

  const availableCategories =
    categories.length > 0
      ? categories
      : [
          { code: "GENERAL", name: "通用百货" },
          { code: "EQUIPMENT", name: "商用设备" },
          { code: "PACKAGING", name: "包装耗材" },
        ];

  return (
    <div className="live-login">
      <div className="live-login-card live-onboarding-card">
        <div className="live-onboarding-head">
          <div className="brand-wrap">
            <div className="brand-mark">易</div>
            <div>
              <div className="brand-name">易富路</div>
              <div className="brand-caption">账号工作空间引导</div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-logout"
            onClick={onLogout}
          >
            <Icon name="logout" size={15} />
            退出登录
          </button>
        </div>
        <div className="eyebrow">ACCOUNT READY</div>
        <h1>你好，{user.login}</h1>
        <p>
          当前账号尚未分配平台管理角色，也尚未绑定商家主体。网页端仅提供平台与商家后台，买家采购请使用微信小程序。
        </p>
        <div className="live-account-box">
          <div>
            <span>登录账号</span>
            <b>{user.login}</b>
          </div>
          <div>
            <span>用户 ID（供管理员授权使用）</span>
            <code>{user.id}</code>
          </div>
          <button
            type="button"
            className="btn btn-light"
            disabled={refreshing}
            onClick={() => void refreshAccess()}
          >
            <Icon name="refresh" size={15} />
            {refreshing ? "正在刷新…" : "刷新权限状态"}
          </button>
        </div>
        <form className="live-apply-form" onSubmit={submitMerchantApply}>
          <h2>申请成为入驻商家</h2>
          <label>
            企业 / 主体法定名称
            <input
              value={legalName}
              onChange={(event) => setLegalName(event.target.value)}
              placeholder="例如：赣州恒通五金制品有限公司"
            />
          </label>
          <div className="live-category-group">
            <span>申请经营类目</span>
            <div>
              {availableCategories.map((cat) => (
                <label key={cat.code} className="live-category-chip">
                  <input
                    type="checkbox"
                    checked={selectedCategories.includes(cat.code)}
                    onChange={() => toggleCategory(cat.code)}
                  />
                  <span>
                    {cat.name}（{cat.code}）
                  </span>
                </label>
              ))}
            </div>
          </div>
          <label>
            主体营业资质图片（PNG / JPG）
            <input
              type="file"
              accept="image/png,image/jpeg"
              onChange={(event) =>
                setQualificationFile(event.target.files?.[0] ?? null)
              }
            />
          </label>
          {error && <div className="live-login-error">{error}</div>}
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "正在提交入驻申请…" : "提交商家入驻申请"}
          </button>
        </form>
      </div>
    </div>
  );
}
