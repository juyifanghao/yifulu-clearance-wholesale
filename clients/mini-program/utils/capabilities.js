/** @module capabilities
 * Deployment capability parser & storage helpers for WeChat mini-program.
 */

const ENABLED_SCENES_STORAGE_KEY = "market.enabledScenes";
const ALLOWED_SELLER_TYPES_STORAGE_KEY = "market.allowedSellerTypes";

/**
 * Derive deployment capability flags and buyer-facing copy from `/api/health`.
 * @param {{enabledScenes?: string[] | null, allowedSellerTypes?: string[] | null} | null | undefined} health
 */
function resolveDeploymentCapabilities(health) {
  const h = health && typeof health === "object" ? health : null;
  const scenes = h && Array.isArray(h.enabledScenes) ? h.enabledScenes : null;
  const sellerTypes =
    h && Array.isArray(h.allowedSellerTypes) ? h.allowedSellerTypes : null;

  const wholesaleEnabled = !scenes || scenes.includes("WHOLESALE");
  const clearanceEnabled = !scenes || scenes.includes("CLEARANCE");
  const factorySellerEnabled = !sellerTypes || sellerTypes.includes("FACTORY");
  const merchantSellerEnabled = !sellerTypes || sellerTypes.includes("MERCHANT");
  const selfOperatedOnly =
    Boolean(sellerTypes && sellerTypes.length > 0) &&
    sellerTypes.every((t) => t === "SELF_OPERATED");

  const homeWholesalePill = factorySellerEnabled
    ? "工厂直供·阶梯价"
    : "自营严选·阶梯价";
  const homeBrandSub = clearanceEnabled
    ? factorySellerEnabled
      ? "源头批发 · 企业清仓"
      : "自营批发 · 企业清仓"
    : factorySellerEnabled
      ? "源头批发选品"
      : "直营批发选品";
  const accountGuestDesc = clearanceEnabled
    ? "同步常购清单、阶梯议价与电子发票"
    : "同步常购清单、快速复购与电子发票";

  return {
    wholesaleEnabled,
    clearanceEnabled,
    factorySellerEnabled,
    merchantSellerEnabled,
    selfOperatedOnly,
    homeWholesalePill,
    homeBrandSub,
    accountGuestDesc,
  };
}

function readCachedCapabilities() {
  if (typeof wx === "undefined" || typeof wx.getStorageSync !== "function") {
    return null;
  }
  try {
    const enabledScenes = wx.getStorageSync(ENABLED_SCENES_STORAGE_KEY);
    const allowedSellerTypes = wx.getStorageSync(
      ALLOWED_SELLER_TYPES_STORAGE_KEY,
    );
    const hasScenes = Array.isArray(enabledScenes);
    const hasSellers = Array.isArray(allowedSellerTypes);
    if (!hasScenes && !hasSellers) return null;
    return resolveDeploymentCapabilities({
      enabledScenes: hasScenes ? enabledScenes : null,
      allowedSellerTypes: hasSellers ? allowedSellerTypes : null,
    });
  } catch (ignored) {
    return null;
  }
}

/**
 * Persist health capability lists to wx storage when present.
 * @param {{enabledScenes?: string[] | null, allowedSellerTypes?: string[] | null} | null | undefined} health
 */
function persistHealthCapabilities(health) {
  if (
    !health ||
    typeof wx === "undefined" ||
    typeof wx.setStorageSync !== "function"
  ) {
    return;
  }
  if (Array.isArray(health.enabledScenes)) {
    try {
      wx.setStorageSync(ENABLED_SCENES_STORAGE_KEY, health.enabledScenes);
    } catch (ignored) {}
  }
  if (Array.isArray(health.allowedSellerTypes)) {
    try {
      wx.setStorageSync(
        ALLOWED_SELLER_TYPES_STORAGE_KEY,
        health.allowedSellerTypes,
      );
    } catch (ignored) {}
  }
}

module.exports = {
  ENABLED_SCENES_STORAGE_KEY,
  ALLOWED_SELLER_TYPES_STORAGE_KEY,
  resolveDeploymentCapabilities,
  readCachedCapabilities,
  persistHealthCapabilities,
};
