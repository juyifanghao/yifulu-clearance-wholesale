/** @module catalog
 * Listing view models, SKU selection and purchase quantity rules.
 */
const { images, label, money, priceParts } = require("./format");

/**
 * @typedef {object} CatalogListing
 * @property {string} id
 * @property {string} scene
 * @property {number} priceCents
 * @property {string} availability
 * @property {string} [category]
 * @property {string} [saleMode]
 * @property {string} [unit]
 * @property {number} [minOrderQty]
 * @property {number} [purchaseStep]
 * @property {number} [available]
 * @property {unknown[]} [siblingSkus]
 * @property {Record<string, string>} [specs]
 * @property {{threshold: number, unitPriceCents: number}[]} [tiers]
 * @property {{condition?: string, publicLocation?: string, images?: string[]}} [disclosure]
 * @property {string[]} [deliveryMethods]
 * @property {{id?: string, enabled?: boolean, thresholdType?: string, minimum?: number, waiveSkuMinimum?: boolean, quantityUnit?: string}} [mixedPolicy]
 */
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
/**
 * @param {CatalogListing} x
 */
function computeAvailabilityMeta(x) {
  const available = Math.max(0, Number(x && x.available) || 0);
  const waiveMinimum = Boolean(
    x && x.mixedPolicy && x.mixedPolicy.enabled && x.mixedPolicy.waiveSkuMinimum,
  );
  const effectiveMinQty = waiveMinimum
    ? Math.max(1, Number(x && x.purchaseStep) || 1)
    : Math.max(1, Number(x && x.minOrderQty) || 1);
  const insufficientForMoq =
    Boolean(x && x.scene === "WHOLESALE") &&
    available > 0 &&
    available < effectiveMinQty;
  const soldOut =
    !x ||
    x.availability !== "AVAILABLE" ||
    available <= 0 ||
    insufficientForMoq;
  let availabilityText = label("availability", x && x.availability);
  if (x && x.availability === "RESERVED") {
    availabilityText = "已被预订";
  } else if (x && x.availability === "PAUSED") {
    availabilityText = "暂停售卖";
  } else if ((x && x.availability === "SOLD_OUT") || available <= 0) {
    availabilityText = "已售罄";
  } else if (insufficientForMoq) {
    availabilityText = "库存不足起批";
  }
  return {
    available,
    waiveMinimum,
    effectiveMinQty,
    insufficientForMoq,
    soldOut,
    availabilityText,
  };
}
function stockText(x) {
  const meta = computeAvailabilityMeta(x);
  if (x.availability !== "AVAILABLE") {
    return meta.availabilityText;
  }
  if (meta.available <= 0) {
    return "已售罄";
  }
  if (meta.insufficientForMoq) {
    return "库存不足起批（剩 " + meta.available + (x.unit || "件") + "）";
  }
  if (x.scene === "WHOLESALE") {
    return "现货 " + x.available + (x.unit || "件");
  }
  return x.saleMode === "TAKE_ALL"
    ? "1 整批现货"
    : "现货 " + x.available + " 件";
}
/**
 * @param {CatalogListing} x Catalog listing returned by the API.
 * @param {Object<string, string>} [categoryMap] Category names indexed by code.
 */
function decorateListing(x, categoryMap) {
  const tiers = x.tiers || [];
  const lowest = tiers.length > 1 ? tiers[tiers.length - 1] : null;
  const imgs = images(x);
  const meta = computeAvailabilityMeta(x);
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
    availabilityText: meta.availabilityText,
    stockText: stockText(x),
    insufficientForMoq: meta.insufficientForMoq,
    soldOut: meta.soldOut,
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
/**
 * @template {Pick<ReturnType<typeof decorateListing>, "soldOut" | "priceCents">} T
 * @param {T[]} rawItems Decorated rows in server order.
 * @param {{onlyInStock?: boolean, sortBy?: string}} [opts] Local view settings.
 * @returns {T[]} Visible rows in display order.
 */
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

module.exports = {
  specText,
  matchedTier,
  stockText,
  decorateListing,
  filterAndSortListings,
  categoryNames,
  specModel,
  stepQuantity,
  quantityHint,
};
