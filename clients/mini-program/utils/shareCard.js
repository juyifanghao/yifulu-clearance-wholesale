/**
 * 微信小程序商品卡片与源头店铺名片分享纯函数模块。
 * 零外部副作用，不依赖全局 wx 对象，支持小程序运行时与 Vitest 单元测试直接复用。
 */

const brand = require("../generated/brand");

const CONDITION_LABELS = {
  NEW_OVERSTOCK: "全新尾货",
  DISPLAY_SAMPLE: "展示样品",
  USED_EQUIPMENT: "库存整备设备",
  MIXED_ASSETS: "组合尾货",
  OTHER: "其他成色",
};

function formatYuan(cents) {
  const num = Number(cents);
  if (!Number.isFinite(num) || num <= 0) {
    return "0.00";
  }
  const formatted = (num / 100).toFixed(2);
  return formatted === "-0.00" ? "0.00" : formatted;
}

function isHttpUrl(raw) {
  return typeof raw === "string" && /^https?:\/\//i.test(raw.trim());
}

function resolveMediaRef(listingId, rawRef, apiBase) {
  const ref = String(rawRef || "").trim();
  if (!ref) return "";
  if (isHttpUrl(ref) || ref.startsWith("/api/")) {
    return apiBase && ref.startsWith("/") ? apiBase.replace(/\/$/, "") + ref : ref;
  }
  if (!listingId) return "";
  const path =
    "/api/media/" +
    encodeURIComponent(String(listingId)) +
    "/" +
    encodeURIComponent(ref);
  return apiBase ? apiBase.replace(/\/$/, "") + path : path;
}

function pickFirstImageUrl(detail, apiBase) {
  if (!detail || typeof detail !== "object") return "";
  const listingId = String(detail.id || detail.listingId || "").trim();
  if (typeof detail.imageUrl === "string" && detail.imageUrl.trim()) {
    return resolveMediaRef(listingId, detail.imageUrl, apiBase);
  }
  const candidates = [];
  if (detail.disclosure && Array.isArray(detail.disclosure.imageUrls)) {
    candidates.push(...detail.disclosure.imageUrls);
  }
  if (Array.isArray(detail.imageUrls)) {
    candidates.push(...detail.imageUrls);
  }
  if (detail.disclosure && Array.isArray(detail.disclosure.images)) {
    candidates.push(...detail.disclosure.images);
  }
  if (Array.isArray(detail.images)) {
    candidates.push(...detail.images);
  }
  for (const entry of candidates) {
    if (typeof entry === "string" && entry.trim()) {
      const resolved = resolveMediaRef(listingId, entry, apiBase);
      if (resolved) return resolved;
    } else if (entry && typeof entry === "object") {
      const ref = entry.publicUrl || entry.url || entry.id || "";
      const resolved = resolveMediaRef(listingId, ref, apiBase);
      if (resolved) return resolved;
    }
  }
  return "";
}

function resolveConditionLabel(detail) {
  if (!detail || typeof detail !== "object") return "精选资产";
  if (typeof detail.conditionText === "string" && detail.conditionText.trim()) {
    return detail.conditionText.trim();
  }
  const raw =
    (detail.disclosure && detail.disclosure.condition) || detail.condition || "";
  const key = String(raw).trim().toUpperCase();
  if (!key) return "精选资产";
  if (Object.prototype.hasOwnProperty.call(CONDITION_LABELS, key)) {
    return CONDITION_LABELS[key];
  }
  return /^[A-Z0-9_-]+$/.test(key) ? "其他成色" : String(raw).trim();
}

function resolveWholesaleMoqPriceCents(detail, minOrderQty) {
  if (!detail || typeof detail !== "object") return 0;
  const direct = [
    detail.moqUnitPriceCents,
    detail.displayPriceCents,
    detail.currentPriceCents,
    detail.priceCents,
  ].find((v) => Number.isFinite(Number(v)) && Number(v) > 0);
  if (direct !== undefined) {
    return Number(direct);
  }
  const tiers = Array.isArray(detail.tiers) ? detail.tiers : [];
  if (tiers.length === 0) return 0;
  let matched = tiers[0];
  for (const tier of tiers) {
    if (tier && Number(tier.threshold) <= minOrderQty) {
      matched = tier;
    }
  }
  return Number((matched && matched.unitPriceCents) || 0);
}

/**
 * 构建商品详情微信小程序分享卡片载荷（支持清仓与源头批发双场景）。
 *
 * @param {Record<string, any>} detail 商品详情对象
 * @param {{ apiBase?: string }} [options]
 * @returns {{ title: string, path: string, imageUrl: string }}
 */
function buildProductSharePayload(detail, options) {
  const safe = detail && typeof detail === "object" ? detail : {};
  const apiBase = (options && options.apiBase) || "";
  const id = String(safe.id || safe.listingId || "").trim();
  const title = String(safe.title || `${brand.brandName}精选好货`).trim();
  const scene = String(safe.scene || "WHOLESALE").trim().toUpperCase();
  const path = id
    ? "/subpackages/catalog/pages/detail/index?id=" + encodeURIComponent(id)
    : "/pages/home/index";
  const imageUrl = pickFirstImageUrl(safe, apiBase);

  if (scene === "CLEARANCE") {
    const conditionLabel = resolveConditionLabel(safe);
    const unit = String(
      safe.unitText ||
        safe.unit ||
        (safe.saleMode === "TAKE_ALL" ? "整批" : "件"),
    ).trim();
    const priceCents = Number(
      safe.priceCents || safe.unitOrLotPriceCents || safe.displayPriceCents || 0,
    );
    const price = formatYuan(priceCents);
    return {
      title: `【企业清仓·${conditionLabel}】${title} ¥${price}/${unit}`,
      path,
      imageUrl,
    };
  }

  const minOrderQty = Math.max(1, Math.floor(Number(safe.minOrderQty || 1)));
  const unit = String(safe.unitText || safe.unit || "件").trim();
  const moqPrice = formatYuan(resolveWholesaleMoqPriceCents(safe, minOrderQty));
  return {
    title: `【${minOrderQty}${unit}起批 ¥${moqPrice}/${unit}】${title}`,
    path,
    imageUrl,
  };
}

/**
 * 构建源头店铺名片微信小程序分享载荷。
 *
 * @param {Record<string, any>} shop 店铺详情对象
 * @param {{ apiBase?: string }} [options]
 * @returns {{ title: string, path: string, imageUrl: string }}
 */
function buildShopSharePayload(shop, options) {
  const safe = shop && typeof shop === "object" ? shop : {};
  const apiBase = (options && options.apiBase) || "";
  const merchantId = String(safe.merchantId || safe.id || "").trim();
  const shopName = String(safe.shopName || safe.merchantName || "源头好店").trim();
  const path = merchantId
    ? "/subpackages/catalog/pages/shop/index?merchantId=" +
      encodeURIComponent(merchantId)
    : "/pages/home/index";

  let imageUrl = "";
  if (typeof safe.shopLogoSrc === "string" && safe.shopLogoSrc.trim()) {
    imageUrl = safe.shopLogoSrc.trim();
  } else if (typeof safe.imageUrl === "string" && safe.imageUrl.trim()) {
    imageUrl = safe.imageUrl.trim();
  } else if (
    typeof safe.logoRef === "string" &&
    safe.logoRef.trim() &&
    merchantId
  ) {
    const logoPath = "/api/shops/" + encodeURIComponent(merchantId) + "/logo";
    imageUrl = apiBase ? apiBase.replace(/\/$/, "") + logoPath : logoPath;
  }

  return {
    title: `【${brand.brandName}源头店铺】${shopName} · 在售好货直供`,
    path,
    imageUrl,
  };
}

/**
 * 构建进货车采购清单微信分享载荷（仅包含汇总摘要与安全公开落地页，不含隐私信息）。
 *
 * @param {any[]} groups 进货车店铺分组数组
 * @returns {{ title: string, path: string, imageUrl: string }}
 */
function buildCartSharePayload(groups) {
  const safeGroups = Array.isArray(groups) ? groups : [];
  const selectedLines = [];
  const openableLines = [];
  let selectedTotalCents = 0;
  let hasSelectedGoods = false;
  for (const g of safeGroups) {
    if (!g || !Array.isArray(g.lines)) continue;
    let groupSelectedFound = false;
    for (const line of g.lines) {
      if (!line || line.openable === false) continue;
      openableLines.push(line);
      if (line.selected) {
        selectedLines.push(line);
        groupSelectedFound = true;
      }
    }
    if (groupSelectedFound && Number.isFinite(Number(g.selectedGoodsCents))) {
      selectedTotalCents += Number(g.selectedGoodsCents);
      hasSelectedGoods = true;
    } else if (groupSelectedFound && g.selectedGoodsText) {
      const parsed = Math.round(Number(g.selectedGoodsText) * 100);
      if (Number.isFinite(parsed) && parsed > 0) {
        selectedTotalCents += parsed;
        hasSelectedGoods = true;
      }
    }
  }
  const sourceLines = selectedLines.length > 0 ? selectedLines : openableLines;
  if (sourceLines.length === 0) {
    return {
      title: `${brand.brandName}自营批采 · 邀请一起采购选品`,
      path: "/pages/home/index",
      imageUrl: "",
    };
  }
  const previewNames = sourceLines
    .slice(0, 2)
    .map((l) => {
      const name = String(l.title || "采购商品").trim();
      const qty = Number(l.quantity || 0);
      const unit = String(l.unit || "件").trim();
      return qty > 0 ? `${name}×${qty}${unit}` : name;
    })
    .join("、");
  const suffix = sourceLines.length > 2 ? `等${sourceLines.length}款` : "";
  const totalPart =
    selectedLines.length > 0 && hasSelectedGoods && selectedTotalCents > 0
      ? `（合计 ¥${formatYuan(selectedTotalCents)}）`
      : `（共${sourceLines.length}款）`;
  const firstImage = String(
    (sourceLines[0] && (sourceLines[0].thumb || sourceLines[0].imageUrl)) || "",
  ).trim();
  const singleId =
    sourceLines.length === 1
      ? String(sourceLines[0].listingId || sourceLines[0].id || "").trim()
      : "";
  return {
    title: `【采购清单】${previewNames}${suffix}${totalPart}`,
    path: singleId
      ? "/subpackages/catalog/pages/detail/index?id=" +
        encodeURIComponent(singleId)
      : "/pages/home/index",
    imageUrl: firstImage,
  };
}

module.exports = {
  CONDITION_LABELS,
  resolveConditionLabel,
  buildProductSharePayload,
  buildShopSharePayload,
  buildCartSharePayload,
};
