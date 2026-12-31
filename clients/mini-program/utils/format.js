/** @module format
 * Display values and media references used across buyer pages.
 */
const api = require("./api");

/**
 * @param {number|string} n Amount in cents.
 * @returns {string} Amount with two decimal places.
 */
function money(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num === 0) return "0.00";
  const formatted = (num / 100).toFixed(2);
  return formatted === "-0.00" ? "0.00" : formatted;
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
  const val =
    typeof raw === "object"
      ? raw.login || raw.nickname || raw.displayName || raw.name || raw.userId || raw.id || ""
      : raw;
  const s = String(val || "").trim();
  if (!s) return "";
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
/**
 * 判断标识是否形如内部系统编码或原始系统账号（如 DEMO-COMP-RACK-20、CHAIR-A、wx_001、usr_xxx）。
 * @param {unknown} raw
 * @returns {boolean}
 */
function isInternalIdentifier(raw) {
  const s = String(raw || "").trim().replace(/^#/, "");
  if (!s) return true;
  if (/^买家\s+[0-9A-F]{4,}$/i.test(s)) return true;
  if (/[\u4e00-\u9fff]/.test(s)) return false;
  if (
    /^(?:demo|test|sku|lot|ast|asset|comp|tmp|internal|user|usr|wx|deleted|buyer|ord|quo|afs|as|shp|pay|inv|mer|off|u)[-_]/i.test(
      s,
    )
  ) {
    return true;
  }
  if (/^[0-9a-f-]{12,}$/i.test(s) || /^\d{6,}$/.test(s)) return true;
  if (/^[A-Z0-9][A-Z0-9_.-]{3,}$/.test(s)) return true;
  return /^[A-Za-z0-9_.-]{16,}$/.test(s);
}
/**
 * 解析会员中心头部友好展示名与副账号句柄，屏蔽内部系统编码。
 * @param {any} profile
 * @param {string} [rawLoginFallback]
 * @param {string} [userIdShort]
 * @returns {{ accountDisplayName: string, accountSubHandle: string }}
 */
function resolveMemberHeaderDisplay(profile, rawLoginFallback, userIdShort) {
  const obj = profile && typeof profile === "object" ? profile : null;
  const rawLogin = String((obj && obj.login) || rawLoginFallback || "").trim();
  const friendly = (
    obj
      ? [obj.enterpriseName, obj.companyName, obj.shopName, obj.nickname, obj.displayName, obj.name]
      : []
  )
    .map((v) => String(v || "").trim())
    .find((v) => v && !isInternalIdentifier(v));
  if (friendly) {
    return {
      accountDisplayName: friendly,
      accountSubHandle:
        rawLogin && rawLogin !== friendly && !rawLogin.startsWith("wx_") ? rawLogin : "",
    };
  }
  if (rawLogin && !isInternalIdentifier(rawLogin)) {
    return { accountDisplayName: rawLogin, accountSubHandle: "" };
  }
  return {
    accountDisplayName: "企业采购会员",
    accountSubHandle:
      rawLogin && !rawLogin.startsWith("wx_")
        ? rawLogin
        : userIdShort
          ? "ID " + userIdShort
          : "",
  };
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

const labels = {
  AWAITING_FREIGHT_QUOTE: "待商家核定运费",
  AWAITING_FREIGHT_CONFIRM: "待确认核定运费",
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
  APPLIED: "待商家处理",
  COUNTER_OFFERED: "待确认赔付",
  APPROVED: "退款处理中",
  REJECTED: "商家已驳回",
  DISPUTED: "客服复核中",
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

function sumOrderQtyMap(map) {
  if (!map || typeof map !== "object") return 0;
  return Object.keys(map).reduce(
    (sum, k) => sum + Math.max(0, Number(map[k] || 0)),
    0,
  );
}

function orderStateText(order) {
  if (!order) return "";
  if (order.state !== "ACTIVE") return state(order.state);
  const rb = order.refundBudget || {};
  const shippedQty = sumOrderQtyMap(order.shipped);
  const receivedQty = sumOrderQtyMap(order.received);
  const inTransitRefundedQty = sumOrderQtyMap(rb.inTransitRefundedQty);
  const unshippedRefundedQty = sumOrderQtyMap(rb.unshippedRefundedQty);
  const hasLines = Array.isArray(order.lines) && order.lines.length > 0;
  const orderedQty = hasLines
    ? order.lines.reduce(
        (sum, line) => sum + Math.max(0, Number((line && line.quantity) || 0)),
        0,
      )
    : 0;
  const inTransitUnreceivedQty = Math.max(
    0,
    shippedQty - receivedQty - inTransitRefundedQty,
  );
  const unshippedQty = hasLines
    ? Math.max(0, orderedQty - shippedQty - unshippedRefundedQty)
    : 0;
  const isPickup = order.delivery && order.delivery.method === "PICKUP";
  if (inTransitUnreceivedQty > 0) {
    if (unshippedQty > 0) {
      return isPickup ? "部分备妥 · 待自提" : "部分发货 · 待收货";
    }
    return isPickup ? "待自提" : "待收货";
  }
  if (shippedQty === 0) return isPickup ? "待备货" : "待发货";
  if (unshippedQty > 0 || !hasLines) {
    return isPickup ? "部分已提 · 待备余货" : "部分已签收 · 待发余货";
  }
  return "售后核实中";
}

const enums = {
  availability: {
    AVAILABLE: "有货",
    PAUSED: "暂停售卖",
    RESERVED: "已被预订",
    SOLD_OUT: "已售罄",
  },
  scene: { CLEARANCE: "企业清仓", WHOLESALE: "批发采购" },
  sceneShort: { CLEARANCE: "清仓", WHOLESALE: "批发" },
  saleMode: { TAKE_ALL: "整批买断", PIECE: "按件清仓" },
  delivery: { SHIP: "快递物流", PICKUP: "门店自提" },
  condition: {
    NEW_OVERSTOCK: "全新尾货",
    DISPLAY_SAMPLE: "展示样品",
    USED_EQUIPMENT: "库存整备设备",
    MIXED_ASSETS: "组合尾货",
    OTHER: "其他成色",
  },
  threshold: { QUANTITY: "按总数量", AMOUNT: "按总金额" },
  aftersalesType: { REFUND_ONLY: "仅退款", RETURN_REFUND: "退货退款" },
  aftersalesResolutionMode: {
    QUANTITY_REFUND: "按数量退货/退款",
    NEGOTIATED_COMPENSATION: "协商折价赔偿（不退货）",
    PARTIAL_ASSET_RETURN: "部分破损退赔",
  },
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
    RED_FLUSH_PENDING: "待红冲",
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
  purchasePurpose: {
    PERSONAL_USE: "个人自用",
    STORE_RESTOCK: "个体门店进货",
    ENTERPRISE_PROCUREMENT: "企业采购",
  },
  freightMode: {
    FIXED: "固定运费",
    FREE: "卖家包邮",
    PER_UNIT: "按件阶梯运费",
    BY_WEIGHT: "按重阶梯运费",
    FREIGHT_COLLECT: "专线运费到付",
    NEGOTIATED_FREIGHT: "大宗协商运费",
    PICKUP_FREE: "门店自提免运费",
    MIXED: "组合运费",
  },
};
function label(group, value) {
  const table = enums[group] || {};
  return Object.prototype.hasOwnProperty.call(table, value)
    ? table[value]
    : value || "";
}

function isAbsoluteHttpUrl(raw) {
  return typeof raw === "string" && /^https?:\/\//i.test(raw.trim());
}
function mediaUrl(listingId, evidenceId) {
  const ref = String(evidenceId || "").trim();
  if (!ref) return "";
  if (isAbsoluteHttpUrl(ref)) return ref;
  const path =
    "/api/media/" +
    encodeURIComponent(listingId) +
    "/" +
    encodeURIComponent(ref);
  return api && typeof api.url === "function" ? api.url(path) : path;
}
/**
 * @param {string} merchantId
 * @returns {string}
 */
function shopLogoUrl(merchantId) {
  const id = String(merchantId || "").trim();
  if (!id) return "";
  const path = "/api/shops/" + encodeURIComponent(id) + "/logo";
  return api && typeof api.url === "function" ? api.url(path) : path;
}
function images(item) {
  if (!item) return [];
  const directUrls =
    (item.disclosure && Array.isArray(item.disclosure.imageUrls) && item.disclosure.imageUrls) ||
    (Array.isArray(item.imageUrls) && item.imageUrls) ||
    null;
  if (directUrls && directUrls.length > 0) {
    return directUrls
      .map((entry) => {
        if (typeof entry === "string") return mediaUrl(item.id, entry);
        if (entry && typeof entry === "object") {
          const direct = entry.publicUrl || entry.url || entry.id || "";
          return mediaUrl(item.id, direct);
        }
        return "";
      })
      .filter(Boolean);
  }
  const list = item.disclosure ? item.disclosure.images : item.images;
  return (list || [])
    .map((entry) => {
      if (typeof entry === "string") return mediaUrl(item.id, entry);
      if (entry && typeof entry === "object") {
        return mediaUrl(item.id, entry.publicUrl || entry.url || entry.id || "");
      }
      return "";
    })
    .filter(Boolean);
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
/**
 * Resolve an order-line snapshot thumbnail without ever calling anonymous `/api/media/...`.
 * Direct HTTP(S) URLs are returned as-is; internal evidence IDs use cached authenticated order media
 * and otherwise return `""` so the UI renders its placeholder while prefetch runs.
 * @param {{orderId?: string, listingId?: string, disclosureSnapshot?: string}} line Order line with historical disclosure.
 * @param {string} [orderId] Order whose downloaded media takes priority.
 * @returns {string}
 */
function snapshotThumb(line, orderId) {
  if (!line) return "";
  const imgId = snapshotImageId(line);
  if (!imgId) return "";
  const ref = String(imgId).trim();
  if (!ref) return "";
  if (isAbsoluteHttpUrl(ref)) return ref;
  const resolvedOrderId = orderId || line.orderId || "";
  if (
    resolvedOrderId &&
    api &&
    typeof api.cachedOrderMedia === "function"
  ) {
    const cached = api.cachedOrderMedia(resolvedOrderId, ref);
    if (cached) return cached;
  }
  return "";
}
/**
 * Batch-prefetch authenticated order snapshot thumbnails via `/api/order-media/{orderId}/{evidenceId}`.
 * @param {Array<{orderId?: string, evidenceId?: string}>} entries
 * @returns {Promise<Record<string, string>>}
 */
function prefetchOrderMedia(entries) {
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    !api ||
    typeof api.downloadOrderMedia !== "function"
  ) {
    return Promise.resolve({});
  }
  /** @type {Map<string, {orderId: string, evidenceId: string}>} */
  const unique = new Map();
  for (const entry of entries) {
    const orderId = entry && entry.orderId ? String(entry.orderId).trim() : "";
    const evidenceId =
      entry && entry.evidenceId ? String(entry.evidenceId).trim() : "";
    if (!orderId || !evidenceId || isAbsoluteHttpUrl(evidenceId)) continue;
    const key = orderId + ":" + evidenceId;
    if (!unique.has(key)) {
      unique.set(key, { orderId, evidenceId });
    }
  }
  if (!unique.size) return Promise.resolve({});
  const CONCURRENCY = 5;
  const items = Array.from(unique.entries());
  /** @type {Record<string, string>} */
  const resolved = {};
  let cursor = 0;
  const runNext = () => {
    if (cursor >= items.length) return Promise.resolve();
    const [key, item] = items[cursor++];
    return Promise.resolve()
      .then(() => api.downloadOrderMedia(item.orderId, item.evidenceId))
      .then((tempPath) => {
        if (tempPath) resolved[key] = tempPath;
      })
      .catch(() => {})
      .then(runNext);
  };
  const workerCount = Math.min(CONCURRENCY, items.length);
  const workers = [];
  for (let i = 0; i < workerCount; i += 1) {
    workers.push(runNext());
  }
  return Promise.all(workers).then(() => resolved);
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

/** @type {Record<string, number>} */
const CN_NUM_DIGITS = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const CN_PICKUP_ORDINAL_RE =
  /([一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])(?:号|仓|店|库|门|栋|区|期|分店|门店|自提点|网点)/;
const CN_PICKUP_TAIL_RE =
  /([一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])$/;
const ARABIC_PICKUP_ORDINAL_RE = /(\d+)/;

/**
 * Parse Chinese numerals 1..99 (e.g. 一, 二, 十, 十一, 二十, 九十九).
 * @param {string | null | undefined} raw
 * @returns {number | null}
 */
function parseChineseNumber(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s === "十") return 10;
  const tenIdx = s.indexOf("十");
  if (tenIdx !== -1) {
    const tensPart = s.slice(0, tenIdx);
    const onesPart = s.slice(tenIdx + 1);
    const tens = tensPart ? CN_NUM_DIGITS[tensPart] : 1;
    const ones = onesPart ? CN_NUM_DIGITS[onesPart] : 0;
    if (
      typeof tens !== "number" ||
      typeof ones !== "number" ||
      tens < 1 ||
      tens > 9 ||
      ones < 0 ||
      ones > 9
    ) {
      return null;
    }
    return tens * 10 + ones;
  }
  if (s.length === 1 && typeof CN_NUM_DIGITS[s] === "number" && CN_NUM_DIGITS[s] >= 1) {
    return CN_NUM_DIGITS[s];
  }
  return null;
}

/**
 * Extract natural sort ordinal from a pickup point name (Chinese 1..99 or Arabic 1..999).
 * @param {string | null | undefined} name
 * @returns {number}
 */
function pickupPointOrdinal(name) {
  const text = String(name || "").trim();
  if (!text) return Number.MAX_SAFE_INTEGER;
  const cnMatch = text.match(CN_PICKUP_ORDINAL_RE) || text.match(CN_PICKUP_TAIL_RE);
  if (cnMatch) {
    const val = parseChineseNumber(cnMatch[1]);
    if (val !== null) return val;
  }
  const numMatch = text.match(ARABIC_PICKUP_ORDINAL_RE);
  if (numMatch) {
    const val = Number(numMatch[1]);
    if (Number.isFinite(val) && val >= 0) return val;
  }
  return Number.MAX_SAFE_INTEGER;
}

/**
 * Natural sort for enabled pickup points: Chinese numerals (一..九十九), Arabic numbers (1..999),
 * then `localeCompare("zh-CN")` and stable `id` tie-breaker.
 * @template {{id?: string, name?: string}} T
 * @param {ReadonlyArray<T> | null | undefined} points
 * @returns {T[]}
 */
function sortPickupPoints(points) {
  if (!Array.isArray(points)) return [];
  if (points.length <= 1) return points.slice();
  return points.slice().sort((a, b) => {
    const nameA = String((a && a.name) || "").trim();
    const nameB = String((b && b.name) || "").trim();
    const rankDiff = pickupPointOrdinal(nameA) - pickupPointOrdinal(nameB);
    if (rankDiff !== 0) return rankDiff;
    const nameDiff = nameA.localeCompare(nameB, "zh-CN");
    if (nameDiff !== 0) return nameDiff;
    const idA = String((a && a.id) || "");
    const idB = String((b && b.id) || "");
    return idA.localeCompare(idB);
  });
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

const ISO_TZ_RE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;
function pad2(n) {
  return n < 10 ? "0" + n : String(n);
}
/**
 * @param {number|Date} [input]
 * @returns {string} YYYY-MM-DD in Asia/Shanghai (UTC+8).
 */
function shanghaiDateText(input) {
  const ms =
    input instanceof Date
      ? input.getTime()
      : typeof input === "number"
        ? input
        : Date.now();
  if (!Number.isFinite(ms)) return "";
  const bj = new Date(ms + 8 * 3600 * 1000);
  return (
    bj.getUTCFullYear() +
    "-" +
    pad2(bj.getUTCMonth() + 1) +
    "-" +
    pad2(bj.getUTCDate())
  );
}
/**
 * @param {string} iso Timestamp to display. Zoned timestamps use UTC+8.
 * @param {boolean} [includeSeconds]
 */
function timeText(iso, includeSeconds) {
  if (!iso) return "";
  const s = String(iso).trim();
  if (!s) return "";
  if (ISO_TZ_RE.test(s)) {
    const ms = Date.parse(s.replace(" ", "T"));
    if (Number.isFinite(ms)) {
      const bj = new Date(ms + 8 * 3600 * 1000);
      const base =
        bj.getUTCFullYear() +
        "-" +
        pad2(bj.getUTCMonth() + 1) +
        "-" +
        pad2(bj.getUTCDate()) +
        " " +
        pad2(bj.getUTCHours()) +
        ":" +
        pad2(bj.getUTCMinutes());
      return includeSeconds ? base + ":" + pad2(bj.getUTCSeconds()) : base;
    }
  }
  const limit = includeSeconds ? 19 : 16;
  if (s.length >= 16 && s.includes("T")) {
    return s.slice(0, limit).replace("T", " ");
  }
  return s;
}

module.exports = {
  money,
  priceParts,
  shortId,
  accountLabel,
  isInternalIdentifier,
  resolveMemberHeaderDisplay,
  humanizeExplain,
  state,
  orderStateText,
  label,
  mediaUrl,
  shopLogoUrl,
  images,
  snapshotImageId,
  snapshotThumb,
  prefetchOrderMedia,
  fallbackOrderThumb,
  sortPickupPoints,
  query,
  pad2,
  shanghaiDateText,
  timeText,
};
