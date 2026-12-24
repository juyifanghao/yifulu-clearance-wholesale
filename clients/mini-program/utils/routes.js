/** @module routes
 * 聚方好货小程序旗舰 5-Tab + 3-分包统一路由表、旧路径无损映射、Tab 意图总线、
 * 10 宫格金刚区类目配置与商品兜底图解析纯函数。
 */

const ROUTES = Object.freeze({
  // 5 大主包 Tab 页
  HOME: "/pages/home/index",
  CATEGORY: "/pages/category/index",
  CART: "/pages/cart/index",
  ORDERS: "/pages/orders/index",
  MINE: "/pages/mine/index",

  // catalog 分包
  DETAIL: "/subpackages/catalog/pages/detail/index",
  CLEARANCE: "/subpackages/catalog/pages/clearance/index",
  SHOP: "/subpackages/catalog/pages/shop/index",

  // trade 分包
  CHECKOUT: "/subpackages/trade/pages/checkout/index",
  ORDER: "/subpackages/trade/pages/order/index",
  APPROVAL: "/subpackages/trade/pages/approval/index",

  // service 分包
  AFTERSALES: "/subpackages/service/pages/aftersales/index",
  INVOICES: "/subpackages/service/pages/invoices/index",
  QUOTES: "/subpackages/service/pages/quotes/index",
  ADDRESSES: "/subpackages/service/pages/addresses/index",
  LOGIN: "/subpackages/service/pages/login/index",
  PRIVACY: "/subpackages/service/pages/privacy/index",
});

/** @type {ReadonlyArray<string>} */
const TAB_PAGES = Object.freeze([
  ROUTES.HOME,
  ROUTES.CATEGORY,
  ROUTES.CART,
  ROUTES.ORDERS,
  ROUTES.MINE,
]);

/** @type {Readonly<Record<string, string>>} */
const LEGACY_ROUTE_MAP = Object.freeze({
  "/pages/detail/index": ROUTES.DETAIL,
  "/pages/clearance/index": ROUTES.CLEARANCE,
  "/pages/wholesale/index": ROUTES.CATEGORY,
  "/pages/shop/index": ROUTES.SHOP,
  "/pages/checkout/index": ROUTES.CHECKOUT,
  "/pages/order/index": ROUTES.ORDER,
  "/pages/aftersales/index": ROUTES.AFTERSALES,
  "/pages/invoices/index": ROUTES.INVOICES,
  "/pages/quotes/index": ROUTES.QUOTES,
  "/pages/account/index": ROUTES.MINE,
  "/pages/login/index": ROUTES.LOGIN,
  "/pages/privacy/index": ROUTES.PRIVACY,
});

/**
 * 解析 query 字符串为键值对象（安全兼容小程序与 Node 环境）。
 * @param {string} queryString
 * @returns {Record<string, string>}
 */
function parseQueryString(queryString) {
  /** @type {Record<string, string>} */
  const out = {};
  const raw = String(queryString || "").replace(/^\?/, "").trim();
  if (!raw) return out;
  for (const part of raw.split("&")) {
    if (!part) continue;
    const idx = part.indexOf("=");
    const key = idx >= 0 ? part.slice(0, idx) : part;
    const val = idx >= 0 ? part.slice(idx + 1) : "";
    try {
      const k = decodeURIComponent(key.replace(/\+/g, " "));
      const v = decodeURIComponent(val.replace(/\+/g, " "));
      if (k) out[k] = v;
    } catch (ignored) {
      if (key) out[key] = val;
    }
  }
  return out;
}

/**
 * 将旧平铺路径无损映射到新 5-Tab / 3-分包路径，保留原始 query string。
 * @param {string} rawUrl
 * @returns {string}
 */
function normalizeRoute(rawUrl) {
  const input = String(rawUrl || "").trim();
  if (!input) return ROUTES.HOME;
  const qIndex = input.indexOf("?");
  const rawPath = qIndex >= 0 ? input.slice(0, qIndex) : input;
  const query = qIndex >= 0 ? input.slice(qIndex) : "";
  const withSlash = rawPath.startsWith("/") ? rawPath : "/" + rawPath;
  const mapped = Object.prototype.hasOwnProperty.call(LEGACY_ROUTE_MAP, withSlash)
    ? LEGACY_ROUTE_MAP[withSlash]
    : withSlash;
  return mapped + query;
}

/** @type {Record<string, {tabPath: string, params: Record<string, any>, at: number}>} */
const memoryTabIntents = Object.create(null);

function getGlobalStore() {
  if (typeof getApp !== "function") return null;
  try {
    const app = getApp();
    if (app && app.globalData && typeof app.globalData === "object") {
      return app.globalData;
    }
  } catch (ignored) {}
  return null;
}

/**
 * 记录跨 switchTab 传递的筛选意图（同时写入 globalData 与模块内存，便于单测）。
 * @param {string} tabPath
 * @param {Record<string, any>} params
 */
function setTabIntent(tabPath, params) {
  const normalized = normalizeRoute(tabPath).split("?")[0];
  const payload = {
    tabPath: normalized,
    params: params && typeof params === "object" ? Object.assign({}, params) : {},
    at: Date.now(),
  };
  memoryTabIntents[normalized] = payload;
  const store = getGlobalStore();
  if (store) {
    store.tabIntent = payload;
  }
  return payload;
}

/**
 * 消费并清空指定 Tab 页的意图参数。
 * @param {string} tabPath
 * @returns {Record<string, any> | null}
 */
function consumeTabIntent(tabPath) {
  const normalized = normalizeRoute(tabPath).split("?")[0];
  let hit = memoryTabIntents[normalized] || null;
  if (hit) {
    delete memoryTabIntents[normalized];
  }
  const store = getGlobalStore();
  if (store && store.tabIntent && store.tabIntent.tabPath === normalized) {
    if (!hit) {
      hit = store.tabIntent;
    }
    store.tabIntent = null;
  }
  return hit ? hit.params : null;
}

/**
 * 10 宫格金刚区权威配置（与后端 PortalHomeQueryService 类目映射对齐）。
 */
const KINGKONG_CATEGORIES = Object.freeze([
  {
    code: "OFFICE",
    name: "办公耗材",
    icon: "/assets/flagship/kk-office.webp",
    keywords: ["办公", "打印", "复印", "硒鼓", "墨盒", "纸", "文具"],
  },
  {
    code: "PACKAGING",
    name: "包装物流",
    icon: "/assets/flagship/kk-packaging.webp",
    keywords: ["包装", "纸箱", "胶带", "打包", "缠绕膜", "牛皮纸"],
  },
  {
    code: "CLEAN",
    name: "清洁卫生",
    icon: "/assets/flagship/kk-clean.webp",
    keywords: ["清洁", "保洁", "卫生", "洗涤", "消毒", "拖把", "垃圾袋"],
  },
  {
    code: "SAFETY",
    name: "劳保防护",
    icon: "/assets/flagship/kk-safety.webp",
    keywords: ["劳保", "防护", "手套", "口罩", "安全", "工装", "护目"],
  },
  {
    code: "HARDWARE",
    name: "五金机电",
    icon: "/assets/flagship/kk-hardware.webp",
    keywords: ["五金", "机电", "工具", "螺丝", "电机", "轴承", "设备"],
  },
  {
    code: "DIGITAL",
    name: "数码电脑",
    icon: "/assets/flagship/kk-digital.webp",
    keywords: ["数码", "电脑", "笔记本", "显示器", "键盘", "电子", "芯片"],
  },
  {
    code: "FURNITURE",
    name: "办公家具",
    icon: "/assets/flagship/kk-furniture.webp",
    keywords: ["家具", "办公椅", "工学椅", "桌", "文件柜", "工位"],
  },
  {
    code: "APPLIANCE",
    name: "家电日用",
    icon: "/assets/flagship/kk-appliance.webp",
    keywords: ["家电", "饮水", "空调", "微波", "日用", "小家电"],
  },
  {
    code: "LOGISTICS",
    name: "仓储货架",
    icon: "/assets/flagship/kk-logistics.webp",
    keywords: ["仓储", "货架", "托盘", "周转箱", "叉车", "物流"],
  },
  {
    code: "ALL",
    name: "全部分类",
    icon: "/assets/flagship/kk-all.png",
    keywords: [],
  },
]);

const FALLBACK_PRODUCT_RULES = [
  { pattern: /纸箱|包装|胶带|打包|牛皮|缠绕|气泡/, img: "/assets/flagship/prod-box.webp" },
  { pattern: /椅|家具|桌|柜|沙发/, img: "/assets/flagship/prod-chair.webp" },
  { pattern: /复印机|打印机|一体机|设备/, img: "/assets/flagship/prod-copier.webp" },
  { pattern: /手套|劳保|防护|工装|安全/, img: "/assets/flagship/prod-gloves.webp" },
  { pattern: /笔记本|电脑|显示器|数码|电子|平板/, img: "/assets/flagship/prod-laptop.webp" },
  { pattern: /口罩|消毒|清洁|卫生|湿巾/, img: "/assets/flagship/prod-mask.webp" },
  { pattern: /A4|打印纸|复印纸|纸品|办公|文具/i, img: "/assets/flagship/prod-paper.webp" },
  { pattern: /货架|仓储|托盘|周转|物流/, img: "/assets/flagship/prod-rack.webp" },
  { pattern: /硒鼓|墨盒|碳粉|耗材/, img: "/assets/flagship/prod-toner.webp" },
];

/**
 * 根据商品对象或标题/类目与场景解析兜底展示图，避免破图或空白。
 * @param {any} itemOrTitle
 * @param {string} [scene]
 * @returns {string}
 */
function resolveFallbackProductImage(itemOrTitle, scene) {
  let text = "";
  let resolvedScene = String(scene || "").toUpperCase();
  if (typeof itemOrTitle === "string") {
    text = itemOrTitle;
  } else if (itemOrTitle && typeof itemOrTitle === "object") {
    text = [
      itemOrTitle.title,
      itemOrTitle.name,
      itemOrTitle.categoryText,
      itemOrTitle.categoryName,
      itemOrTitle.category,
    ]
      .filter(Boolean)
      .join(" ");
    if (!resolvedScene && itemOrTitle.scene) {
      resolvedScene = String(itemOrTitle.scene).toUpperCase();
    }
  }
  const normalized = String(text || "");
  for (const rule of FALLBACK_PRODUCT_RULES) {
    if (rule.pattern.test(normalized)) {
      return rule.img;
    }
  }
  return resolvedScene === "CLEARANCE"
    ? "/assets/flagship/prod-rack.webp"
    : "/assets/flagship/prod-paper.webp";
}

module.exports = {
  ROUTES,
  TAB_PAGES,
  LEGACY_ROUTE_MAP,
  KINGKONG_CATEGORIES,
  parseQueryString,
  normalizeRoute,
  setTabIntent,
  consumeTabIntent,
  resolveFallbackProductImage,
};
