const {
  isListingUnavailableError,
  isListingStatusUnavailable,
  resolveListingUnavailableMessage,
} = require("./listingAvailability");
const { resolveListingUnit } = require("./catalog");
const { sortPickupPoints } = require("./format");

const CHECKOUT_SELECTIONS_KEY = "market.checkout.selections";
const CHECKOUT_FROM_CART_KEY = "market.checkout.fromCart";
const PHONE_CHAR_PATTERN = /^[0-9+\-\s()]{7,40}$/;

function isValidContactPhone(rawPhone) {
  const cleanPhone = String(rawPhone == null ? "" : rawPhone).trim();
  if (!PHONE_CHAR_PATTERN.test(cleanPhone)) {
    return false;
  }
  const phoneDigits = cleanPhone.replace(/\D/g, "");
  return phoneDigits.length >= 7;
}

function clearCheckoutDraftStorage() {
  wx.removeStorageSync(CHECKOUT_SELECTIONS_KEY);
  wx.removeStorageSync(CHECKOUT_FROM_CART_KEY);
}

function createInitialCheckoutData(canChooseAddress) {
  return {
    selections: [],
    fromCart: false,
    previewItems: [],
    hasNegotiated: false,
    negotiatedQuoteFailed: false,
    canChooseAddress: Boolean(canChooseAddress),
    shopName: "",
    shopLegalName: "",
    sellerType: "",
    fulfillmentModes: [],
    scene: "",
    isTakeAllClearance: false,
    pickupPointsRestricted: false,
    shopHasActivePickupPoints: false,
    hasPickupWhitelist: false,
    pickupUnavailable: false,
    pickupUnavailableReason: "",
    pickupBlocked: false,
    disclosureView: null,
    clearanceDisclosures: [],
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
    savedAddresses: [],
    selectedAddressId: "",
    selectedAddress: null,
    taxPolicy: null,
    taxPolicySummary: "",
    buyerRemark: "",
    purchasePurpose: "ENTERPRISE_PROCUREMENT",
    purchasePurposeOptions: [
      { value: "ENTERPRISE_PROCUREMENT", label: "企业采购" },
      { value: "STORE_RESTOCK", label: "个体门店进货" },
      { value: "PERSONAL_USE", label: "个人自用" },
    ],
    disclosureAcknowledged: false,
    quote: null,
    lastShownQuote: null,
    quoteDirty: false,
    priceDiffNotice: null,
    cartChangeNotice: null,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  };
}

function normalizePickupPoints(rawList, activeId) {
  const clean = sortPickupPoints(
    (Array.isArray(rawList) ? rawList : []).filter(
      (p) => p && p.id && p.enabled !== false,
    ),
  );
  const chosenId = clean.some((p) => p.id === activeId)
    ? activeId
    : clean.length
      ? clean[0].id
      : "";
  const list = clean.map((p) => {
    const entry = Object.assign({}, p, {
      selected: p.id === chosenId,
    });
    if (
      Object.prototype.hasOwnProperty.call(p, "supportsHeavyClearance") &&
      p.supportsHeavyClearance !== undefined &&
      p.supportsHeavyClearance !== null
    ) {
      entry.supportsHeavyClearance = Boolean(p.supportsHeavyClearance);
    }
    return entry;
  });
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
    pickupBlocked: false,
    pickupUnavailable: false,
    pickupUnavailableReason: "",
    shopHasActivePickupPoints: false,
    hasPickupWhitelist: false,
    blockedReason: resolveListingUnavailableMessage(cause),
    contextLoading: false,
    contextLoadFailed: false,
    detailLoadError: "",
    previewItems: [],
    shopName: "",
    shopLegalName: "",
    sellerType: "",
    fulfillmentModes: [],
    scene: "",
    isTakeAllClearance: false,
    pickupPointsRestricted: false,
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

function hasEnabledPickupPoint(list) {
  return (
    Array.isArray(list) &&
    list.some((p) => Boolean(p && p.id && p.enabled !== false))
  );
}

function isPickupSelectionBlocked(data) {
  if (!data) return false;
  if (data.pickupBlocked || data.deliveryConflict) return true;
  if (data.method !== "PICKUP") return false;
  if (data.pickupUnavailable || data.allowPickup === false) {
    return true;
  }
  const points = Array.isArray(data.pickupPoints) ? data.pickupPoints : [];
  if (points.length > 0) {
    if (!data.pickupPointId) return true;
    return !points.some((p) => p && p.id === data.pickupPointId);
  }
  return Boolean(
    data.shopHasActivePickupPoints ||
      data.hasPickupWhitelist ||
      data.isTakeAllClearance ||
      data.pickupPointsRestricted,
  );
}

function resolvePickupBlockedMessage(data) {
  if (data) {
    if (data.pickupUnavailableReason) return data.pickupUnavailableReason;
    if (data.blockedReason) return data.blockedReason;
    const points = Array.isArray(data.pickupPoints) ? data.pickupPoints : [];
    if (data.method === "PICKUP" && points.length > 0 && !data.pickupPointId) {
      return "请先选择自提门店后再试算或提交订单";
    }
    if (data.isTakeAllClearance) {
      return "当前整批清仓暂无符合重货大件要求的自提仓库，暂无法使用门店自提";
    }
    if (data.hasPickupWhitelist) {
      return "当前清仓批次指定的自提网点暂不可用，暂无法使用门店自提";
    }
  }
  return "当前批次暂无可用的自提仓库，请选择快递物流或返回重选";
}

function buildPickupUnavailableReason({ hasWhitelist, isTakeAllClearance, allowShip }) {
  if (!allowShip) {
    if (isTakeAllClearance) {
      return "当前整批清仓仅支持门店自提，但商家暂无符合重货大件要求的自提仓库，暂无法下单，请联系商家确认或返回重选";
    }
    if (hasWhitelist) {
      return "当前清仓批次仅限指定网点自提，但暂无可用的指定自提仓库，暂无法下单，请联系商家确认或返回重选";
    }
    return "当前商品仅支持门店自提，但商家暂无可用的自提仓库，暂无法下单，请联系商家确认或返回重选";
  }
  if (isTakeAllClearance) {
    return "当前整批清仓暂无符合重货大件要求的自提仓库，已自动切换为快递物流";
  }
  if (hasWhitelist) {
    return "当前清仓批次指定的自提网点暂不可用，已自动切换为快递物流";
  }
  return "当前批次暂无可用的自提仓库，已自动切换为快递物流";
}

function resolveCheckoutDeliveryState(params) {
  const {
    deliveryConflict: baseConflict = false,
    deliveryMethods: baseMethods = [],
    currentMethod = "",
    pickupPoints = [],
    shopHasActivePickupPoints = false,
    hasWhitelist = false,
    isTakeAllClearance = false,
    pickupPointsRestricted = false,
  } = params || {};

  const baseAllowShip = !baseConflict && baseMethods.includes("SHIP");
  const baseAllowPickup = !baseConflict && baseMethods.includes("PICKUP");
  const list = Array.isArray(pickupPoints) ? pickupPoints : [];

  const pickupUnavailable = Boolean(
    baseAllowPickup &&
      list.length === 0 &&
      (shopHasActivePickupPoints ||
        hasWhitelist ||
        isTakeAllClearance ||
        pickupPointsRestricted),
  );

  if (pickupUnavailable) {
    const reason = buildPickupUnavailableReason({
      hasWhitelist,
      isTakeAllClearance,
      allowShip: baseAllowShip,
    });
    if (baseAllowShip) {
      return {
        allowShip: true,
        allowPickup: false,
        deliveryMethods: ["SHIP"],
        deliveryConflict: false,
        pickupBlocked: false,
        pickupUnavailable: true,
        pickupUnavailableReason: reason,
        blockedReason: "",
        method: "SHIP",
      };
    }
    return {
      allowShip: false,
      allowPickup: false,
      deliveryMethods: [],
      deliveryConflict: true,
      pickupBlocked: true,
      pickupUnavailable: true,
      pickupUnavailableReason: reason,
      blockedReason: reason,
      method: "",
    };
  }

  let method = currentMethod;
  if (baseConflict) {
    method = "";
  } else if (!baseMethods.includes(method)) {
    method = baseMethods[0] || "";
  }

  return {
    allowShip: baseAllowShip,
    allowPickup: baseAllowPickup,
    deliveryMethods: baseConflict ? [] : baseMethods.slice(),
    deliveryConflict: Boolean(baseConflict),
    pickupBlocked: false,
    pickupUnavailable: false,
    pickupUnavailableReason: "",
    blockedReason: "",
    method,
  };
}

function canAutoPreviewCheckout(data) {
  if (
    data.listingUnavailable ||
    data.deliveryConflict ||
    data.pickupBlocked ||
    data.contextLoading ||
    data.contextLoadFailed ||
    data.detailLoadError
  ) {
    return false;
  }
  const hasSelections =
    Array.isArray(data.selections) && data.selections.length > 0;
  const hasReceiver = Boolean(String(data.receiver || "").trim());
  const hasPhone = isValidContactPhone(data.phone);
  if (!hasSelections || !hasReceiver || !hasPhone) return false;
  if (data.method === "PICKUP") {
    return !isPickupSelectionBlocked(data);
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
    const unit = resolveListingUnit(d);
    const imgs = uiHelper.images(d);
    previewItems.push({
      listingId: s.listingId,
      title: d.title || "",
      thumb: imgs[0] || "",
      specSummary: uiHelper.specText(d.specs),
      quantity: s.quantity,
      unit,
      lineEstText: "",
      unitPriceText: "",
      explain: "",
      negotiated: !!s.quotationId,
      disclosure: d.disclosure || null,
    });
  }
  const clearanceDisclosures = extractClearanceDisclosures(
    previewItems,
    null,
    uiHelper,
  );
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
  const firstValid = valid[0] || null;
  const scene = (firstValid && firstValid.scene) || "";
  const saleMode = (firstValid && firstValid.saleMode) || "";
  const dealMode = (firstValid && firstValid.dealMode) || "";
  const allowedPickupPointIds =
    firstValid &&
    Array.isArray(firstValid.allowedPickupPointIds) &&
    firstValid.allowedPickupPointIds.length > 0
      ? firstValid.allowedPickupPointIds.filter(Boolean)
      : null;
  const hasExplicitPickupPoints = Boolean(
    firstValid && Array.isArray(firstValid.pickupPoints),
  );
  const pickupPointsRestricted = Boolean(
    allowedPickupPointIds || (scene === "CLEARANCE" && hasExplicitPickupPoints),
  );
  const isTakeAllClearance =
    scene === "CLEARANCE" &&
    (saleMode === "TAKE_ALL" || dealMode === "TAKE_ALL");
  return {
    unavailableError: null,
    valid,
    failedCount,
    contextLoadFailed,
    detailLoadError,
    previewItems,
    clearanceDisclosures,
    hasNegotiated,
    fulfillmentModes,
    deliveryMethods,
    deliveryConflict,
    scene,
    saleMode,
    dealMode,
    allowedPickupPointIds,
    pickupPointsRestricted,
    isTakeAllClearance,
    merchantId: (firstValid && firstValid.merchantId) || "",
    shopName: (firstValid && firstValid.merchantName) || "",
    sellerType: (firstValid && firstValid.sellerType) || "",
    rawPoints: hasExplicitPickupPoints ? firstValid.pickupPoints : [],
  };
}

function parseDisclosureObject(raw) {
  if (!raw) return null;
  if (raw.disclosure && typeof raw.disclosure === "object" && !Array.isArray(raw.disclosure)) {
    return raw.disclosure;
  }
  if (typeof raw.disclosureSnapshot === "string" && raw.disclosureSnapshot.trim()) {
    try {
      const parsed = JSON.parse(raw.disclosureSnapshot);
      if (
        parsed &&
        parsed.disclosure &&
        typeof parsed.disclosure === "object" &&
        !Array.isArray(parsed.disclosure)
      ) {
        return parsed.disclosure;
      }
    } catch (ignored) {
      return null;
    }
  }
  return null;
}

function normalizeClearanceDisclosureEntry(disc, title, uiHelper) {
  if (!disc || typeof disc !== "object" || Array.isArray(disc)) return null;
  const conditionText =
    disc.condition && uiHelper && typeof uiHelper.label === "function"
      ? uiHelper.label("condition", disc.condition)
      : "";
  const defects = String(disc.defects || "").trim();
  const handoverTerms = String(disc.handoverTerms || "").trim();
  const afterSalesTerms = String(disc.afterSalesTerms || "").trim();
  if (!conditionText && !defects && !handoverTerms && !afterSalesTerms) {
    return null;
  }
  return {
    title: String(title || "").trim(),
    conditionText,
    defects,
    handoverTerms,
    afterSalesTerms,
  };
}

function extractClearanceDisclosures(items, quote, uiHelper) {
  /** @type {Array<{title: string, conditionText: string, defects: string, handoverTerms: string, afterSalesTerms: string}>} */
  const out = [];
  const seen = new Set();
  const pushEntry = (disc, title) => {
    const entry = normalizeClearanceDisclosureEntry(disc, title, uiHelper);
    if (!entry) return;
    const key = [
      entry.title,
      entry.conditionText,
      entry.defects,
      entry.handoverTerms,
      entry.afterSalesTerms,
    ].join("|");
    if (seen.has(key)) return;
    seen.add(key);
    out.push(entry);
  };
  if (quote && Array.isArray(quote.lines)) {
    for (const line of quote.lines) {
      if (!line) continue;
      pushEntry(parseDisclosureObject(line), line.title || "");
    }
  }
  if (Array.isArray(items)) {
    for (const it of items) {
      if (!it) continue;
      pushEntry(parseDisclosureObject(it), it.title || "");
    }
  }
  if (!out.length && quote && quote.disclosure) {
    pushEntry(quote.disclosure, "");
  }
  return out;
}

function enrichPointWithDetailFallback(shopPoint, basePointById) {
  if (!shopPoint || !shopPoint.id) return shopPoint;
  const basePoint = basePointById.get(shopPoint.id);
  if (
    basePoint &&
    typeof shopPoint.supportsHeavyClearance !== "boolean" &&
    typeof basePoint.supportsHeavyClearance === "boolean"
  ) {
    return Object.assign({}, shopPoint, {
      supportsHeavyClearance: basePoint.supportsHeavyClearance,
    });
  }
  return shopPoint;
}

function mergeShopDetails(base, shop) {
  const safeBase = base || {};
  let shopName = safeBase.shopName || "";
  let shopLegalName = "";
  let sellerType = safeBase.sellerType || "";
  let shopPickupAddress = "";
  let shopPhone = "";
  const basePoints = Array.isArray(safeBase.rawPoints)
    ? safeBase.rawPoints
    : [];
  const hasWhitelist =
    Array.isArray(safeBase.allowedPickupPointIds) &&
    safeBase.allowedPickupPointIds.length > 0;
  const isClearance = safeBase.scene === "CLEARANCE";
  const isTakeAll =
    isClearance &&
    (safeBase.saleMode === "TAKE_ALL" || safeBase.dealMode === "TAKE_ALL");
  const isRestricted =
    typeof safeBase.pickupPointsRestricted === "boolean"
      ? safeBase.pickupPointsRestricted
      : isClearance && Array.isArray(safeBase.rawPoints);

  const basePointById = new Map();
  for (const p of basePoints) {
    if (p && p.id) basePointById.set(p.id, p);
  }

  let rawPoints = basePoints.slice();
  if (shop) {
    shopName = shop.shopName || shopName;
    shopLegalName = shop.legalName || "";
    sellerType = shop.sellerType || sellerType;
    shopPickupAddress = shop.pickupAddress || "";
    shopPhone = shop.servicePhone || "";
    if (Array.isArray(shop.pickupPoints)) {
      if (hasWhitelist) {
        const allowedSet = new Set(
          safeBase.allowedPickupPointIds.filter(Boolean),
        );
        rawPoints = shop.pickupPoints
          .filter((p) => p && p.id && allowedSet.has(p.id))
          .map((p) => enrichPointWithDetailFallback(p, basePointById));
      } else if (isRestricted) {
        const detailAllowedIds = new Set(basePointById.keys());
        rawPoints = shop.pickupPoints
          .filter((p) => p && p.id && detailAllowedIds.has(p.id))
          .map((p) => enrichPointWithDetailFallback(p, basePointById));
      } else {
        rawPoints = shop.pickupPoints
          .slice()
          .map((p) => enrichPointWithDetailFallback(p, basePointById));
      }
    } else if (hasWhitelist) {
      const allowedSet = new Set(
        safeBase.allowedPickupPointIds.filter(Boolean),
      );
      rawPoints = rawPoints.filter((p) => p && p.id && allowedSet.has(p.id));
    }
  } else if (hasWhitelist) {
    const allowedSet = new Set(safeBase.allowedPickupPointIds.filter(Boolean));
    rawPoints = rawPoints.filter((p) => p && p.id && allowedSet.has(p.id));
  }

  if (!hasWhitelist && isTakeAll) {
    rawPoints = rawPoints.filter(
      (p) => p && p.supportsHeavyClearance !== false,
    );
  }

  const shopHasActivePickupPoints = Boolean(
    (shop && shop.hasActivePickupPoints) ||
      hasEnabledPickupPoint(shop && shop.pickupPoints) ||
      hasEnabledPickupPoint(basePoints),
  );

  return {
    shopName,
    shopLegalName,
    sellerType,
    shopPickupAddress,
    shopPhone,
    rawPoints,
    pickupPointsRestricted: Boolean(hasWhitelist || isRestricted || isTakeAll),
    isTakeAllClearance: isTakeAll,
    shopHasActivePickupPoints,
    hasWhitelist,
  };
}

function normalizeSelectionsForCommand(selections) {
  return (Array.isArray(selections) ? selections : [])
    .filter((s) => s && s.listingId)
    .map((s) => {
      const entry = {
        listingId: s.listingId,
        quantity: Number(s.quantity),
      };
      if (s.quotationId) {
        entry.quotationId = s.quotationId;
      }
      return entry;
    });
}

function buildCheckoutPreviewPayload(data) {
  if (data && (data.deliveryConflict || data.pickupBlocked)) {
    throw new Error(resolvePickupBlockedMessage(data));
  }
  const selections = normalizeSelectionsForCommand(data.selections);
  if (data.method === "PICKUP") {
    if (data.pickupUnavailable || data.allowPickup === false) {
      throw new Error(resolvePickupBlockedMessage(data));
    }
    const points = Array.isArray(data.pickupPoints) ? data.pickupPoints : [];
    if (points.length > 0) {
      const pointId = data.pickupPointId || "";
      const matched = pointId
        ? points.find((p) => p && p.id === pointId)
        : null;
      if (!matched || !matched.id) {
        throw new Error(resolvePickupBlockedMessage(data));
      }
      return {
        selections,
        fromCart: Boolean(data.fromCart),
        pickupPointId: matched.id,
        delivery: {
          method: "PICKUP",
          receiver: data.receiver,
          phone: data.phone,
          address: "",
          pickupPointId: matched.id,
        },
      };
    }
    if (isPickupSelectionBlocked(data)) {
      throw new Error(resolvePickupBlockedMessage(data));
    }
    const fallbackAddress =
      data.shopPickupAddress ||
      String(data.address || "").trim() ||
      "到店自提";
    return {
      selections,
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
    selections,
    fromCart: Boolean(data.fromCart),
    delivery: {
      method: "SHIP",
      receiver: data.receiver,
      phone: data.phone,
      address: data.address,
    },
  };
}

/**
 * Build authoritative `order.place` request payload from server `checkout.preview` output.
 * Always submits server-computed `expectedTotalCents` for atomic price verification.
 * @param {any} activeQuote
 * @param {any[]} fallbackSelections
 * @param {boolean} fromCart
 * @param {{ purchasePurpose?: string, disclosureAcknowledged?: boolean | null }} [options]
 */
function buildPlaceOrderPayload(activeQuote, fallbackSelections, fromCart, options) {
  if (!activeQuote || typeof activeQuote !== "object") {
    throw new Error("缺少服务端试算结果，请重新刷新价格后再提交");
  }
  const expectedTotalCents = Number(activeQuote.totalCents);
  if (!Number.isInteger(expectedTotalCents) || expectedTotalCents < 0) {
    throw new Error("试算金额异常，请刷新价格后再提交");
  }
  const fallbackQuoteByListing = Object.create(null);
  for (const s of Array.isArray(fallbackSelections) ? fallbackSelections : []) {
    if (s && s.listingId && s.quotationId) {
      fallbackQuoteByListing[s.listingId] = s.quotationId;
    }
  }
  const sourceLines =
    Array.isArray(activeQuote.lines) && activeQuote.lines.length > 0
      ? activeQuote.lines
      : Array.isArray(fallbackSelections)
        ? fallbackSelections
        : [];
  const selections = sourceLines
    .filter((line) => line && line.listingId)
    .map((line) => {
      const quotationId =
        line.quotationId || fallbackQuoteByListing[line.listingId] || "";
      const entry = {
        listingId: line.listingId,
        quantity: Number(line.quantity),
      };
      if (quotationId) {
        entry.quotationId = quotationId;
      }
      return entry;
    });
  const qDelivery = (activeQuote.delivery && typeof activeQuote.delivery === "object")
    ? activeQuote.delivery
    : {};
  const deliveryMethod = qDelivery.method === "PICKUP" ? "PICKUP" : "SHIP";
  const payload = {
    selections,
    delivery: {
      method: deliveryMethod,
      receiver: qDelivery.receiver || "",
      phone: qDelivery.phone || "",
      address: qDelivery.address != null ? qDelivery.address : null,
      pickupPointId: qDelivery.pickupPointId != null ? qDelivery.pickupPointId : null,
      pickupPointName: qDelivery.pickupPointName != null ? qDelivery.pickupPointName : null,
      pickupPointPhone: qDelivery.pickupPointPhone != null ? qDelivery.pickupPointPhone : null,
      pickupPointHours: qDelivery.pickupPointHours != null ? qDelivery.pickupPointHours : null,
    },
    pickupPointId: qDelivery.pickupPointId || null,
    fromCart: Boolean(fromCart),
    expectedTotalCents,
  };
  if (options && typeof options === "object") {
    if (options.purchasePurpose) {
      payload.purchasePurpose = options.purchasePurpose;
    }
    if (options.disclosureAcknowledged !== undefined) {
      payload.disclosureAcknowledged = options.disclosureAcknowledged;
    }
  }
  return payload;
}

/**
 * Project authoritative server `checkout.preview` response into page display state.
 * Performs zero local tier/mixed price calculation.
 */
function projectServerPreviewPatch({
  q,
  payload,
  data,
  prevShown,
  preserveCartNotice,
  uiHelper,
  buildDisclosureView,
}) {
  const { money } = uiHelper;
  const pricingMap = Object.create(null);
  for (const p of q.pricingBreakdown || []) {
    if (p && p.lineId) pricingMap[p.lineId] = p;
  }
  const thumbMap = Object.create(null);
  for (const p of data.previewItems || []) {
    if (p && p.thumb) thumbMap[p.listingId] = p.thumb;
  }
  const lines = (q.lines || []).map((x) => {
    const p = pricingMap[x.lineId] || null;
    return Object.assign({}, x, {
      thumb: thumbMap[x.listingId] || thumbMap[x.lineId] || "",
      goodsText: money(x.goodsCents),
      unitPriceText: p ? money(p.unitPriceCents) : "",
      explain: p ? uiHelper.humanizeExplain(p.explanation || p.explain) : "",
    });
  });
  const qDelivery = q.delivery || payload.delivery;
  let priceDiffNotice = null;
  if (
    !preserveCartNotice &&
    prevShown &&
    (Number(q.goodsCents) !== Number(prevShown.goodsCents) ||
      Number(q.freightCents) !== Number(prevShown.freightCents) ||
      Number(q.totalCents) !== Number(prevShown.totalCents))
  ) {
    priceDiffNotice = {
      prevGoodsText: money(prevShown.goodsCents),
      prevFreightText: money(prevShown.freightCents),
      prevTotalText: money(prevShown.totalCents),
      nextGoodsText: money(q.goodsCents),
      nextFreightText: money(q.freightCents),
      nextTotalText: money(q.totalCents),
    };
  }
  const isMixedFreight =
    q.freightSettlement === "MIXED" || q.freightMode === "MIXED";
  const isFreightCollect =
    !isMixedFreight &&
    (q.freightSettlement === "COLLECT_ON_DELIVERY" ||
      q.freightMode === "FREIGHT_COLLECT");
  const isMixedFreightCollect = Boolean(
    isFreightCollect && Number(q.freightCents || 0) > 0,
  );
  const isNegotiatedFreight =
    Boolean(q.freightPendingConfirmation) ||
    q.freightMode === "NEGOTIATED_FREIGHT";
  const hasEstMin =
    typeof q.estimatedFreightMinCents === "number" &&
    Number.isFinite(q.estimatedFreightMinCents);
  const hasEstMax =
    typeof q.estimatedFreightMaxCents === "number" &&
    Number.isFinite(q.estimatedFreightMaxCents);
  const estimatedFreightRangeText =
    hasEstMin && hasEstMax
      ? "预估 ¥" +
        money(q.estimatedFreightMinCents) +
        " ~ ¥" +
        money(q.estimatedFreightMaxCents)
      : hasEstMin
        ? "预估约 ¥" + money(q.estimatedFreightMinCents) + " 起"
        : "";
  const decoratedQuote = Object.assign({}, q, {
    delivery: qDelivery,
    goodsText: money(q.goodsCents),
    freightText: money(q.freightCents),
    totalText: money(q.totalCents),
    expiresText: uiHelper.timeText(q.expiresAt),
    deliveryText:
      qDelivery.method === "PICKUP"
        ? "门店自提"
        : uiHelper.label("delivery", qDelivery.method || data.method),
    isMixedFreight,
    isFreightCollect,
    isMixedFreightCollect,
    isNegotiatedFreight,
    requiresDisclosureAck: Boolean(q.requiresDisclosureAck),
    estimatedFreightRangeText,
    lines,
  });
  const disclosureView = buildDisclosureView({
    sellerType: data.sellerType,
    shopLegalName: data.shopLegalName,
    shopName: data.shopName,
    fulfillmentModes: data.fulfillmentModes,
    method: qDelivery.method || data.method,
    quote: decoratedQuote,
    hasValidItems:
      (data.previewItems || []).length > 0 &&
      !data.listingUnavailable &&
      !data.contextLoadFailed,
  });
  const lineById = Object.create(null);
  for (const ql of lines) {
    if (ql.listingId) lineById[ql.listingId] = ql;
    if (ql.lineId) lineById[ql.lineId] = ql;
  }
  const prevItems = data.previewItems || [];
  const activeIds = new Set((data.selections || []).map((s) => s.listingId));
  const filteredPrevItems = prevItems.filter((pi) =>
    activeIds.has(pi.listingId),
  );
  const syncedPreviewItems = filteredPrevItems.length
    ? filteredPrevItems.map((pi) => {
        const ql = lineById[pi.listingId];
        if (!ql) return pi;
        return Object.assign({}, pi, {
          quantity: ql.quantity,
          lineEstText: ql.goodsText,
          unitPriceText: ql.unitPriceText || "",
          explain: ql.explain || "",
        });
      })
    : lines.map((ql) => ({
        listingId: ql.listingId || ql.lineId,
        title: ql.title,
        thumb: ql.thumb || "",
        specSummary: "",
        quantity: ql.quantity,
        unit: ql.unit || "件",
        lineEstText: ql.goodsText,
        unitPriceText: ql.unitPriceText || "",
        explain: ql.explain || "",
        negotiated: Boolean(ql.quotationId),
        disclosure: parseDisclosureObject(ql),
      }));
  const extractedDisclosures = extractClearanceDisclosures(
    syncedPreviewItems,
    q,
    uiHelper,
  );
  const clearanceDisclosures = extractedDisclosures.length
    ? extractedDisclosures
    : Array.isArray(data.clearanceDisclosures)
      ? data.clearanceDisclosures
      : [];
  decoratedQuote.clearanceDisclosures = clearanceDisclosures;
  const prevDigest =
    data.quote && typeof data.quote.disclosureSummaryDigest === "string"
      ? data.quote.disclosureSummaryDigest
      : "";
  const nextDigest =
    typeof q.disclosureSummaryDigest === "string"
      ? q.disclosureSummaryDigest
      : "";
  const patch = {
    quote: decoratedQuote,
    previewItems: syncedPreviewItems,
    clearanceDisclosures,
    lastShownQuote: {
      id: q.id || "",
      goodsCents: Number(q.goodsCents || 0),
      freightCents: Number(q.freightCents || 0),
      totalCents: Number(q.totalCents || 0),
    },
    quoteDirty: false,
    priceDiffNotice,
    disclosureView,
  };
  if (!decoratedQuote.requiresDisclosureAck || prevDigest !== nextDigest) {
    patch.disclosureAcknowledged = false;
  }
  if (!preserveCartNotice) {
    patch.cartChangeNotice = null;
  }
  return patch;
}

/**
 * 格式化云端收货地址为完整展示文本。
 * @param {any} addr
 * @returns {string}
 */
function formatCloudAddressText(addr) {
  if (!addr || typeof addr !== "object") return "";
  if (typeof addr.address === "string" && addr.address.trim()) {
    return addr.address.trim();
  }
  return [addr.province, addr.city, addr.district, addr.detail]
    .filter((part) => typeof part === "string" && part.trim())
    .map((part) => part.trim())
    .join("");
}

/**
 * 从云端地址簿中选取默认地址（优先 isDefault，其次第一条有效地址）。
 * @param {any[]} rawList
 * @param {string} [preferredId]
 * @returns {{ list: any[], selected: any | null, selectedId: string }}
 */
function pickDefaultCloudAddress(rawList, preferredId) {
  const list = (Array.isArray(rawList) ? rawList : [])
    .filter((item) => item && item.id)
    .map((item) =>
      Object.assign({}, item, {
        receiver: String(item.receiver || "").trim(),
        phone: String(item.phone || "").trim(),
        address: formatCloudAddressText(item),
        isDefault: Boolean(item.isDefault),
      }),
    );
  const preferred = preferredId
    ? list.find((item) => item.id === preferredId)
    : null;
  const fallback = list.find((item) => item.isDefault) || list[0] || null;
  const selected = preferred || fallback || null;
  return {
    list,
    selected,
    selectedId: selected ? selected.id : "",
  };
}

/**
 * 将 `POST /api/buyer/checkout-context` 响应归一化为结算页数据补丁（零本地造价）。
 * @param {any} ctx
 * @param {any} currentData
 * @param {{ money: Function, label: Function, mediaUrl?: Function }} uiHelper
 * @returns {Record<string, any>}
 */
function applyCloudCheckoutContext(ctx, currentData, uiHelper) {
  const safeCtx = ctx && typeof ctx === "object" ? ctx : {};
  const money = uiHelper && typeof uiHelper.money === "function" ? uiHelper.money : (v) => String(v || 0);
  const rawLines = Array.isArray(safeCtx.lines) ? safeCtx.lines : [];
  const rawSelections = Array.isArray(currentData && currentData.selections)
    ? currentData.selections
    : [];
  const quoteByListing = Object.create(null);
  for (const sel of rawSelections) {
    if (sel && sel.listingId && sel.quotationId) {
      quoteByListing[sel.listingId] = sel.quotationId;
    }
  }
  const previewItems = rawLines.map((line) => ({
    listingId: line.listingId || "",
    title: line.title || "",
    thumb:
      line.firstImage && uiHelper && typeof uiHelper.mediaUrl === "function"
        ? uiHelper.mediaUrl(line.listingId, line.firstImage)
        : line.firstImage || "",
    specSummary: "",
    quantity: Number(line.quantity || 0),
    unit: line.unit || "件",
    unitPriceCents: Number(line.unitPriceCents || 0),
    lineGoodsCents: Number(line.lineGoodsCents || 0),
    unitPriceText: money(line.unitPriceCents || 0),
    lineEstText: money(line.lineGoodsCents || 0),
    availability: line.availability || "",
    available: line.available !== false,
    disclosureSummary: line.disclosureSummary || "",
    negotiated: Boolean(quoteByListing[line.listingId]),
    explain: "",
  }));

  const rawPoints = Array.isArray(safeCtx.availablePickupPoints)
    ? safeCtx.availablePickupPoints
    : Array.isArray(safeCtx.pickupPoints)
      ? safeCtx.pickupPoints
      : [];
  const normalizedPoints = normalizePickupPoints(
    rawPoints,
    (currentData && currentData.pickupPointId) || "",
  );

  const allowShip = Boolean(safeCtx.allowShip);
  const allowPickup = Boolean(safeCtx.allowPickup);
  const deliveryMethods = [];
  if (allowShip) deliveryMethods.push("SHIP");
  if (allowPickup) deliveryMethods.push("PICKUP");
  const deliveryConflict = Boolean(safeCtx.deliveryConflict);
  const currentMethod = (currentData && currentData.method) || "";
  let method = safeCtx.defaultMethod || "";
  if (deliveryConflict) {
    method = "";
  } else if (currentMethod && deliveryMethods.includes(currentMethod)) {
    method = currentMethod;
  } else if (!method || !deliveryMethods.includes(method)) {
    method = deliveryMethods[0] || "";
  }

  const pickedAddr = pickDefaultCloudAddress(
    safeCtx.savedAddresses,
    (currentData && currentData.selectedAddressId) || "",
  );
  const clearanceDisclosures = rawLines
    .filter((line) => line && line.disclosureSummary)
    .map((line) => ({
      title: String(line.title || "").trim(),
      conditionText: "",
      defects: String(line.disclosureSummary || "").trim(),
      handoverTerms: "",
      afterSalesTerms: "",
    }));

  const patch = {
    contextLoading: false,
    contextLoadFailed: false,
    detailLoadError: "",
    listingUnavailable: false,
    blockedReason: safeCtx.blockedReason || "",
    pickupUnavailable: Boolean(!allowPickup && safeCtx.pickupUnavailableReason),
    pickupUnavailableReason: safeCtx.pickupUnavailableReason || "",
    pickupPointsRestricted: Boolean(safeCtx.pickupPointsRestricted),
    isTakeAllClearance: Boolean(safeCtx.isTakeAllClearance),
    shopHasActivePickupPoints: Boolean(safeCtx.shopHasActivePickupPoints),
    pickupBlocked: Boolean(deliveryConflict || (!allowShip && !allowPickup)),
    shopName: safeCtx.shopName || "",
    shopLegalName: safeCtx.legalName || "",
    sellerType: safeCtx.sellerType || "",
    shopPhone: safeCtx.servicePhone || "",
    shopPickupAddress: safeCtx.pickupAddress || "",
    scene: safeCtx.scene || "",
    taxPolicy: safeCtx.taxPolicy || null,
    previewItems,
    clearanceDisclosures,
    hasNegotiated: rawSelections.some((s) => Boolean(s && s.quotationId)),
    pickupPoints: normalizedPoints.list,
    pickupPointId: normalizedPoints.chosenId,
    selectedPickupPoint: normalizedPoints.selected,
    allowShip,
    allowPickup,
    deliveryMethods,
    deliveryConflict,
    method,
    savedAddresses: pickedAddr.list,
    selectedAddressId: pickedAddr.selectedId,
    selectedAddress: pickedAddr.selected,
    receiver:
      pickedAddr.selected
        ? pickedAddr.selected.receiver
        : (currentData && currentData.receiver) || "",
    phone:
      pickedAddr.selected
        ? pickedAddr.selected.phone
        : (currentData && currentData.phone) || "",
    address:
      pickedAddr.selected
        ? pickedAddr.selected.address
        : (currentData && currentData.address) || "",
    quoteRequiresAckHint: Boolean(safeCtx.requiresDisclosureAck),
  };
  return patch;
}

module.exports = {
  CHECKOUT_SELECTIONS_KEY,
  CHECKOUT_FROM_CART_KEY,
  clearCheckoutDraftStorage,
  createInitialCheckoutData,
  normalizePickupPoints,
  contactStorageKey,
  readContactDraft,
  persistContactDraft,
  buildQuoteInvalidationPatch,
  buildUnavailableStatePatch,
  isValidContactPhone,
  hasEnabledPickupPoint,
  isPickupSelectionBlocked,
  resolvePickupBlockedMessage,
  resolveCheckoutDeliveryState,
  canAutoPreviewCheckout,
  buildWechatAddressDraft,
  buildFallbackToListingPatch,
  resolveCatalogSettlementContext,
  extractClearanceDisclosures,
  mergeShopDetails,
  buildCheckoutPreviewPayload,
  buildPlaceOrderPayload,
  projectServerPreviewPatch,
  formatCloudAddressText,
  pickDefaultCloudAddress,
  applyCloudCheckoutContext,
};
