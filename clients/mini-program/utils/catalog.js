/** @module catalog
 * Listing view models, SKU selection and purchase quantity rules.
 */
const { images, label, money, priceParts } = require("./format");

/**
 * @typedef {object} CatalogListing
 * @property {string} id
 * @property {string} scene
 * @property {number} priceCents
 * @property {number | null} [moqUnitPriceCents]
 * @property {number} [minPurchaseTotalCents]
 * @property {number | null} [lowestUnitPriceCents]
 * @property {boolean | null} [mixedMoqWaivable]
 * @property {string} availability
 * @property {string} [category]
 * @property {string} [saleMode]
 * @property {string} [unit]
 * @property {string} [baseUnit]
 * @property {number} [unitsPerPackage]
 * @property {string | null} [packagingSpecText]
 * @property {string | null} [referenceBaseUnitPriceText]
 * @property {boolean} [supportsSingleUnit]
 * @property {boolean} [supportsSampleBuy]
 * @property {number | null} [sampleUnitPriceCents]
 * @property {number | null} [maxSampleQty]
 * @property {boolean} [supportsMixedBatch]
 * @property {boolean} [supportsInspection]
 * @property {number} [minOrderQty]
 * @property {number} [purchaseStep]
 * @property {number} [available]
 * @property {{name?: string, quantity?: number, unit?: string}[]} [assets]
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
/**
 * 解析按件清仓（PIECE）实物清单统一单位；优先取顶层商品单位，否则当多条清单单位一致且非空时取清单单位，兜底「件」。
 * @param {any} x
 * @returns {string}
 */
function resolveClearancePieceUnit(x) {
  const explicit = x && typeof x.unit === "string" ? x.unit.trim() : "";
  if (explicit && explicit !== "整批") {
    return explicit;
  }
  const assets = Array.isArray(x && x.assets) ? x.assets : [];
  const units = assets
    .map((asset) =>
      asset && typeof asset.unit === "string" ? asset.unit.trim() : "",
    )
    .filter(Boolean);
  if (units.length > 0) {
    const first = units[0];
    return units.every((u) => u === first) ? first : "件";
  }
  return "件";
}
/**
 * 统一解析任意目录商品（清仓整批 / 按件清仓 / 批发）的展示计量单位。
 * @param {any} x
 * @returns {string}
 */
function resolveListingUnit(x) {
  if (x && x.scene === "CLEARANCE") {
    return x.saleMode === "TAKE_ALL"
      ? "整批"
      : resolveClearancePieceUnit(x);
  }
  return (x && typeof x.unit === "string" && x.unit.trim()) || "件";
}
function stockText(x) {
  const meta = computeAvailabilityMeta(x);
  if (x.availability !== "AVAILABLE") {
    return meta.availabilityText;
  }
  if (meta.available <= 0) {
    return "已售罄";
  }
  const unit = resolveListingUnit(x);
  if (meta.insufficientForMoq) {
    return "库存不足起批（剩 " + meta.available + unit + "）";
  }
  if (x.scene === "WHOLESALE") {
    return "现货 " + x.available + unit;
  }
  return x.saleMode === "TAKE_ALL"
    ? "1 整批现货"
    : "现货 " + x.available + " " + unit;
}
/**
 * 计算批发商品实际可购买起批单价、最低起批总额、更低阶梯及混批豁免元数据。
 * @param {any} x
 */
function resolveWholesalePricing(x) {
  const tiers = Array.isArray(x && x.tiers) ? x.tiers : [];
  const minQty = Math.max(1, Number(x && x.minOrderQty) || 1);
  const mixedMoqWaivable =
    typeof (x && x.mixedMoqWaivable) === "boolean"
      ? x.mixedMoqWaivable
      : isWholesalePolicyWaived(x);
  const moqTier = tiers.length > 0 ? matchedTier(tiers, minQty) : null;
  const explicitMoqUnit = Number(x && x.moqUnitPriceCents);
  const moqUnitPriceCents =
    Number.isFinite(explicitMoqUnit) && explicitMoqUnit > 0
      ? explicitMoqUnit
      : moqTier
        ? Number(moqTier.unitPriceCents)
        : Number((x && x.priceCents) || 0);
  const explicitMinTotal = Number(x && x.minPurchaseTotalCents);
  const minPurchaseTotalCents =
    Number.isFinite(explicitMinTotal) && explicitMinTotal > 0
      ? explicitMinTotal
      : moqUnitPriceCents * minQty;
  const lowestTier = tiers.length > 0 ? tiers[tiers.length - 1] : null;
  const explicitLowest = Number(x && x.lowestUnitPriceCents);
  const lowestUnitPriceCents =
    Number.isFinite(explicitLowest) && explicitLowest > 0
      ? explicitLowest
      : lowestTier
        ? Number(lowestTier.unitPriceCents)
        : moqUnitPriceCents;
  const lowerTier =
    lowestTier &&
    Number(lowestTier.threshold) > minQty &&
    Number(lowestTier.unitPriceCents) < moqUnitPriceCents
      ? lowestTier
      : null;
  return {
    minQty,
    mixedMoqWaivable,
    moqUnitPriceCents,
    minPurchaseTotalCents,
    lowestUnitPriceCents,
    lowerTier,
  };
}
/**
 * @param {CatalogListing} x Catalog listing returned by the API.
 * @param {Object<string, string>} [categoryMap] Category names indexed by code.
 */
function decorateListing(x, categoryMap) {
  const isWholesale = x.scene === "WHOLESALE";
  const imgs = images(x);
  const meta = computeAvailabilityMeta(x);
  const unitText = resolveListingUnit(x);
  const wsPricing = isWholesale ? resolveWholesalePricing(x) : null;
  const displayPriceCents = isWholesale
    ? wsPricing.moqUnitPriceCents
    : Number(x.priceCents || 0);
  const minPurchaseTotalCents = isWholesale
    ? wsPricing.minPurchaseTotalCents
    : Number(x.minPurchaseTotalCents || displayPriceCents);
  const parts = priceParts(displayPriceCents);
  const hasMixedSupport =
    typeof x.supportsMixedBatch === "boolean"
      ? x.supportsMixedBatch
      : Boolean(
          isWholesale &&
            ((x.mixedPolicy && x.mixedPolicy.enabled) ||
              wsPricing.mixedMoqWaivable),
        );
  const supportsSingleUnit =
    typeof x.supportsSingleUnit === "boolean"
      ? x.supportsSingleUnit
      : x.scene === "CLEARANCE"
        ? x.saleMode === "PIECE"
        : wsPricing.minQty === 1;
  const supportsSampleBuy =
    typeof x.supportsSampleBuy === "boolean"
      ? x.supportsSampleBuy
      : Boolean(
          isWholesale &&
            Number(x.sampleUnitPriceCents || 0) > 0 &&
            Number(x.maxSampleQty || 0) > 0,
        );
  const supportsInspection =
    typeof x.supportsInspection === "boolean"
      ? x.supportsInspection
      : x.scene === "CLEARANCE";
  const hasMultiUnitPackaging =
    Number(x.unitsPerPackage || 1) > 1 &&
    Boolean(x.packagingSpecText || x.referenceBaseUnitPriceText);
  const packagingBadge = hasMultiUnitPackaging
    ? [x.packagingSpecText, x.referenceBaseUnitPriceText]
        .filter(Boolean)
        .join(" · ")
    : "";
  const sampleBadge =
    supportsSampleBuy && Number(x.sampleUnitPriceCents || 0) > 0
      ? "支持拿样 ¥" + money(x.sampleUnitPriceCents)
      : "";
  const sampleDetailText =
    supportsSampleBuy && Number(x.sampleUnitPriceCents || 0) > 0
      ? "支持拿样 ¥" +
        money(x.sampleUnitPriceCents) +
        "/" +
        unitText +
        (Number(x.maxSampleQty || 0) > 0
          ? " · 限购 " + x.maxSampleQty + unitText
          : "")
      : "";
  const minPurchaseText =
    isWholesale && wsPricing.minQty > 1 && !wsPricing.mixedMoqWaivable
      ? "最低 ¥" + money(wsPricing.minPurchaseTotalCents)
      : "";
  const moqBadge =
    x.scene === "CLEARANCE"
      ? x.saleMode === "TAKE_ALL"
        ? ""
        : "1" + unitText + "起购"
      : isWholesale
        ? wsPricing.minQty <= 1
          ? "1" + unitText + "起购"
          : wsPricing.minQty +
            unitText +
            "起批" +
            (minPurchaseText ? " · " + minPurchaseText : "")
        : x.minOrderQty
          ? x.minOrderQty + unitText + "起批"
          : "";
  const mixedBadge = hasMixedSupport ? "支持混批" : "";
  const specValues = Object.keys(x.specs || {}).map((k) => x.specs[k]);
  return Object.assign({}, x, {
    priceCents: displayPriceCents,
    moqUnitPriceCents: isWholesale ? wsPricing.moqUnitPriceCents : null,
    minPurchaseTotalCents,
    lowestUnitPriceCents: isWholesale ? wsPricing.lowestUnitPriceCents : null,
    mixedMoqWaivable: isWholesale ? wsPricing.mixedMoqWaivable : false,
    supportsSingleUnit,
    supportsSampleBuy,
    supportsMixedBatch: hasMixedSupport,
    supportsInspection,
    packagingBadge,
    sampleBadge,
    sampleDetailText,
    priceText: parts.text,
    priceInt: parts.int,
    priceDec: parts.dec,
    moqBadge,
    mixedBadge,
    minPurchaseText,
    specBadge: specValues.join(" / "),
    thumb: imgs[0] || "",
    sceneText: label("sceneShort", x.scene),
    availabilityText: meta.availabilityText,
    stockText: stockText(x),
    insufficientForMoq: meta.insufficientForMoq,
    soldOut: meta.soldOut,
    categoryText: resolveCategoryText(x.category, categoryMap),
    saleModeText: x.saleMode ? label("saleMode", x.saleMode) : "",
    conditionText:
      x.disclosure && x.disclosure.condition
        ? label("condition", x.disclosure.condition)
        : "",
    location: (x.disclosure && x.disclosure.publicLocation) || "",
    unitText,
    moqText: isWholesale
      ? wsPricing.minQty <= 1
        ? "1" + unitText + "起购"
        : wsPricing.minQty +
          unitText +
          "起批" +
          (minPurchaseText ? " · " + minPurchaseText : "") +
          (x.purchaseStep > 1 ? " · +" + x.purchaseStep + unitText : "")
      : x.minOrderQty
        ? x.minOrderQty +
          unitText +
          "起批" +
          (x.purchaseStep > 1 ? " · +" + x.purchaseStep + unitText : "")
        : "",
    tierHint:
      isWholesale && wsPricing.lowerTier
        ? "满" +
          wsPricing.lowerTier.threshold +
          unitText +
          " ¥" +
          money(wsPricing.lowerTier.unitPriceCents)
        : "",
    deliveryText: (x.deliveryMethods || [])
      .map((m) => label("delivery", m))
      .join(" / "),
  });
}
/**
 * @template {Pick<ReturnType<typeof decorateListing>, "soldOut" | "priceCents" | "supportsSingleUnit" | "supportsSampleBuy" | "supportsMixedBatch" | "supportsInspection">} T
 * @param {T[]} rawItems Decorated rows in server order.
 * @param {{onlyInStock?: boolean, singleUnitOnly?: boolean, sampleOnly?: boolean, mixedBatchOnly?: boolean, inspectionOnly?: boolean, sortBy?: string}} [opts] Local view settings.
 * @returns {T[]} Visible rows in display order.
 */
function filterAndSortListings(rawItems, opts) {
  const list = Array.isArray(rawItems) ? rawItems.slice() : [];
  const onlyInStock = Boolean(opts && opts.onlyInStock);
  const singleUnitOnly = Boolean(opts && opts.singleUnitOnly);
  const sampleOnly = Boolean(opts && opts.sampleOnly);
  const mixedBatchOnly = Boolean(opts && opts.mixedBatchOnly);
  const inspectionOnly = Boolean(opts && opts.inspectionOnly);
  const sortBy = (opts && opts.sortBy) || "DEFAULT";
  const filtered = list.filter((x) => {
    if (onlyInStock && x.soldOut) return false;
    if (singleUnitOnly && !x.supportsSingleUnit) return false;
    if (sampleOnly && !x.supportsSampleBuy) return false;
    if (mixedBatchOnly && !x.supportsMixedBatch) return false;
    if (inspectionOnly && !x.supportsInspection) return false;
    return true;
  });
  if (sortBy === "PRICE_ASC") {
    filtered.sort((a, b) => Number(a.priceCents || 0) - Number(b.priceCents || 0));
  } else if (sortBy === "PRICE_DESC") {
    filtered.sort((a, b) => Number(b.priceCents || 0) - Number(a.priceCents || 0));
  }
  return filtered;
}
const TECHNICAL_CATEGORY_CODE_RE = /^[A-Za-z0-9_-]+$/;

/**
 * @param {string | null | undefined} value
 * @returns {boolean}
 */
function isTechnicalCategoryCode(value) {
  const text = String(value || "").trim();
  return Boolean(text) && TECHNICAL_CATEGORY_CODE_RE.test(text);
}

/**
 * Resolve a category code to its localized buyer-facing name.
 * Returns `""` when the dictionary misses a technical ASCII code (e.g. `HARDWARE`, `DISABLED_CAT`).
 * @param {string | null | undefined} code
 * @param {Record<string, string> | null | undefined} categoryMap
 * @returns {string}
 */
function resolveCategoryText(code, categoryMap) {
  const raw = String(code || "").trim();
  if (!raw) return "";
  if (
    categoryMap &&
    Object.prototype.hasOwnProperty.call(categoryMap, raw) &&
    categoryMap[raw]
  ) {
    return String(categoryMap[raw]).trim();
  }
  return isTechnicalCategoryCode(raw) ? "" : raw;
}

/**
 * Filter and map shop category codes against the live enabled category dictionary.
 * Never exposes disabled codes or raw technical ASCII codes even when the dictionary is empty.
 * @param {ReadonlyArray<string> | null | undefined} categoryCodes
 * @param {Record<string, string> | null | undefined} categoryMap
 * @returns {string[]}
 */
function resolveShopCategories(categoryCodes, categoryMap) {
  const list = Array.isArray(categoryCodes) ? categoryCodes : [];
  const dict = categoryMap && typeof categoryMap === "object" ? categoryMap : null;
  const hasDictEntries = Boolean(dict && Object.keys(dict).length > 0);
  const seen = new Set();
  /** @type {string[]} */
  const out = [];
  for (const rawCode of list) {
    const code = String(rawCode || "").trim();
    if (!code) continue;
    let text = "";
    if (dict && Object.prototype.hasOwnProperty.call(dict, code) && dict[code]) {
      text = String(dict[code]).trim();
    } else if (!hasDictEntries && !isTechnicalCategoryCode(code)) {
      text = code;
    }
    if (text && !seen.has(text)) {
      seen.add(text);
      out.push(text);
    }
  }
  return out;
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

/**
 * 校验数量是否满足起批量与步长规则；免单款起批时遵循单调规则：
 * 既允许 step 的整数倍，也保留原起批量 + step 整数倍。
 * @param {number} qty
 * @param {number} minOrderQty
 * @param {number} purchaseStep
 * @param {boolean} [waived]
 * @returns {boolean}
 */
function isValidPurchaseQuantity(qty, minOrderQty, purchaseStep, waived) {
  const q = Number(qty);
  const min = Math.max(1, Number(minOrderQty) || 1);
  const step = Math.max(1, Number(purchaseStep) || 1);
  if (!Number.isInteger(q) || q <= 0) return false;
  if (q >= min && (q - min) % step === 0) return true;
  if (waived && q >= step && q % step === 0) return true;
  return false;
}

/**
 * 在不超过 max 的前提下，返回满足起批量/步长规则的最大合法数量；无合法解时返回 0。
 * @param {number | null | undefined} max
 * @param {number} minOrderQty
 * @param {number} purchaseStep
 * @param {boolean} [waived]
 * @returns {number}
 */
function maxValidPurchaseQuantity(max, minOrderQty, purchaseStep, waived) {
  if (max === undefined || max === null) return 0;
  const hi = Math.floor(Number(max));
  const min = Math.max(1, Number(minOrderQty) || 1);
  const step = Math.max(1, Number(purchaseStep) || 1);
  if (!Number.isFinite(hi) || hi <= 0) return 0;
  let best = 0;
  if (hi >= min) {
    best = Math.max(best, min + Math.floor((hi - min) / step) * step);
  }
  if (waived && hi >= step) {
    best = Math.max(best, Math.floor(hi / step) * step);
  }
  return best;
}

/**
 * 向上对齐至最近的合法采购数量；若超过库存上限则向下截断至最大合法库存，若当前已合法返回原值。
 * @param {number} qty
 * @param {number} minOrderQty
 * @param {number} purchaseStep
 * @param {number | null | undefined} [max]
 * @param {boolean} [waived]
 * @returns {number}
 */
function alignPurchaseQuantity(qty, minOrderQty, purchaseStep, max, waived) {
  const q = Math.floor(Number(qty) || 0);
  const min = Math.max(1, Number(minOrderQty) || 1);
  const step = Math.max(1, Number(purchaseStep) || 1);
  const hasMax =
    max !== undefined && max !== null && Number.isFinite(Number(max));
  const hi = hasMax ? Math.floor(Number(max)) : Infinity;
  if (isValidPurchaseQuantity(q, min, step, waived) && q <= hi) {
    return q;
  }
  const candidates = [];
  const reg = q <= min ? min : min + Math.ceil((q - min) / step) * step;
  candidates.push(reg);
  if (waived) {
    const wv = q <= step ? step : Math.ceil(q / step) * step;
    candidates.push(wv);
  }
  candidates.sort((a, b) => a - b);
  const fitting = candidates.find((c) => c <= hi);
  if (fitting !== undefined) return fitting;
  return hasMax
    ? maxValidPurchaseQuantity(hi, min, step, waived)
    : candidates[0];
}

/**
 * 判断批发商品是否适用店铺混批免单款起批策略（含按件数混批时的单位一致性校验）。
 * @param {any} item
 * @returns {boolean}
 */
function isWholesalePolicyWaived(item) {
  if (!item || item.scene !== "WHOLESALE") return false;
  const policy = item.mixedPolicy;
  if (!policy || !policy.enabled || !policy.waiveSkuMinimum) return false;
  if (
    policy.thresholdType === "QUANTITY" &&
    policy.quantityUnit &&
    item.unit &&
    String(policy.quantityUnit).trim() !== String(item.unit).trim()
  ) {
    return false;
  }
  return true;
}

/**
 * 详情页重复加购增量计算：若进货车已有该商品，将合并后的目标数量向上对齐至最近合法步长，
 * 并受限于可售库存上限，避免奇步长批发品累加后触发 422 INVALID_PURCHASE_STEP。
 * @param {any} item
 * @param {number} requestedQty
 * @param {number} existingQty
 * @returns {{ status: "ADD" | "MAX_STOCK", delta: number, targetQty: number, adjusted: boolean }}
 */
function resolveCartAddDelta(item, requestedQty, existingQty) {
  const addQty = Math.max(1, Math.floor(Number(requestedQty) || 1));
  const curQty = Math.max(0, Math.floor(Number(existingQty) || 0));
  if (curQty <= 0) {
    return { status: "ADD", delta: addQty, targetQty: addQty, adjusted: false };
  }
  const min = Math.max(1, Number(item && item.minOrderQty) || 1);
  const step = Math.max(1, Number(item && item.purchaseStep) || 1);
  const waived = isWholesalePolicyWaived(item);
  const avail =
    item && item.available !== undefined && item.available !== null
      ? Number(item.available)
      : null;
  const desired = curQty + addQty;
  const target = alignPurchaseQuantity(desired, min, step, avail, waived);
  if (target <= curQty) {
    return { status: "MAX_STOCK", delta: 0, targetQty: curQty, adjusted: false };
  }
  return {
    status: "ADD",
    delta: target - curQty,
    targetQty: target,
    adjusted: target !== desired,
  };
}

module.exports = {
  specText,
  matchedTier,
  stockText,
  decorateListing,
  filterAndSortListings,
  isTechnicalCategoryCode,
  resolveCategoryText,
  resolveShopCategories,
  categoryNames,
  specModel,
  stepQuantity,
  quantityHint,
  isValidPurchaseQuantity,
  maxValidPurchaseQuantity,
  alignPurchaseQuantity,
  isWholesalePolicyWaived,
  resolveCartAddDelta,
  resolveClearancePieceUnit,
  resolveListingUnit,
  resolveWholesalePricing,
};
