/** @module frequentCart
 * 常购清单加车步长对齐、混批免单款起批低库存生效起购量计算与纯清仓空态跳转纯函数模块。
 * 零外部副作用，不依赖全局 wx 对象，支持小程序运行时与 Vitest/Node 单元测试直接复用。
 */
const { alignPurchaseQuantity } = require("../../utils/catalog");

/**
 * 解析常购商品的有效起购量与混批免起批标记。
 * @param {any} item
 */
function resolveFrequentEffectiveMin(item) {
  const minOrderQty = Math.max(
    1,
    Math.floor(Number(item && item.minOrderQty) || 1),
  );
  const purchaseStep = Math.max(
    1,
    Math.floor(Number(item && item.purchaseStep) || 1),
  );
  const hasAvail =
    item &&
    item.available !== undefined &&
    item.available !== null &&
    Number.isFinite(Number(item.available));
  const available = hasAvail ? Math.max(0, Math.floor(Number(item.available))) : null;
  const inferredWaivable =
    Boolean(item && item.purchasable) &&
    Boolean(item && item.scene === "WHOLESALE") &&
    available !== null &&
    available >= purchaseStep &&
    available < minOrderQty;
  const mixedWaivable =
    typeof (item && item.mixedWaivable) === "boolean"
      ? item.mixedWaivable
      : inferredWaivable;
  const explicitEffective = Number(item && item.effectiveMinQty);
  const effectiveMinQty =
    Number.isFinite(explicitEffective) && explicitEffective > 0
      ? Math.floor(explicitEffective)
      : mixedWaivable
        ? purchaseStep
        : minOrderQty;
  return {
    minOrderQty,
    purchaseStep,
    available,
    mixedWaivable,
    effectiveMinQty,
  };
}

/**
 * 从 `/api/cart` 快照构建 `listingId -> { quantity, available }` 映射。
 * @param {any} cart
 * @returns {Record<string, { quantity: number, available: number | null }>}
 */
function readCartLineMap(cart) {
  /** @type {Record<string, { quantity: number, available: number | null }>} */
  const map = Object.create(null);
  if (!cart || typeof cart !== "object") return map;
  const mergeLine = (entry) => {
    if (!entry || !entry.listingId) return;
    const id = String(entry.listingId);
    const qty = Math.max(0, Math.floor(Number(entry.quantity) || 0));
    const hasAvail =
      entry.available !== undefined &&
      entry.available !== null &&
      Number.isFinite(Number(entry.available));
    const avail = hasAvail ? Math.max(0, Math.floor(Number(entry.available))) : null;
    const prev = map[id];
    if (!prev) {
      map[id] = { quantity: qty, available: avail };
    } else {
      map[id] = {
        quantity: Math.max(prev.quantity, qty),
        available: avail !== null ? avail : prev.available,
      };
    }
  };
  if (Array.isArray(cart.items)) {
    for (const it of cart.items) mergeLine(it);
  }
  if (Array.isArray(cart.merchantGroups)) {
    for (const group of cart.merchantGroups) {
      if (group && Array.isArray(group.lines)) {
        for (const line of group.lines) mergeLine(line);
      }
    }
  }
  return map;
}

/**
 * 计算单款常购商品基于当前进货车快照的步长对齐增量。
 * @param {any} item
 * @param {any} cartOrQty `/api/cart` 快照对象，或该商品在进货车内的已有数量
 * @returns {{
 *   status: "ADD" | "MAX_STOCK" | "INSUFFICIENT_STOCK",
 *   delta: number,
 *   targetQty: number,
 *   inCart: number,
 *   effectiveMinQty: number,
 *   minOrderQty: number,
 *   purchaseStep: number,
 *   mixedWaivable: boolean,
 *   adjusted: boolean
 * }}
 */
function computeFrequentCartAddPlan(item, cartOrQty) {
  const meta = resolveFrequentEffectiveMin(item);
  const listingId = String((item && (item.listingId || item.id)) || "");
  let inCart = 0;
  let cartAvailable = null;
  if (typeof cartOrQty === "number") {
    inCart = Math.max(0, Math.floor(Number(cartOrQty) || 0));
  } else if (cartOrQty && typeof cartOrQty === "object" && listingId) {
    const lineMap = readCartLineMap(cartOrQty);
    const hit = lineMap[listingId];
    if (hit) {
      inCart = hit.quantity;
      cartAvailable = hit.available;
    }
  }
  const available = cartAvailable !== null ? cartAvailable : meta.available;
  const waived = meta.mixedWaivable || meta.effectiveMinQty < meta.minOrderQty;

  if (inCart <= 0) {
    if (available !== null && available < meta.effectiveMinQty) {
      return {
        status: "INSUFFICIENT_STOCK",
        delta: 0,
        targetQty: 0,
        inCart: 0,
        effectiveMinQty: meta.effectiveMinQty,
        minOrderQty: meta.minOrderQty,
        purchaseStep: meta.purchaseStep,
        mixedWaivable: meta.mixedWaivable,
        adjusted: false,
      };
    }
    return {
      status: "ADD",
      delta: meta.effectiveMinQty,
      targetQty: meta.effectiveMinQty,
      inCart: 0,
      effectiveMinQty: meta.effectiveMinQty,
      minOrderQty: meta.minOrderQty,
      purchaseStep: meta.purchaseStep,
      mixedWaivable: meta.mixedWaivable,
      adjusted: false,
    };
  }

  if (available !== null && inCart >= available) {
    return {
      status: "MAX_STOCK",
      delta: 0,
      targetQty: inCart,
      inCart,
      effectiveMinQty: meta.effectiveMinQty,
      minOrderQty: meta.minOrderQty,
      purchaseStep: meta.purchaseStep,
      mixedWaivable: meta.mixedWaivable,
      adjusted: false,
    };
  }

  const desired =
    inCart < meta.effectiveMinQty
      ? meta.effectiveMinQty
      : inCart + meta.purchaseStep;
  const targetQty = alignPurchaseQuantity(
    desired,
    meta.minOrderQty,
    meta.purchaseStep,
    available,
    waived,
  );
  if (targetQty <= inCart) {
    return {
      status: "MAX_STOCK",
      delta: 0,
      targetQty: inCart,
      inCart,
      effectiveMinQty: meta.effectiveMinQty,
      minOrderQty: meta.minOrderQty,
      purchaseStep: meta.purchaseStep,
      mixedWaivable: meta.mixedWaivable,
      adjusted: false,
    };
  }
  return {
    status: "ADD",
    delta: targetQty - inCart,
    targetQty,
    inCart,
    effectiveMinQty: meta.effectiveMinQty,
    minOrderQty: meta.minOrderQty,
    purchaseStep: meta.purchaseStep,
    mixedWaivable: meta.mixedWaivable,
    adjusted: targetQty !== desired,
  };
}

/**
 * 批量规划常购清单「一键全加进货车」请求：仅保留 delta > 0 的商品，避免单款封顶或低库存毒化整批请求。
 * @param {any[]} items
 * @param {any} cart
 */
function planFrequentBatchCartAdd(items, cart) {
  const list = Array.isArray(items) ? items : [];
  /** @type {{ listingId: string, delta: number, selected: boolean }[]} */
  const mutations = [];
  let skippedMaxStockCount = 0;
  let skippedInsufficientCount = 0;

  for (const item of list) {
    if (
      !item ||
      !item.listingId ||
      item.scene !== "WHOLESALE" ||
      item.purchasable === false ||
      item.canQuickCart === false
    ) {
      continue;
    }
    const plan = computeFrequentCartAddPlan(item, cart);
    if (plan.status === "ADD" && plan.delta > 0) {
      mutations.push({
        listingId: String(item.listingId),
        delta: plan.delta,
        selected: true,
      });
    } else if (plan.status === "MAX_STOCK") {
      skippedMaxStockCount += 1;
    } else {
      skippedInsufficientCount += 1;
    }
  }

  return {
    mutations,
    skippedMaxStockCount,
    skippedInsufficientCount,
    skippedCount: skippedMaxStockCount + skippedInsufficientCount,
  };
}

/**
 * 根据部署场景开关计算常购空态引导按钮的目标 Tab 路径与文案。
 * @param {boolean} wholesaleEnabled
 * @param {boolean} clearanceEnabled
 */
function resolveEmptyBrowseTarget(wholesaleEnabled, clearanceEnabled) {
  if (wholesaleEnabled) {
    return {
      emptyBrowseUrl: "/pages/category/index",
      emptyBrowseText: "去逛源头批发",
    };
  }
  if (clearanceEnabled) {
    return {
      emptyBrowseUrl: "/subpackages/catalog/pages/clearance/index",
      emptyBrowseText: "去逛企业清仓",
    };
  }
  return {
    emptyBrowseUrl: "/pages/home/index",
    emptyBrowseText: "去逛商城首页",
  };
}

module.exports = {
  resolveFrequentEffectiveMin,
  readCartLineMap,
  computeFrequentCartAddPlan,
  planFrequentBatchCartAdd,
  resolveEmptyBrowseTarget,
};
