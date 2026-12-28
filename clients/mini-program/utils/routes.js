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
    name: "办公文具",
    icon: "/assets/flagship/kk-office.png",
    keywords: ["办公", "文具", "打印", "复印", "硒鼓", "墨盒", "纸"],
  },
  {
    code: "CLEAN",
    name: "个护家清",
    icon: "/assets/flagship/kk-clean.png",
    keywords: ["个护", "家清", "清洁", "保洁", "卫生", "洗涤", "消毒", "抽纸", "纸巾", "拖把", "垃圾袋"],
  },
  {
    code: "GENERAL",
    name: "家居百货",
    icon: "/assets/flagship/kk-general.png",
    keywords: ["家居", "百货", "家纺", "床品", "四件套", "收纳", "日用"],
  },
  {
    code: "APPLIANCE",
    name: "家用电器",
    icon: "/assets/flagship/kk-appliance.png",
    keywords: ["家电", "电器", "饮水", "水壶", "空调", "微波", "小家电"],
  },
  {
    code: "PACKAGING",
    name: "包装耗材",
    icon: "/assets/flagship/kk-packaging.png",
    keywords: ["包装", "耗材", "纸箱", "胶带", "打包", "缠绕膜", "牛皮纸"],
  },
  {
    code: "LOGISTICS",
    name: "仓储物流",
    icon: "/assets/flagship/kk-logistics.png",
    keywords: ["仓储", "物流", "货架", "托盘", "周转箱", "叉车", "手推车"],
  },
  {
    code: "FURNITURE",
    name: "商用家具",
    icon: "/assets/flagship/kk-furniture.png",
    keywords: ["家具", "办公椅", "工学椅", "桌", "文件柜", "工位"],
  },
  {
    code: "HARDWARE",
    name: "五金工具",
    icon: "/assets/flagship/kk-hardware.png",
    keywords: ["五金", "工具", "机电", "螺丝", "电机", "轴承"],
  },
  {
    code: "SAFETY",
    name: "劳保防护",
    icon: "/assets/flagship/kk-safety.png",
    keywords: ["劳保", "防护", "手套", "口罩", "安全", "工装", "护目"],
  },
  {
    code: "ALL",
    name: "全部分类",
    icon: "/assets/flagship/kk-all.png",
    keywords: [],
  },
]);

const FALLBACK_PRODUCT_RULES = [
  { pattern: /纸箱|包装|胶带|打包|牛皮|缠绕|气泡/, img: "/assets/flagship/prod-box.png" },
  { pattern: /椅|家具|桌|柜|沙发/, img: "/assets/flagship/prod-chair.png" },
  { pattern: /复印机|打印机|一体机|设备/, img: "/assets/flagship/prod-copier.png" },
  { pattern: /手套|劳保|防护|工装|服饰|箱包|登机箱|行李箱|安全/, img: "/assets/flagship/prod-gloves.png" },
  { pattern: /笔记本|电脑|显示器|数码|电子|平板/, img: "/assets/flagship/prod-laptop.png" },
  { pattern: /口罩|消毒|清洁|卫生|湿巾|抽纸|家清/, img: "/assets/flagship/prod-mask.png" },
  { pattern: /A4|打印纸|复印纸|纸品|办公|文具/i, img: "/assets/flagship/prod-paper.png" },
  { pattern: /货架|仓储|托盘|周转|物流|展示|陈列/, img: "/assets/flagship/prod-rack.png" },
  { pattern: /百货|四件套|家纺|床品|家居|收纳/, img: "/assets/flagship/prod-box.png" },
  { pattern: /硒鼓|墨盒|碳粉|耗材/, img: "/assets/flagship/prod-toner.png" },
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
    ? "/assets/flagship/prod-rack.png"
    : "/assets/flagship/prod-paper.png";
}

/**
 * 统计同一商户下共享非空 spuId 的非清仓商品，返回多规格 SPU 键集合。
 * 对应后端 GET /api/catalog 返回的 WholesaleSummaryView（含 merchantId/spuId 但不含 siblingSkus）。
 * @param {ReadonlyArray<any>} items
 * @returns {Set<string>}
 */
function buildMultiSkuSpuSet(items) {
  /** @type {Map<string, number>} */
  const spuCounts = new Map();
  const list = Array.isArray(items) ? items : [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const scene = String(item.scene || "").toUpperCase();
    if (scene === "CLEARANCE" || item.isClearance) continue;
    const spuId = String(item.spuId || "").trim();
    if (!spuId) continue;
    const key = `${item.merchantId || ""}:${spuId}`;
    spuCounts.set(key, (spuCounts.get(key) || 0) + 1);
  }
  /** @type {Set<string>} */
  const multiSkuKeys = new Set();
  spuCounts.forEach((count, key) => {
    if (count > 1) multiSkuKeys.add(key);
  });
  return multiSkuKeys;
}

/**
 * 为已加载的商品列表补齐 `multiSpec` 标记（支持分页追加后全量重算）。
 * @template {Record<string, any>} T
 * @param {ReadonlyArray<T>} items
 * @returns {Array<T & { multiSpec: boolean }>}
 */
function markMultiSpecItems(items) {
  const list = Array.isArray(items) ? items : [];
  const multiSkuKeys = buildMultiSkuSpuSet(list);
  return list.map((item) => {
    if (!item || typeof item !== "object") return item;
    const scene = String(item.scene || "").toUpperCase();
    const isClearance = scene === "CLEARANCE" || Boolean(item.isClearance);
    const spuId = String(item.spuId || "").trim();
    const key = spuId ? `${item.merchantId || ""}:${spuId}` : "";
    const multiSpec = Boolean(
      !isClearance &&
        ((Array.isArray(item.siblingSkus) && item.siblingSkus.length > 1) ||
          item.multiSpec ||
          (key && multiSkuKeys.has(key))),
    );
    if (item.multiSpec === multiSpec) return item;
    return Object.assign({}, item, { multiSpec });
  });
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
  buildMultiSkuSpuSet,
  markMultiSpecItems,
};
