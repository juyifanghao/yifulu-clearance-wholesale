const {
  isListingUnavailableError,
  isListingStatusUnavailable,
  resolveListingUnavailableMessage,
} = require("./listingAvailability");

function createInitialCheckoutData(canChooseAddress) {
  return {
    selections: [],
    fromCart: false,
    previewItems: [],
    estGoodsText: "",
    hasNegotiated: false,
    negotiatedQuoteFailed: false,
    canChooseAddress: Boolean(canChooseAddress),
    shopName: "",
    shopLegalName: "",
    sellerType: "",
    fulfillmentModes: [],
    disclosureView: null,
    listingUnavailable: false,
    blockedReason: "",
    contextLoading: false,
    contextLoadFailed: false,
    detailLoadError: "",
    shopMeta: null,
    shopPickupAddress: "",
    shopPhone: "",
    pickupPoints: [],
    pickupPointId: "",
    selectedPickupPoint: null,
    deliveryMethods: ["SHIP", "PICKUP"],
    deliveryConflict: false,
    allowShip: true,
    allowPickup: true,
    method: "SHIP",
    receiver: "",
    phone: "",
    address: "",
    quote: null,
    lastShownQuote: null,
    quoteDirty: false,
    priceDiffNotice: null,
    cartChangeNotice: null,
    busy: false,
    verifyingPending: false,
    pendingTx: null,
    canReplayPending: false,
    error: "",
    errorRef: "",
    authState: "",
  };
}

function normalizePickupPoints(rawList, activeId) {
  const clean = (Array.isArray(rawList) ? rawList : []).filter(
    (p) => p && p.id && p.enabled !== false,
  );
  const chosenId = clean.some((p) => p.id === activeId)
    ? activeId
    : clean.length
      ? clean[0].id
      : "";
  const list = clean.map((p) =>
    Object.assign({}, p, {
      selected: p.id === chosenId,
    }),
  );
  const selected = list.find((p) => p.id === chosenId) || null;
  return { list, chosenId, selected };
}

function contactStorageKey(apiClient) {
  const s =
    apiClient && typeof apiClient.session === "function"
      ? apiClient.session()
      : null;
  return s && s.userId ? "market.checkout.contact." + s.userId : "";
}

function readContactDraft(apiClient) {
  const key = contactStorageKey(apiClient);
  if (!key) return null;
  const saved = wx.getStorageSync(key);
  if (!saved || typeof saved !== "object") return null;
  const patch = {};
  if (saved.receiver) patch.receiver = saved.receiver;
  if (saved.phone) patch.phone = saved.phone;
  if (saved.address) patch.address = saved.address;
  return Object.keys(patch).length > 0 ? patch : null;
}

function persistContactDraft(apiClient, receiver, phone, address) {
  if (!receiver && !phone && !address) return;
  const key = contactStorageKey(apiClient);
  if (!key) return;
  try {
    wx.setStorageSync(key, {
      receiver: receiver || "",
      phone: phone || "",
      address: address || "",
    });
  } catch (ignored) {}
}

function buildQuoteInvalidationPatch(extra) {
  return Object.assign(
    {
      quote: null,
      lastShownQuote: null,
      quoteDirty: false,
      priceDiffNotice: null,
      cartChangeNotice: null,
    },
    extra || {},
  );
}

function buildUnavailableStatePatch(cause) {
  return {
    listingUnavailable: true,
    deliveryConflict: false,
    blockedReason: resolveListingUnavailableMessage(cause),
    contextLoading: false,
    contextLoadFailed: false,
    detailLoadError: "",
    previewItems: [],
    estGoodsText: "",
    shopName: "",
    shopLegalName: "",
    sellerType: "",
    fulfillmentModes: [],
    disclosureView: null,
    shopMeta: null,
    pickupPoints: [],
    pickupPointId: "",
    selectedPickupPoint: null,
    quote: null,
    lastShownQuote: null,
    quoteDirty: false,
    priceDiffNotice: null,
    cartChangeNotice: null,
    negotiatedQuoteFailed: false,
    error: "",
    errorRef: "",
  };
}

function canAutoPreviewCheckout(data) {
  if (
    data.listingUnavailable ||
    data.deliveryConflict ||
    data.contextLoading ||
    data.contextLoadFailed ||
    data.detailLoadError
  ) {
    return false;
  }
  const hasSelections =
    Array.isArray(data.selections) && data.selections.length > 0;
  const hasReceiver = Boolean(String(data.receiver || "").trim());
  const hasPhone = String(data.phone || "").trim().length >= 7;
  if (!hasSelections || !hasReceiver || !hasPhone) return false;
  if (data.method === "PICKUP") {
    return (data.pickupPoints || []).length > 0
      ? Boolean(data.pickupPointId)
      : true;
  }
  return Boolean(String(data.address || "").trim());
}

function buildWechatAddressDraft(res, currentData) {
  const receiver = (res && res.userName) || currentData.receiver || "";
  const phone = (res && res.telNumber) || currentData.phone || "";
  const fullAddr = [
    res && res.provinceName,
    res && res.cityName,
    res && res.countyName,
    res && res.detailInfo,
  ]
    .filter(Boolean)
    .join("");
  const address = fullAddr || currentData.address || "";
  return { receiver, phone, address };
}

function buildFallbackToListingPatch(data) {
  const plainSelections = (data.selections || []).map((s) =>
    Object.assign({}, s, { quotationId: "" }),
  );
  const nextPreviewItems = (data.previewItems || []).map((item) =>
    Object.assign({}, item, { negotiated: false }),
  );
  return {
    selections: plainSelections,
    previewItems: nextPreviewItems,
    hasNegotiated: false,
    negotiatedQuoteFailed: false,
    quote: null,
    lastShownQuote: null,
    priceDiffNotice: null,
    error: "",
    errorRef: "",
  };
}

function resolveCatalogSettlementContext(settled, selections, uiHelper) {
  let failedCount = 0;
  let unavailableError = null;
  const details = settled.map((entry) => {
    if (entry.status === "fulfilled" && entry.value) {
      if (isListingStatusUnavailable(entry.value)) {
        if (!unavailableError) {
          unavailableError = { code: "LISTING_NOT_PUBLISHED" };
        }
        return null;
      }
      return entry.value;
    }
    if (
      entry.status === "rejected" &&
      isListingUnavailableError(entry.reason)
    ) {
      if (!unavailableError) unavailableError = entry.reason;
      return null;
    }
    if (entry.status === "fulfilled" && !entry.value) {
      if (!unavailableError) {
        unavailableError = { code: "NOT_FOUND", status: 404 };
      }
      return null;
    }
    failedCount++;
    return null;
  });
  if (unavailableError) {
    return { unavailableError };
  }
  const valid = details.filter(Boolean);
  const contextLoadFailed = failedCount > 0 || valid.length === 0;
  const detailLoadError =
    failedCount > 0
      ? valid.length === 0
        ? "商品详情加载异常，请点击重新加载"
        : "部分商品详情加载异常，请点击重新加载"
      : "";
  let estGoodsCents = 0;
  let hasPriceEstimate = false;
  let hasNegotiated = false;
  const fulfillmentModes = [];
  const previewItems = [];
  for (let idx = 0; idx < selections.length; idx++) {
    const s = selections[idx];
    const d = details[idx];
    if (s.quotationId) {
      hasNegotiated = true;
    }
    if (!d) continue;
    if (d.fulfillmentMode && !fulfillmentModes.includes(d.fulfillmentMode)) {
      fulfillmentModes.push(d.fulfillmentMode);
    }
    const unit =
      d.scene === "CLEARANCE"
        ? d.saleMode === "TAKE_ALL"
          ? "整批"
          : "件"
        : d.unit || "件";
    const imgs = uiHelper.images(d);
    let lineEstText = "";
    if (!s.quotationId && d.priceCents !== undefined && d.priceCents !== null) {
      const hitTier =
        d.scene === "WHOLESALE"
          ? uiHelper.matchedTier(d.tiers, s.quantity)
          : null;
      const unitCents = hitTier
        ? hitTier.unitPriceCents
        : Number(d.priceCents || 0);
      const mult =
        d.scene === "CLEARANCE" && d.saleMode === "TAKE_ALL"
          ? 1
          : Number(s.quantity || 1);
      const sub = unitCents * mult;
      estGoodsCents += sub;
      hasPriceEstimate = true;
      lineEstText = uiHelper.money(sub);
    }
    previewItems.push({
      listingId: s.listingId,
      title: d.title || "",
      thumb: imgs[0] || "",
      specSummary: uiHelper.specText(d.specs),
      quantity: s.quantity,
      unit,
      lineEstText,
      negotiated: !!s.quotationId,
    });
  }
  let allowShip = true;
  let allowPickup = true;
  let hasDeliveryConstraint = false;
  if (valid.length > 0 && failedCount === 0) {
    for (const d of valid) {
      const methods = d.deliveryMethods || [];
      if (methods.length) {
        hasDeliveryConstraint = true;
        if (!methods.includes("SHIP")) allowShip = false;
        if (!methods.includes("PICKUP")) allowPickup = false;
      }
    }
  }
  const deliveryConflict = hasDeliveryConstraint && !allowShip && !allowPickup;
  const deliveryMethods = [];
  if (!deliveryConflict) {
    if (allowShip) deliveryMethods.push("SHIP");
    if (allowPickup) deliveryMethods.push("PICKUP");
    if (!deliveryMethods.length) deliveryMethods.push("SHIP", "PICKUP");
  }
  return {
    unavailableError: null,
    valid,
    failedCount,
    contextLoadFailed,
    detailLoadError,
    previewItems,
    estGoodsText: hasPriceEstimate ? uiHelper.money(estGoodsCents) : "",
    hasNegotiated,
    fulfillmentModes,
    deliveryMethods,
    deliveryConflict,
    merchantId: (valid[0] && valid[0].merchantId) || "",
    shopName: (valid[0] && valid[0].merchantName) || "",
    sellerType: (valid[0] && valid[0].sellerType) || "",
    rawPoints:
      valid[0] && Array.isArray(valid[0].pickupPoints)
        ? valid[0].pickupPoints
        : [],
  };
}

function mergeShopDetails(base, shop) {
  let shopName = base.shopName || "";
  let shopLegalName = "";
  let sellerType = base.sellerType || "";
  let shopPickupAddress = "";
  let shopPhone = "";
  let rawPoints = Array.isArray(base.rawPoints) ? base.rawPoints : [];
  if (shop) {
    shopName = shop.shopName || shopName;
    shopLegalName = shop.legalName || "";
    sellerType = shop.sellerType || sellerType;
    shopPickupAddress = shop.pickupAddress || "";
    shopPhone = shop.servicePhone || "";
    if (Array.isArray(shop.pickupPoints)) {
      rawPoints = shop.pickupPoints;
    }
  }
  return {
    shopName,
    shopLegalName,
    sellerType,
    shopPickupAddress,
    shopPhone,
    rawPoints,
  };
}

function buildCheckoutPreviewPayload(data) {
  if (data.method === "PICKUP") {
    const points = data.pickupPoints || [];
    if (points.length > 0) {
      const pointId = data.pickupPointId || points[0].id;
      return {
        selections: data.selections,
        fromCart: Boolean(data.fromCart),
        pickupPointId: pointId,
        delivery: {
          method: "PICKUP",
          receiver: data.receiver,
          phone: data.phone,
          address: "",
          pickupPointId: pointId,
        },
      };
    }
    const fallbackAddress =
      data.shopPickupAddress ||
      String(data.address || "").trim() ||
      "到店自提";
    return {
      selections: data.selections,
      fromCart: Boolean(data.fromCart),
      delivery: {
        method: "PICKUP",
        receiver: data.receiver,
        phone: data.phone,
        address: fallbackAddress,
      },
    };
  }
  return {
    selections: data.selections,
    fromCart: Boolean(data.fromCart),
    delivery: {
      method: "SHIP",
      receiver: data.receiver,
      phone: data.phone,
      address: data.address,
    },
  };
}

module.exports = {
  createInitialCheckoutData,
  normalizePickupPoints,
  contactStorageKey,
  readContactDraft,
  persistContactDraft,
  buildQuoteInvalidationPatch,
  buildUnavailableStatePatch,
  canAutoPreviewCheckout,
  buildWechatAddressDraft,
  buildFallbackToListingPatch,
  resolveCatalogSettlementContext,
  mergeShopDetails,
  buildCheckoutPreviewPayload,
};
