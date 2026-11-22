const api = require("./api");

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
    /^(?:ord|quo|quotation|afs|aftersales|shp|ship|pay|checkout|usr|user|lot|off|mer)_/i,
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
      "尾号 " +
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
    .replace(/，不按资产件数相乘/g, "");
}
function form(e) {
  return { [e.currentTarget.dataset.field]: e.detail.value };
}
/* 统一处理忙碌态与错误态。主文案为可读中文，错误码与 requestId 放在 errorRef 次要展示。 */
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

const labels = {
  PENDING_PAYMENT: "待付款",
  ACTIVE: "已付款待履约",
  CLOSING: "关单核对中",
  CANCELLED: "已取消",
  COMPLETED: "已完成",
  CLOSED: "已关闭",
  PAYMENT_EXCEPTION: "付款异常待处理",
  UNPAID: "未支付",
  PAID: "已支付",
  CAPTURED_EXCEPTION: "异常入账待退",
  REFUNDED_EXCEPTION: "异常付款已退回",
  APPLIED: "待商家审核",
  APPROVED: "已批准待退",
  REJECTED: "商家已驳回",
  DISPUTED: "平台仲裁中",
  REFUNDING: "退款处理中",
  REFUNDED: "已退款",
  WITHDRAWN: "已撤回",
  RETURN_REQUIRED: "待买家退货",
  RETURN_IN_TRANSIT: "退货寄回途中",
  PUBLISHED: "在售",
  SUSPENDED: "已下架",
  CONSUMED: "已转订单",
  ISSUED: "商家已报价",
  ACCEPTED: "已接受待下单",
  REQUESTED: "待商家报价",
  EXPIRED: "已过期",
};
function state(x) {
  return labels[x] || x;
}

const enums = {
  availability: {
    AVAILABLE: "有货",
    RESERVED: "暂被锁定",
    SOLD_OUT: "已售罄",
  },
  scene: { CLEARANCE: "企业清仓", WHOLESALE: "批发采购" },
  sceneShort: { CLEARANCE: "清仓", WHOLESALE: "批发" },
  saleMode: { TAKE_ALL: "整批打包", PIECE: "按件清仓" },
  delivery: { SHIP: "快递物流", PICKUP: "到店自提" },
  condition: {
    NEW_OVERSTOCK: "全新尾货",
    DISPLAY_SAMPLE: "展示样品",
    USED_EQUIPMENT: "二手设备",
    MIXED_ASSETS: "混合资产",
    OTHER: "其他成色",
  },
  threshold: { QUANTITY: "按总数量", AMOUNT: "按总金额" },
  aftersalesType: { REFUND_ONLY: "仅退款", RETURN_REFUND: "退货退款" },
  cartStatus: {
    OK: "",
    UNPUBLISHED: "商品已下架或失效",
    MERCHANT_INACTIVE: "店铺暂停接单",
    OUT_OF_STOCK: "当前可售库存不足",
    MIXED_THRESHOLD_NOT_MET: "尚未达到店铺混批门槛",
    BELOW_MINIMUM: "未达到单规格起批量",
    INVALID_PURCHASE_STEP: "数量需符合起批量与加购步长",
  },
  invoiceState: {
    REQUESTED: "待平台财务开票",
    ISSUED: "已开具电子发票",
    REJECTED: "开票申请已驳回",
    RED_FLUSH_REQUIRED: "退款待红冲",
    RED_FLUSHED: "已红冲（可按净额重申）",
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
    return "可售 " + x.available + (x.unit || "件");
  }
  return x.saleMode === "TAKE_ALL"
    ? "1 整批在售"
    : "可售 " + x.available + " 件";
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
        ? "整批买断"
        : "1件起购"
      : x.minOrderQty
        ? x.minOrderQty + unitText + "起批"
        : "现货批发";
  return Object.assign({}, x, {
    priceText: parts.text,
    priceInt: parts.int,
    priceDec: parts.dec,
    moqBadge,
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
function timeText(iso) {
  if (!iso) return "";
  const s = String(iso);
  if (s.length >= 16 && s.includes("T")) {
    return s.slice(0, 16).replace("T", " ");
  }
  return s;
}

module.exports = {
  money,
  priceParts,
  shortId,
  accountLabel,
  humanizeExplain,
  form,
  run,
  state,
  api,
  go,
  label,
  mediaUrl,
  images,
  specText,
  matchedTier,
  decorateListing,
  categoryNames,
  query,
  specModel,
  stepQuantity,
  quantityHint,
  timeText,
};
