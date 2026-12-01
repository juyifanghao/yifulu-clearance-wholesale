const api = require("./api");

const CART_BADGE_KEY = "market.cart.badge";
const SEARCH_HISTORY_KEY = "market.search.history";
const CART_TAB_INDEX = 3;

function money(n) {
  return (Number(n || 0) / 100).toFixed(2);
}
function priceParts(n) {
  const text = money(n);
  const dot = text.indexOf(".");
  return {
    text,
    int: dot >= 0 ? text.slice(0, dot) : text,
    dec: dot >= 0 ? text.slice(dot) : ".00",
  };
}
function shortId(raw) {
  if (!raw) return "";
  const s = String(raw).trim();
  const stripped = s.replace(
    /^(?:ord|quo|quote|quotation|afs|as|aftersales|apt|shp|ship|pay|inv|invp|checkout|usr|user|lot|off|mer)_/i,
    "",
  );
  if (stripped.length <= 10) return stripped.toUpperCase();
  return stripped.slice(0, 8).toUpperCase();
}
function accountLabel(raw) {
  if (!raw) return "";
  const s = String(raw).trim();
  if (/^(?:usr|user|u)_[0-9a-f-]{8,}$/i.test(s)) {
    return (
      "买家 " +
      s
        .replace(/^(?:usr|user|u)_/i, "")
        .replace(/-/g, "")
        .slice(0, 6)
        .toUpperCase()
    );
  }
  if (s.length > 16) return s.slice(0, 8).toUpperCase();
  return s;
}
function humanizeExplain(explain) {
  if (!explain) return "";
  return String(explain)
    .replace(/(\d+)\s*分/g, (_, cents) => "¥" + money(Number(cents)))
    .replace(/命中阶梯\s*>=\s*/g, "已享阶梯价 ≥")
    .replace(/单SKU起批/g, "起批")
    .replace(/步进\s*/g, "每次加减 ")
    .replace(/混批组\s*[A-Za-z0-9_-]+\s*/g, "店铺混批")
    .replace(/议价单\s*[A-Za-z0-9_-]+\s*/g, "议价单")
    .replace(/豁免单规格起批量/g, "已享混批（不限单款起批）")
    .replace(/，不按资产件数相乘/g, "");
}
function form(e) {
  return { [e.currentTarget.dataset.field]: e.detail.value };
}
/* 统一处理写操作提交锁与错误态。主文案为可读中文，errorRef 保留在数据态供自动化契约断言。 */
async function run(page, work) {
  if (page.data.busy) return;
  page.setData({ busy: true, error: "", errorRef: "", authState: "" });
  try {
    return await work();
  } catch (e) {
    page.setData({
      error: e.message || e.errMsg || "操作失败",
      errorRef: e.ref || "",
      authState: e.loginRequired
        ? "LOGIN_REQUIRED"
        : e.forbidden
          ? "FORBIDDEN"
          : "",
    });
  } finally {
    page.setData({ busy: false });
  }
}

/* 读查询并发控制（最新请求优先）：
 * - mode="replace"（默认：搜索/筛选/切换 Tab/刷新）：不因 busy 丢弃最新查询，递增序号并忽略过期响应；
 * - mode="append"（加载更多）：防重复并发分页，同时绑定当前查询序号，期间触发新查询时丢弃旧分页结果。 */
async function runQuery(page, work, options = {}) {
  const channel = options.channel || "default";
  const mode = options.mode === "append" ? "append" : "replace";
  if (!page.__queryState) page.__queryState = {};
  if (!page.__queryState[channel]) {
    page.__queryState[channel] = { seq: 0, activeAppend: false };
  }
  const slot = page.__queryState[channel];
  if (mode === "append") {
    if (slot.activeAppend) return;
    slot.activeAppend = true;
  } else {
    slot.seq += 1;
    slot.activeAppend = false;
  }
  const mySeq = slot.seq;
  const isCurrent = () => slot.seq === mySeq;
  page.setData({ busy: true, error: "", errorRef: "", authState: "" });
  try {
    return await work({ isCurrent });
  } catch (e) {
    if (!isCurrent()) return;
    page.setData({
      error: e.message || e.errMsg || "操作失败",
      errorRef: e.ref || "",
      authState: e.loginRequired
        ? "LOGIN_REQUIRED"
        : e.forbidden
          ? "FORBIDDEN"
          : "",
    });
  } finally {
    if (mode === "append" && isCurrent()) {
      slot.activeAppend = false;
    }
    if (isCurrent()) {
      page.setData({ busy: false });
    }
  }
}

const labels = {
  PENDING_PAYMENT: "待付款",
  ACTIVE: "待收货",
  CLOSING: "处理中",
  CANCELLED: "已取消",
  COMPLETED: "已完成",
  CLOSED: "已关闭",
  PAYMENT_EXCEPTION: "付款异常",
  UNPAID: "未支付",
  PAID: "已支付",
  CAPTURED_EXCEPTION: "付款异常待退",
  REFUNDED_EXCEPTION: "异常付款已退回",
  APPLIED: "待商家审核",
  APPROVED: "退款处理中",
  REJECTED: "商家已驳回",
  DISPUTED: "平台客服介入中",
  REFUNDING: "原路退款中",
  REFUNDED: "已退款",
  WITHDRAWN: "已撤回",
  RETURN_REQUIRED: "待寄回退货",
  RETURN_IN_TRANSIT: "退货寄回途中",
  PUBLISHED: "在售",
  SUSPENDED: "已下架",
  CONSUMED: "已下单",
  ISSUED: "商家已报价",
  QUOTED: "商家已报价",
  ACCEPTED: "已确认报价",
  REQUESTED: "待商家报价",
  EXECUTING: "退款执行中",
  EXPIRED: "已过期",
};
function state(x) {
  return labels[x] || x;
}

function orderStateText(order) {
  if (!order) return "";
  if (order.state !== "ACTIVE") return state(order.state);
  const shippedMap = order.shipped || {};
  const receivedMap = order.received || {};
  const shippedQty = Object.keys(shippedMap).reduce(
    (sum, k) => sum + Number(shippedMap[k] || 0),
    0,
  );
  const receivedQty = Object.keys(receivedMap).reduce(
    (sum, k) => sum + Number(receivedMap[k] || 0),
    0,
  );
  const isPickup = order.delivery && order.delivery.method === "PICKUP";
  if (shippedQty === 0) return isPickup ? "待备货" : "待发货";
  if (receivedQty < shippedQty) return isPickup ? "待自提" : "待收货";
  return isPickup ? "待自提" : "待收货";
}

const enums = {
  availability: {
    AVAILABLE: "有货",
    PAUSED: "暂停售卖",
    RESERVED: "抢购中",
    SOLD_OUT: "已售罄",
  },
  scene: { CLEARANCE: "企业清仓", WHOLESALE: "批发采购" },
  sceneShort: { CLEARANCE: "清仓", WHOLESALE: "批发" },
  saleMode: { TAKE_ALL: "整批买断", PIECE: "按件清仓" },
  delivery: { SHIP: "快递物流", PICKUP: "门店自提" },
  condition: {
    NEW_OVERSTOCK: "全新尾货",
    DISPLAY_SAMPLE: "展示样品",
    USED_EQUIPMENT: "二手设备",
    MIXED_ASSETS: "组合尾货",
    OTHER: "其他成色",
  },
  threshold: { QUANTITY: "按总数量", AMOUNT: "按总金额" },
  aftersalesType: { REFUND_ONLY: "仅退款", RETURN_REFUND: "退货退款" },
  appointmentState: {
    REQUESTED: "待商家确认",
    ACCEPTED: "已确认接待",
    DECLINED: "已婉拒",
    CANCELLED: "已取消",
  },
  cartStatus: {
    OK: "",
    UNPUBLISHED: "商品已下架",
    MERCHANT_INACTIVE: "店铺暂停接单",
    SCENE_NOT_ENABLED: "当前板块暂未开放",
    SELLER_TYPE_NOT_ENABLED: "当前卖家类型暂未开放",
    CATEGORY_NOT_ALLOWED: "商品类目已停用",
    SUPPLIER_DISABLED: "供货渠道暂停服务",
    OUT_OF_STOCK: "超出库存",
    MIXED_THRESHOLD_NOT_MET: "未达混批门槛",
    BELOW_MINIMUM: "未达到起批量",
    INVALID_PURCHASE_STEP: "数量需符合起批量与步长",
  },
  invoiceState: {
    REQUESTED: "待开票",
    ISSUED: "已开票",
    REJECTED: "已驳回",
    RED_FLUSH_REQUIRED: "待红冲",
    RED_FLUSHED: "已红冲",
    RED_FLUSH_PENDING_VERIFICATION: "红冲金额待核",
  },
  invoiceType: {
    NORMAL: "增值税普通发票",
    SPECIAL: "增值税专用发票",
  },
  buyerKind: {
    ENTERPRISE: "企业单位",
    PERSONAL: "个人",
  },
  trackingState: {
    COLLECTED: "已揽收",
    IN_TRANSIT: "运输中",
    OUT_FOR_DELIVERY: "派送中",
    DELIVERED: "已签收",
    EXCEPTION: "物流异常",
    UNKNOWN: "轨迹更新中",
  },
};
function label(group, value) {
  const table = enums[group] || {};
  return Object.prototype.hasOwnProperty.call(table, value)
    ? table[value]
    : value || "";
}
function go(targetUrl, options) {
  if (api && typeof api.go === "function") {
    return api.go(targetUrl, options);
  }
  const clean = String(targetUrl || "").split("?")[0];
  const tabs = (api && api.TAB_PAGES) || [
    "/pages/home/index",
    "/pages/clearance/index",
    "/pages/wholesale/index",
    "/pages/cart/index",
    "/pages/orders/index",
  ];
  if (tabs.includes(clean) && typeof wx.switchTab === "function") {
    return wx.switchTab({ url: clean });
  }
  if (options && options.redirect && typeof wx.redirectTo === "function") {
    return wx.redirectTo({ url: targetUrl });
  }
  return wx.navigateTo({ url: targetUrl });
}
function mediaUrl(listingId, evidenceId) {
  const path =
    "/api/media/" +
    encodeURIComponent(listingId) +
    "/" +
    encodeURIComponent(evidenceId);
  return api && typeof api.url === "function" ? api.url(path) : path;
}
function images(item) {
  if (!item) return [];
  const list = item.disclosure ? item.disclosure.images : item.images;
  return (list || []).map((id) => mediaUrl(item.id, id));
}
function snapshotImageId(line) {
  if (!line || !line.disclosureSnapshot) return "";
  try {
    const snap = JSON.parse(line.disclosureSnapshot);
    const imgs =
      snap && snap.disclosure && Array.isArray(snap.disclosure.images)
        ? snap.disclosure.images
        : snap && Array.isArray(snap.images)
          ? snap.images
          : [];
    return imgs.length && typeof imgs[0] === "string" ? imgs[0] : "";
  } catch (ignored) {
    return "";
  }
}
function snapshotThumb(line, orderId) {
  if (!line) return "";
  const imgId = snapshotImageId(line);
  if (!imgId) return "";
  const resolvedOrderId = orderId || line.orderId || "";
  if (
    resolvedOrderId &&
    api &&
    typeof api.cachedOrderMedia === "function"
  ) {
    const cached = api.cachedOrderMedia(resolvedOrderId, imgId);
    if (cached) return cached;
  }
  return line.listingId ? mediaUrl(line.listingId, imgId) : "";
}
function fallbackOrderThumb(e, onResolved) {
  const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
  const orderId = ds.orderId || "";
  const evidenceId = ds.evidenceId || "";
  if (
    !orderId ||
    !evidenceId ||
    !api ||
    typeof api.downloadOrderMedia !== "function"
  ) {
    return Promise.resolve("");
  }
  return api
    .downloadOrderMedia(orderId, evidenceId)
    .then((tempPath) => {
      if (tempPath && typeof onResolved === "function") {
        onResolved(orderId, evidenceId, tempPath, ds.lineId || "");
      }
      return tempPath || "";
    })
    .catch(() => "");
}
function specText(specs) {
  const keys = Object.keys(specs || {});
  return keys.map((k) => k + "：" + specs[k]).join("；");
}
function matchedTier(tiers, qty) {
  let hit = null;
  for (const t of tiers || []) {
    if (Number(qty) >= t.threshold) hit = t;
  }
  return hit || (tiers || [])[0] || null;
}
function stockText(x) {
  if (x.availability !== "AVAILABLE") {
    return label("availability", x.availability);
  }
  if (x.scene === "WHOLESALE") {
    return "现货 " + x.available + (x.unit || "件");
  }
  return x.saleMode === "TAKE_ALL"
    ? "1 整批现货"
    : "现货 " + x.available + " 件";
}
function decorateListing(x, categoryMap) {
  const tiers = x.tiers || [];
  const lowest = tiers.length > 1 ? tiers[tiers.length - 1] : null;
  const imgs = images(x);
  const unitText =
    x.scene === "CLEARANCE"
      ? x.saleMode === "TAKE_ALL"
        ? "整批"
        : "件"
      : x.unit || "件";
  const parts = priceParts(x.priceCents);
  const moqBadge =
    x.scene === "CLEARANCE"
      ? x.saleMode === "TAKE_ALL"
        ? ""
        : "1件起购"
      : x.minOrderQty
        ? x.minOrderQty + unitText + "起批"
        : "";
  const specValues = Object.keys(x.specs || {}).map((k) => x.specs[k]);
  return Object.assign({}, x, {
    priceText: parts.text,
    priceInt: parts.int,
    priceDec: parts.dec,
    moqBadge,
    specBadge: specValues.join(" / "),
    thumb: imgs[0] || "",
    sceneText: label("sceneShort", x.scene),
    availabilityText: label("availability", x.availability),
    stockText: stockText(x),
    soldOut: x.availability !== "AVAILABLE",
    categoryText: (categoryMap && categoryMap[x.category]) || x.category || "",
    saleModeText: x.saleMode ? label("saleMode", x.saleMode) : "",
    conditionText:
      x.disclosure && x.disclosure.condition
        ? label("condition", x.disclosure.condition)
        : "",
    location: (x.disclosure && x.disclosure.publicLocation) || "",
    unitText,
    moqText: x.minOrderQty
      ? x.minOrderQty +
        unitText +
        "起批" +
        (x.purchaseStep > 1 ? " · +" + x.purchaseStep + unitText : "")
      : "",
    tierHint: lowest
      ? "满" +
        lowest.threshold +
        unitText +
        " ¥" +
        money(lowest.unitPriceCents)
      : "",
    deliveryText: (x.deliveryMethods || [])
      .map((m) => label("delivery", m))
      .join(" / "),
  });
}
function filterAndSortListings(rawItems, opts) {
  const list = Array.isArray(rawItems) ? rawItems.slice() : [];
  const onlyInStock = Boolean(opts && opts.onlyInStock);
  const sortBy = (opts && opts.sortBy) || "DEFAULT";
  const filtered = onlyInStock ? list.filter((x) => !x.soldOut) : list;
  if (sortBy === "PRICE_ASC") {
    filtered.sort((a, b) => Number(a.priceCents || 0) - Number(b.priceCents || 0));
  } else if (sortBy === "PRICE_DESC") {
    filtered.sort((a, b) => Number(b.priceCents || 0) - Number(a.priceCents || 0));
  }
  return filtered;
}
function categoryNames(list) {
  const map = {};
  for (const c of list || []) map[c.code] = c.name;
  return map;
}
function query(params) {
  return Object.keys(params || {})
    .filter(
      (k) =>
        params[k] !== undefined && params[k] !== null && params[k] !== "",
    )
    .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(params[k]))
    .join("&");
}
/* 规格面板模型：从 siblingSkus 的 specs 提取规格维度，每个选项指向真实存在的 listingId。 */
function specModel(siblings, current) {
  const list = siblings || [];
  const names = [];
  for (const s of list) {
    for (const k of Object.keys(s.specs || {})) {
      if (!names.includes(k)) names.push(k);
    }
  }
  const cur = (current && current.specs) || {};
  return names.map((name) => {
    const values = [];
    for (const s of list) {
      const v = (s.specs || {})[name];
      if (v !== undefined && !values.includes(v)) values.push(v);
    }
    return {
      name,
      values: values.map((v) => {
        const target = Object.assign({}, cur, { [name]: v });
        const exact = list.find((s) =>
          names.every((n) => (s.specs || {})[n] === target[n]),
        );
        const pick = exact || list.find((s) => (s.specs || {})[name] === v);
        return {
          value: v,
          selected: cur[name] === v,
          listingId: pick.listingId,
          soldOut: !(pick.available > 0),
        };
      }),
    };
  });
}
/* 数量步进：严格遵循起批量 + 步长整数倍，不超过当前可售数。 */
function stepQuantity(qty, delta, min, step, max) {
  const lo = Math.max(1, Number(min) || 1);
  const st = Math.max(1, Number(step) || 1);
  let q = Math.floor(Number(qty) || 0);
  if (q < lo) return lo;
  const rem = (q - lo) % st;
  if (rem !== 0) {
    q = delta > 0 ? q + (st - rem) : q - rem;
  } else {
    q = delta > 0 ? q + st : q - st;
  }
  if (q < lo) q = lo;
  if (max !== undefined && max !== null && max >= lo && q > max) {
    q = lo + Math.floor((max - lo) / st) * st;
  }
  return q;
}
function quantityHint(qty, min, step, available, unit) {
  const q = Number(qty);
  const lo = Math.max(1, Number(min) || 1);
  const st = Math.max(1, Number(step) || 1);
  const u = unit || "件";
  if (!Number.isInteger(q) || q <= 0) return "请输入正整数数量";
  if (available !== undefined && available !== null && available <= 0)
    return "当前规格暂时无货";
  if (q < lo) return "最低起批量为 " + lo + u;
  if ((q - lo) % st !== 0)
    return "数量须为 " + lo + u + " 起，按 " + st + u + " 的整数倍增减";
  if (available !== undefined && available !== null && q > available)
    return "超过当前可售库存（最多 " + available + u + "）";
  return "";
}
const ISO_TZ_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;
function pad2(n) {
  return n < 10 ? "0" + n : String(n);
}
function timeText(iso) {
  if (!iso) return "";
  const s = String(iso).trim();
  if (!s) return "";
  if (ISO_TZ_RE.test(s)) {
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) {
      const bj = new Date(ms + 8 * 3600 * 1000);
      return (
        bj.getUTCFullYear() +
        "-" +
        pad2(bj.getUTCMonth() + 1) +
        "-" +
        pad2(bj.getUTCDate()) +
        " " +
        pad2(bj.getUTCHours()) +
        ":" +
        pad2(bj.getUTCMinutes())
      );
    }
  }
  if (s.length >= 16 && s.includes("T")) {
    return s.slice(0, 16).replace("T", " ");
  }
  return s;
}

/* TabBar 进货车角标与缓存计数 */
function applyTabBarBadge(count) {
  const n = Number(count || 0);
  if (n > 0) {
    if (typeof wx.setTabBarBadge === "function") {
      try {
        wx.setTabBarBadge({
          index: CART_TAB_INDEX,
          text: n > 99 ? "99+" : String(n),
        });
      } catch (ignored) {}
    }
  } else if (typeof wx.removeTabBarBadge === "function") {
    try {
      wx.removeTabBarBadge({ index: CART_TAB_INDEX });
    } catch (ignored) {}
  }
}
function getCartBadgeCount() {
  if (api && typeof api.session === "function" && !api.session()) {
    return 0;
  }
  try {
    const val = wx.getStorageSync(CART_BADGE_KEY);
    return Number(val || 0) || 0;
  } catch (ignored) {
    return 0;
  }
}
function syncCartBadge(cartOrCount) {
  let count = 0;
  if (typeof cartOrCount === "number") {
    count = Math.max(0, Math.floor(cartOrCount));
  } else if (cartOrCount && Array.isArray(cartOrCount.items)) {
    count = cartOrCount.items.length;
  } else if (cartOrCount && Array.isArray(cartOrCount.merchantGroups)) {
    count = cartOrCount.merchantGroups.reduce(
      (sum, g) => sum + ((g && g.lines && g.lines.length) || 0),
      0,
    );
  }
  try {
    wx.setStorageSync(CART_BADGE_KEY, count);
  } catch (ignored) {}
  applyTabBarBadge(count);
  return count;
}
function refreshCartBadge() {
  if (api && typeof api.session === "function" && !api.session()) {
    try {
      wx.removeStorageSync(CART_BADGE_KEY);
    } catch (ignored) {}
    applyTabBarBadge(0);
    return 0;
  }
  let cached = null;
  try {
    cached = wx.getStorageSync(CART_BADGE_KEY);
  } catch (ignored) {}
  if (cached !== null && cached !== undefined && cached !== "") {
    const count = Number(cached) || 0;
    applyTabBarBadge(count);
    return count;
  }
  if (api && typeof api.request === "function") {
    Promise.resolve()
      .then(() => api.request("/api/cart"))
      .then((c) => {
        if (c) syncCartBadge(c);
      })
      .catch(() => {});
  }
  return 0;
}

/* 商品卡片一键加购（快驴 / 1688 极速进货交互） */
function quickAddToCart(page, e) {
  const id =
    e && e.currentTarget && e.currentTarget.dataset
      ? e.currentTarget.dataset.id
      : "";
  if (!id) return Promise.resolve();
  const list = (page && page.data && page.data.items) || [];
  const item = list.find((x) => x.id === id);
  if (!item) {
    go("/pages/detail/index?id=" + encodeURIComponent(id));
    return Promise.resolve();
  }
  const minQty = Math.max(1, Number(item.minOrderQty) || 1);
  const stepQty = Math.max(1, Number(item.purchaseStep) || 1);
  const multiSku = Array.isArray(item.siblingSkus) && item.siblingSkus.length > 1;
  if (
    item.scene !== "WHOLESALE" ||
    item.soldOut ||
    multiSku ||
    (item.available !== undefined && item.available !== null && item.available < minQty)
  ) {
    go("/pages/detail/index?id=" + encodeURIComponent(id));
    return Promise.resolve();
  }
  if (api && typeof api.requireLogin === "function" && !api.requireLogin()) {
    return Promise.resolve();
  }
  return run(page, async () => {
    const cart = await api.request("/api/cart");
    const existing = ((cart && cart.items) || []).find(
      (it) => it.listingId === id,
    );
    let nextQty = minQty;
    if (existing) {
      nextQty = stepQuantity(
        existing.quantity,
        1,
        minQty,
        stepQty,
        item.available,
      );
      if (nextQty <= existing.quantity) {
        if (typeof wx.showToast === "function") {
          wx.showToast({ title: "已达最大可售库存", icon: "none" });
        }
        return;
      }
    }
    const nextCart = await api.command("cart.change", {
      listingId: id,
      quantity: nextQty,
      expectedVersion: cart ? cart.version : -1,
      selected: true,
    });
    syncCartBadge(nextCart);
    const delta = existing ? nextQty - existing.quantity : nextQty;
    if (typeof wx.showToast === "function") {
      wx.showToast({
        title: "已加购 +" + delta + (item.unitText || item.unit || "件"),
        icon: "success",
      });
    }
  });
}

/* 最近搜索历史（最多 8 条） */
function getSearchHistory() {
  try {
    const list = wx.getStorageSync(SEARCH_HISTORY_KEY);
    return Array.isArray(list) ? list.filter(Boolean).slice(0, 8) : [];
  } catch (ignored) {
    return [];
  }
}
function saveSearchHistory(raw) {
  const kw = String(raw || "").trim();
  if (!kw) return getSearchHistory();
  const prev = getSearchHistory().filter((x) => x !== kw);
  const next = [kw].concat(prev).slice(0, 8);
  try {
    wx.setStorageSync(SEARCH_HISTORY_KEY, next);
  } catch (ignored) {}
  return next;
}
function clearSearchHistory() {
  try {
    wx.removeStorageSync(SEARCH_HISTORY_KEY);
  } catch (ignored) {}
  return [];
}

/* 剪贴板一键复制（沙箱安全守护） */
function copyText(value, toastTitle) {
  const str = String(value || "").trim();
  if (!str) return;
  if (typeof wx.setClipboardData === "function") {
    wx.setClipboardData({
      data: str,
      success() {
        if (toastTitle && typeof wx.showToast === "function") {
          wx.showToast({ title: toastTitle, icon: "none" });
        }
      },
    });
  }
}

module.exports = {
  money,
  priceParts,
  shortId,
  accountLabel,
  humanizeExplain,
  form,
  run,
  runQuery,
  state,
  orderStateText,
  api,
  go,
  label,
  mediaUrl,
  images,
  snapshotImageId,
  snapshotThumb,
  fallbackOrderThumb,
  specText,
  matchedTier,
  decorateListing,
  filterAndSortListings,
  categoryNames,
  query,
  specModel,
  stepQuantity,
  quantityHint,
  timeText,
  getCartBadgeCount,
  syncCartBadge,
  refreshCartBadge,
  quickAddToCart,
  getSearchHistory,
  saveSearchHistory,
  clearSearchHistory,
  copyText,
};
