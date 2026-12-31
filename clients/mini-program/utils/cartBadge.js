/** @module cartBadge
 * Cart badge cache, tab updates and single-listing cart changes.
 */
const api = require("./api");
const routes = require("./routes");
const { stepQuantity, resolveCartAddDelta } = require("./catalog");

const CART_BADGE_KEY = "market.cart.badge";
const CART_TAB_INDEX = 2;

/** @type {number | null} */
let cachedBadgeCount = null;
/** @type {string} */
let cachedBadgeSessionKey = "";

/** @returns {string} */
function currentSessionKey() {
  const s = api && typeof api.session === "function" ? api.session() : null;
  if (!s) return "";
  return String(s.token || s.userId || "");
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
  const sessKey = currentSessionKey();
  if (!sessKey) {
    cachedBadgeCount = null;
    cachedBadgeSessionKey = "";
    return 0;
  }
  if (cachedBadgeCount !== null && cachedBadgeSessionKey === sessKey) {
    return cachedBadgeCount;
  }
  try {
    const val = wx.getStorageSync(CART_BADGE_KEY);
    const count = Number(val || 0) || 0;
    cachedBadgeCount = count;
    cachedBadgeSessionKey = sessKey;
    return count;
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
  const sessKey = currentSessionKey();
  cachedBadgeCount = sessKey ? count : null;
  cachedBadgeSessionKey = sessKey;
  try {
    wx.setStorageSync(CART_BADGE_KEY, count);
  } catch (ignored) {}
  applyTabBarBadge(count);
  return count;
}
/**
 * @returns {number} Cached count, or zero while an uncached cart loads.
 */
function refreshCartBadge() {
  const sessKey = currentSessionKey();
  if (!sessKey) {
    cachedBadgeCount = null;
    cachedBadgeSessionKey = "";
    try {
      wx.removeStorageSync(CART_BADGE_KEY);
    } catch (ignored) {}
    applyTabBarBadge(0);
    return 0;
  }
  if (cachedBadgeCount !== null && cachedBadgeSessionKey === sessKey) {
    applyTabBarBadge(cachedBadgeCount);
    return cachedBadgeCount;
  }
  let cached = null;
  try {
    cached = wx.getStorageSync(CART_BADGE_KEY);
  } catch (ignored) {}
  if (cached !== null && cached !== undefined && cached !== "") {
    const count = Number(cached) || 0;
    cachedBadgeCount = count;
    cachedBadgeSessionKey = sessKey;
    applyTabBarBadge(count);
    return count;
  }
  if (api && typeof api.request === "function") {
    const reqSessKey = sessKey;
    Promise.resolve()
      .then(() => api.request("/api/cart"))
      .then((c) => {
        if (c && currentSessionKey() === reqSessKey) syncCartBadge(c);
      })
      .catch(() => {});
  }
  return 0;
}

/* 商品卡片一键加购（快驴 / 1688 极速进货交互） */
/**
 * @param {{data: {items: ReturnType<typeof import("./catalog").decorateListing>[]}}} page Current page and its visible listings.
 * @param {{currentTarget: {dataset: {id?: string}}}} e Product card event.
 * @param {Function} run Shared page busy and error handler.
 * @param {Function} go Shared navigation handler.
 * @returns {Promise<void>}
 */
function quickAddToCart(page, e, run, go) {
  const id =
    e && e.currentTarget && e.currentTarget.dataset
      ? e.currentTarget.dataset.id
      : "";
  if (!id) return Promise.resolve();
  const list = (page && page.data && page.data.items) || [];
  const item = list.find((x) => x.id === id);
  if (!item) {
    go(routes.ROUTES.DETAIL + "?id=" + encodeURIComponent(id));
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
    go(routes.ROUTES.DETAIL + "?id=" + encodeURIComponent(id));
    return Promise.resolve();
  }
  if (api && typeof api.requireLogin === "function" && !api.requireLogin()) {
    return Promise.resolve();
  }
  return run(page, async () => {
    /** @type {{items: {listingId: string, quantity: number}[], version: number}} */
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

/**
 * 详情页加入进货车：先读取进货车现有数量并按商品步长对齐增量，避免奇步长累加触发 422。
 * @param {any} item
 * @param {number} requestedQty
 * @returns {Promise<{ maxStock: boolean, cartCount?: number, delta: number, targetQty: number, adjusted: boolean }>}
 */
async function addDetailListingToCart(item, requestedQty) {
  const id = item && item.id;
  let existingQty = 0;
  if (
    id &&
    item &&
    item.scene === "WHOLESALE" &&
    api &&
    typeof api.request === "function"
  ) {
    try {
      const cart = await api.request("/api/cart");
      const items = (cart && Array.isArray(cart.items) && cart.items) || [];
      let existing = items.find((it) => it && it.listingId === id);
      if (!existing && cart && Array.isArray(cart.merchantGroups)) {
        for (const g of cart.merchantGroups) {
          const hit = ((g && g.lines) || []).find(
            (l) => l && l.listingId === id,
          );
          if (hit) {
            existing = hit;
            break;
          }
        }
      }
      if (existing) existingQty = Number(existing.quantity) || 0;
    } catch (ignored) {
      // Optional pre-read: fall back to requested delta if /api/cart is unavailable.
    }
  }
  const plan = resolveCartAddDelta(item, requestedQty, existingQty);
  if (plan.status === "MAX_STOCK") {
    if (typeof wx.showToast === "function") {
      wx.showToast({ title: "已达最大可售库存", icon: "none" });
    }
    return {
      maxStock: true,
      delta: 0,
      targetQty: plan.targetQty,
      adjusted: false,
    };
  }
  const nextCart = await api.command("cart.batchChange", {
    items: [
      {
        listingId: id,
        delta: plan.delta,
        selected: true,
      },
    ],
  });
  const cartCount = syncCartBadge(nextCart);
  if (typeof wx.showToast === "function") {
    const unit = (item && (item.unitText || item.unit)) || "件";
    wx.showToast(
      plan.adjusted
        ? { title: "已按步长加购至 " + plan.targetQty + unit, icon: "none" }
        : { title: "已加入进货车", icon: "success" },
    );
  }
  return {
    maxStock: false,
    cartCount,
    delta: plan.delta,
    targetQty: plan.targetQty,
    adjusted: plan.adjusted,
  };
}

module.exports = {
  CART_TAB_INDEX,
  getCartBadgeCount,
  syncCartBadge,
  refreshCartBadge,
  quickAddToCart,
  addDetailListingToCart,
};
