/** @module detailModel
 * 商品详情视图模型、规格选择与阶梯价计算纯函数模块。
 */
const {
  money,
  images,
  timeText,
  shanghaiDateText,
  sortPickupPoints,
} = require("./format");
const {
  decorateListing,
  specModel,
  specText,
  matchedTier,
  quantityHint,
  resolveListingUnit,
} = require("./catalog");
const {
  isListingStatusUnavailable,
  resolveListingUnavailableMessage,
} = require("./listingAvailability");

const INQUIRE_PILLS_TAKE_ALL = [
  "整批全收，请报底价",
  "想确认成色与发货方式",
  "可安排自提，请给优惠价",
];

const INQUIRE_PILLS_PIECE = [
  "批量采购，请报优惠价",
  "想确认成色与发货方式",
  "可安排自提，请给优惠价",
];

const APPOINT_NOTE_PILLS = [
  "预约到仓当面验货",
  "现场核对清单与成色",
  "2人到场看货",
];

function tomorrowDate() {
  return shanghaiDateText(Date.now() + 24 * 3600 * 1000);
}

/**
 * @param {any} policy
 * @param {string} [unitText]
 * @returns {string}
 */
function formatMixedPolicy(policy, unitText) {
  if (!policy || !policy.enabled) return "";
  if (policy.thresholdType === "QUANTITY") {
    const unit = policy.quantityUnit || unitText || "件";
    return (
      "同店混批：满 " +
      policy.minimum +
      unit +
      (policy.waiveSkuMinimum ? " 不限单款起批" : " 起订")
    );
  }
  return (
    "同店混批：满 ¥" +
    money(policy.minimum) +
    (policy.waiveSkuMinimum ? " 不限单款起批" : " 起订")
  );
}

/**
 * @param {string} mode
 * @param {any} item
 * @returns {string[]}
 */
function pillsForMode(mode, item) {
  if (mode === "INQUIRE") {
    return item && item.saleMode === "TAKE_ALL"
      ? INQUIRE_PILLS_TAKE_ALL
      : INQUIRE_PILLS_PIECE;
  }
  return APPOINT_NOTE_PILLS;
}

/**
 * Whether a wholesale listing qualifies for below-MOQ Add-to-Cart in Mini-Program
 * (single-SKU per add interaction) under an active store mixed-batch policy with
 * waiveSkuMinimum=true.
 * @param {any} x
 * @returns {boolean}
 */
function isSingleSkuMixedWaived(x) {
  if (!x || x.scene !== "WHOLESALE") return false;
  const policy = x.mixedPolicy;
  if (!policy || !policy.enabled || !policy.waiveSkuMinimum) return false;
  if (policy.id && x.mixedGroupId !== undefined && x.mixedGroupId !== policy.id) {
    return false;
  }
  if (
    policy.thresholdType === "QUANTITY" &&
    policy.quantityUnit &&
    x.unit &&
    String(policy.quantityUnit).trim() !== String(x.unit).trim()
  ) {
    return false;
  }
  return true;
}

/**
 * Returns a Chinese toast/error message when a clearance lot cannot accept
 * quotation or appointment requests (RESERVED or SOLD_OUT / depleted stock).
 * @param {any} item
 * @returns {string}
 */
function clearanceUnavailableToast(item) {
  if (!item || item.scene !== "CLEARANCE") return "";
  const available = Number(item.available || 0);
  if (item.availability === "RESERVED") {
    return "该批次已被预订，暂不可议价或预约看货";
  }
  if (
    item.availability === "SOLD_OUT" ||
    available <= 0 ||
    (item.availability !== undefined && item.availability !== "AVAILABLE")
  ) {
    return "该清仓货源已售罄，暂不可议价或预约看货";
  }
  return "";
}

/**
 * 根据商品详情与用户输入数量计算阶梯价、下一档凑单提示与步进边界状态。
 * @param {string | number} rawQty
 * @param {any} x
 */
function computeQuantityState(rawQty, x) {
  const isTakeAll = x.scene === "CLEARANCE" && x.saleMode === "TAKE_ALL";
  const minQty = isTakeAll ? 1 : Math.max(1, Number(x.minOrderQty) || 1);
  const stepQty = isTakeAll ? 1 : Math.max(1, Number(x.purchaseStep) || 1);
  const singleWaived = !isTakeAll && isSingleSkuMixedWaived(x);
  const cartMinQty = singleWaived ? stepQty : minQty;
  const available = Number(x.available || 0);
  const unitText = x.unitText || resolveListingUnit(x);
  const qtyText = isTakeAll ? "1" : String(rawQty);
  const qtyNum = Number(qtyText);
  const clearanceBlocked = Boolean(clearanceUnavailableToast(x));
  const availabilityBlocked =
    x.availability !== undefined && x.availability !== "AVAILABLE";

  let hint = "";
  let cartHint = "";
  if (isTakeAll) {
    hint =
      x.availability === "RESERVED"
        ? "该批次已被预订"
        : available > 0 && !availabilityBlocked
          ? ""
          : "该批次已售罄或已锁定";
    cartHint = hint;
  } else if (singleWaived) {
    if (!Number.isInteger(qtyNum) || qtyNum <= 0) {
      hint = "请输入正整数数量";
      cartHint = hint;
    } else if (available <= 0 || availabilityBlocked) {
      hint = "当前规格暂时无货";
      cartHint = hint;
    } else if (qtyNum > available) {
      hint = "超过当前可售库存（最多 " + available + unitText + "）";
      cartHint = hint;
    } else if (qtyNum < cartMinQty) {
      hint =
        "混批加购最低 " +
        cartMinQty +
        unitText +
        " 起（按 " +
        stepQty +
        unitText +
        " 递增）";
      cartHint = hint;
    } else if (qtyNum < minQty) {
      if (qtyNum % stepQty !== 0) {
        cartHint = "加入进货车须按 " + stepQty + unitText + " 的整数倍递增";
        hint = cartHint;
      } else {
        cartHint = "";
        hint =
          "低于单款起批（" +
          minQty +
          unitText +
          "），可先加入进货车凑同店混批，或增至 " +
          minQty +
          unitText +
          " 立即下单";
      }
    } else {
      hint = quantityHint(qtyText, minQty, stepQty, x.available, unitText);
      cartHint = !hint || qtyNum % stepQty === 0 ? "" : hint;
    }
  } else {
    hint = quantityHint(qtyText, minQty, stepQty, x.available, unitText);
    cartHint = hint;
  }

  const hitTier =
    x.scene === "WHOLESALE" ? matchedTier(x.rawTiers, qtyNum) : null;
  const unitCents = hitTier ? hitTier.unitPriceCents : x.priceCents;
  const rawTiers = x.rawTiers || [];
  const visibleTiers = singleWaived
    ? rawTiers
    : rawTiers.filter(
        (_t, idx) =>
          !(rawTiers[idx + 1] && Number(rawTiers[idx + 1].threshold) <= minQty),
      );
  const tiers = visibleTiers.map((t) => ({
    threshold: t.threshold,
    unitPriceCents: t.unitPriceCents,
    priceText: money(t.unitPriceCents),
    active: !!hitTier && t.threshold === hitTier.threshold,
  }));
  const validQty = Number.isInteger(qtyNum) && qtyNum > 0 ? qtyNum : minQty;

  let nextTier = null;
  let tierDiff = 0;
  let nextTierPrice = "";
  let nextTierThreshold = 0;
  let atBestTier = false;
  if (
    x.scene === "WHOLESALE" &&
    rawTiers.length > 1 &&
    available >= minQty
  ) {
    for (const t of rawTiers) {
      if (t.threshold > validQty && t.unitPriceCents < unitCents) {
        const aligned =
          t.threshold <= minQty
            ? minQty
            : minQty + Math.ceil((t.threshold - minQty) / stepQty) * stepQty;
        if (aligned <= available && aligned > validQty) {
          nextTier = t;
          nextTierThreshold = aligned;
          tierDiff = aligned - validQty;
          nextTierPrice = money(t.unitPriceCents);
        }
        break;
      }
    }
    const lowestTier = rawTiers[rawTiers.length - 1];
    if (!nextTier && lowestTier && unitCents <= lowestTier.unitPriceCents) {
      atBestTier = true;
    }
  }

  const baseAvailable =
    available > 0 && !availabilityBlocked && !isListingStatusUnavailable(x);
  const nextItem = Object.assign({}, x, { tiers });
  return {
    item: nextItem,
    qty: qtyText,
    qtyHint: hint,
    cartHint,
    unitText,
    nextTier,
    tierDiff,
    nextTierPrice,
    nextTierThreshold,
    atBestTier,
    canMinus: !isTakeAll && qtyNum > cartMinQty,
    canPlus:
      !isTakeAll &&
      Number.isInteger(qtyNum) &&
      qtyNum + stepQty <= available,
    canSubmit: !hint && baseAvailable,
    canAddToCart: !cartHint && baseAvailable,
    clearanceActionDisabled: clearanceBlocked,
    activeUnitPriceText: money(unitCents),
    estSubtotalText: money(unitCents * (isTakeAll ? 1 : validQty)),
  };
}

/**
 * 根据商品 V3 运费策略解析运费展示文案。
 * @param {any} raw
 * @returns {string}
 */
function resolveFreightText(raw) {
  const fp = raw && raw.freightPolicy;
  const mode = fp && fp.mode;
  if (mode === "FREIGHT_COLLECT") {
    const hasMin = typeof fp.estimatedMinCents === "number";
    const hasMax = typeof fp.estimatedMaxCents === "number";
    const range =
      hasMin && hasMax
        ? "，预估 ¥" +
          money(fp.estimatedMinCents) +
          "~¥" +
          money(fp.estimatedMaxCents)
        : hasMin
          ? "，预估 ¥" + money(fp.estimatedMinCents) + " 起"
          : hasMax
            ? "，预估不超过 ¥" + money(fp.estimatedMaxCents)
            : "";
    return "专线运费到付（非包邮" + range + "）";
  }
  if (mode === "NEGOTIATED_FREIGHT") {
    return "大宗协商运费（下单锁库待商家核定）";
  }
  if (mode === "FREE") {
    return "包邮";
  }
  if (mode === "PER_UNIT" || mode === "BY_WEIGHT") {
    const firstFee =
      fp && fp.firstFeeCents != null
        ? fp.firstFeeCents
        : raw && raw.deliveryFeeCents != null
          ? raw.deliveryFeeCents
          : 0;
    return "按量/按重计费，首费 ¥" + money(firstFee) + " 起";
  }
  const fee =
    fp && fp.fixedFeeCents != null
      ? fp.fixedFeeCents
      : raw && raw.deliveryFeeCents != null
        ? raw.deliveryFeeCents
        : 0;
  return Number(fee) > 0 ? "运费 ¥" + money(fee) : "包邮";
}

/**
 * 组装商品详情页加载视图（装饰商品、规格面板、同款 SKU 列表、自提门店与混批说明）。
 * @param {any} raw
 * @param {Record<string, string>} categoryNames
 * @param {number} cartCount
 */
function buildDetailViewState(raw, categoryNames, cartCount) {
  const decorated = Object.assign({}, decorateListing(raw, categoryNames), {
    freightText: resolveFreightText(raw),
    rawTiers: raw.tiers || [],
    assetCount: (raw.assets || []).length,
  });
  const siblings = raw.siblingSkus || [];
  const specGroups = specModel(siblings, raw);
  const siblingList = siblings.map((s) => ({
    listingId: s.listingId,
    label: specText(s.specs) || s.title || s.skuCode,
    priceText: money(s.priceCents),
    packagingBadge:
      Number(s.unitsPerPackage || 1) > 1
        ? [s.packagingSpecText, s.referenceBaseUnitPriceText]
            .filter(Boolean)
            .join(" · ")
        : "",
    sampleBadge:
      s.supportsSampleBuy && Number(s.sampleUnitPriceCents || 0) > 0
        ? "支持拿样 ¥" + money(s.sampleUnitPriceCents)
        : "",
    available: s.available,
    selected: s.listingId === raw.id,
    soldOut: !(s.available > 0),
  }));
  const isTakeAll = raw.scene === "CLEARANCE" && raw.saleMode === "TAKE_ALL";
  const minQty = isTakeAll ? 1 : Math.max(1, Number(raw.minOrderQty) || 1);
  const stepQty = isTakeAll ? 1 : Math.max(1, Number(raw.purchaseStep) || 1);
  const singleWaived = !isTakeAll && isSingleSkuMixedWaived(raw);
  const available = Number(raw.available || 0);
  const defaultQty = isTakeAll
    ? 1
    : singleWaived && available >= stepQty && available < minQty
      ? stepQty
      : minQty;
  const supportsPickup =
    !Array.isArray(raw.deliveryMethods) ||
    !raw.deliveryMethods.length ||
    raw.deliveryMethods.includes("PICKUP");
  const pickupPoints =
    supportsPickup && Array.isArray(raw.pickupPoints)
      ? sortPickupPoints(raw.pickupPoints.filter((p) => p && p.enabled !== false))
      : [];
  return {
    decorated,
    defaultQty,
    patch: {
      id: raw.id,
      listingUnavailable: false,
      unavailableReason: "",
      pickupPoints,
      images: images(raw),
      swiperIndex: 0,
      specSummary: specText(raw.specs) || raw.skuCode || "",
      specGroups,
      siblingList,
      hasMultiSku: siblings.length > 1,
      mixedText: formatMixedPolicy(raw.mixedPolicy, decorated.unitText),
      packagingText: decorated.packagingBadge || "",
      sampleText: decorated.sampleDetailText || "",
      expiresText: timeText(raw.expiresAt),
      cartCount,
    },
  };
}

/**
 * @param {any[]} siblingList
 * @param {string} listingId
 */
function markSiblingSoldOut(siblingList, listingId) {
  return (siblingList || []).map((s) =>
    s.listingId === listingId
      ? Object.assign({}, s, { available: 0, soldOut: true })
      : s,
  );
}

/**
 * @param {unknown} cause
 */
function buildUnavailableState(cause) {
  return {
    listingUnavailable: true,
    unavailableReason: resolveListingUnavailableMessage(cause),
    item: null,
    pickupPoints: [],
    canSubmit: false,
    canAddToCart: false,
    clearanceActionDisabled: true,
    sheetOpen: false,
    clearanceSheetOpen: false,
    error: "",
    errorRef: "",
    authState: "",
  };
}

/**
 * @param {any} latest
 * @returns {boolean}
 */
function isPrecheckSoldOut(latest) {
  const availabilitySoldOut =
    latest.availability !== undefined && latest.availability !== "AVAILABLE";
  const stockDepleted =
    latest.available !== undefined &&
    latest.available !== null &&
    Number(latest.available) <= 0;
  const waiveMinimum = isSingleSkuMixedWaived(latest);
  const effectiveMinQty = waiveMinimum
    ? Math.max(1, Number(latest.purchaseStep) || 1)
    : Math.max(1, Number(latest.minOrderQty) || 1);
  const insufficientForMoq =
    latest.scene === "WHOLESALE" &&
    latest.available !== undefined &&
    latest.available !== null &&
    Number(latest.available) > 0 &&
    Number(latest.available) < effectiveMinQty;
  return availabilitySoldOut || stockDepleted || insufficientForMoq;
}

/**
 * @param {string} visitAt
 * @param {string} visitDate
 * @param {string} visitTime
 * @returns {string}
 */
function resolveAppointmentIso(visitAt, visitDate, visitTime) {
  const rawTime =
    visitAt ||
    (visitDate ? visitDate + "T" + (visitTime || "10:00") + ":00+08:00" : "");
  const dt = new Date(rawTime);
  return Number.isFinite(dt.getTime()) ? dt.toISOString() : "";
}

const HOTSPOT_GRADE_LABELS = {
  A: "A级准新",
  B: "B级良品",
  C: "C级明显瑕疵",
  D: "D级需整备",
};

/**
 * 规范化瑕疵等级文案（兼容 A/B/C/D 或后端已给中文等级）。
 * @param {string} rawGrade
 * @returns {string}
 */
function formatHotspotGrade(rawGrade) {
  const text = String(rawGrade || "").trim();
  if (!text) return "实拍记录";
  const upper = text.toUpperCase();
  if (Object.prototype.hasOwnProperty.call(HOTSPOT_GRADE_LABELS, upper)) {
    return HOTSPOT_GRADE_LABELS[upper];
  }
  return text.endsWith("级") ? text : text;
}

/**
 * 归一化后端 V11 `disclosure.flawHotspots` 实拍瑕疵坐标锚点；
 * 严格校验 `xPct`/`yPct` 落在 0..100 有限区间，绝不伪造假坐标。
 * @param {any} disclosure
 * @param {any} [rawItem]
 */
function normalizeFlawHotspots(disclosure, rawItem) {
  const rawList =
    disclosure && Array.isArray(disclosure.flawHotspots)
      ? disclosure.flawHotspots
      : [];
  const listingId = rawItem && rawItem.id ? String(rawItem.id) : "";
  const hotspots = [];
  for (let i = 0; i < rawList.length; i++) {
    const h = rawList[i];
    if (!h || typeof h !== "object") continue;
    const xRaw = Number(h.xPct);
    const yRaw = Number(h.yPct);
    if (!Number.isFinite(xRaw) || !Number.isFinite(yRaw)) continue;
    const xPct = Math.max(4, Math.min(96, Math.round(xRaw)));
    const yPct = Math.max(6, Math.min(94, Math.round(yRaw)));
    const id = String(h.id || i + 1).trim();
    const part = String(h.part || "实拍部位").trim();
    const grade = String(h.grade || "").trim();
    const gradeText = formatHotspotGrade(grade);
    const note = String(h.note || "").trim();
    const evidenceId = String(h.evidenceId || "").trim();
    let evidenceUrl = "";
    if (evidenceId && listingId) {
      if (/^https?:\/\//i.test(evidenceId)) {
        evidenceUrl = evidenceId;
      } else {
        const apiRef = require("./api");
        const path =
          "/api/media/" +
          encodeURIComponent(listingId) +
          "/" +
          encodeURIComponent(evidenceId);
        evidenceUrl =
          apiRef && typeof apiRef.url === "function" ? apiRef.url(path) : path;
      }
    }
    hotspots.push({
      index: hotspots.length,
      id,
      displayNum: hotspots.length + 1,
      xPct,
      yPct,
      grade,
      gradeText,
      gradeTone:
        grade.toUpperCase() === "A"
          ? "emerald"
          : grade.toUpperCase() === "B"
            ? "orange"
            : "red",
      part,
      note: note || "详见仓管实拍图核验",
      evidenceId,
      evidenceUrl,
    });
  }
  const defectNotes = String(
    (disclosure && (disclosure.defectNotes || disclosure.defects)) || "",
  ).trim();
  const defectLines = defectNotes
    ? defectNotes
        .split(/[\n；;。]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  return {
    hotspots,
    hasHotspots: hotspots.length > 0,
    hotspotCount: hotspots.length,
    defectSummary: defectNotes,
    defectLines,
  };
}

/**
 * 构建清仓整批实物子资产清单与分摊净值视图（整数分计算与总价守恒校验）。
 * @param {any[]} assets
 * @param {number} listingPriceCents
 */
function buildAssetAllocationView(assets, listingPriceCents) {
  const list = Array.isArray(assets) ? assets : [];
  const listed = Math.max(0, Math.round(Number(listingPriceCents) || 0));
  let allocatedCount = 0;
  let totalAllocatedCents = 0;
  const rows = list.map((asset, idx) => {
    const qty = Math.max(1, Math.round(Number(asset && asset.quantity) || 1));
    const unit = String((asset && asset.unit) || "件").trim() || "件";
    const rawAlloc = asset && asset.allocatedPriceCents;
    const hasAlloc =
      rawAlloc !== null &&
      rawAlloc !== undefined &&
      Number.isFinite(Number(rawAlloc)) &&
      Number(rawAlloc) > 0;
    const allocCents = hasAlloc ? Math.round(Number(rawAlloc)) : 0;
    if (hasAlloc) {
      allocatedCount += 1;
      totalAllocatedCents += allocCents;
    }
    return {
      key: String((asset && asset.assetRef) || idx),
      index: idx + 1,
      name: String((asset && asset.name) || "实物子资产").trim(),
      quantity: qty,
      unit,
      assetRef: String((asset && asset.assetRef) || "").trim(),
      hasAllocatedPrice: hasAlloc,
      allocatedPriceCents: allocCents,
      allocatedPriceText: hasAlloc ? money(allocCents) : "",
    };
  });
  const hasAllocation = allocatedCount > 0;
  const allAllocated = rows.length > 0 && allocatedCount === rows.length;
  const conserved =
    allAllocated && listed > 0 && totalAllocatedCents === listed;
  return {
    rows,
    assetCount: rows.length,
    hasAllocation,
    allAllocated,
    totalAllocatedCents,
    totalAllocatedText: hasAllocation ? money(totalAllocatedCents) : "",
    conserved,
  };
}

/**
 * 计算清仓在线议价滑块整数分边界（75%..98% 挂牌价，默认 90%）。
 * @param {number} listingPriceCents
 */
function computeBidBounds(listingPriceCents) {
  const listed = Math.max(0, Math.round(Number(listingPriceCents) || 0));
  if (listed <= 0) {
    return { minCents: 0, maxCents: 0, stepCents: 100, defaultCents: 0 };
  }
  const minCents = Math.max(1, Math.round((listed * 75) / 100));
  const maxCents = Math.max(minCents, Math.round((listed * 98) / 100));
  let stepCents = 100;
  if (listed >= 1000000) {
    stepCents = 10000;
  } else if (listed >= 100000) {
    stepCents = 1000;
  } else if (listed < 1000) {
    stepCents = 10;
  }
  const rawDefault = Math.round((listed * 90) / 100);
  const alignedDefault =
    minCents +
    Math.floor(Math.max(0, rawDefault - minCents) / stepCents) * stepCents;
  const defaultCents = Math.max(minCents, Math.min(maxCents, alignedDefault));
  return { minCents, maxCents, stepCents, defaultCents };
}

/**
 * 严格校验中国大陆 11 位手机号。
 * @param {string} raw
 * @returns {boolean}
 */
function isValidMobilePhone(raw) {
  return /^1\d{10}$/.test(String(raw || "").trim());
}

/**
 * 计算清仓挂牌有效期倒计时提示（零 UTC 字符串切片）。
 * @param {string | null | undefined} expiresAt
 * @param {number} [nowMs]
 */
function buildClearanceCountdown(expiresAt, nowMs) {
  if (!expiresAt) {
    return { expired: false, text: "", urgent: false };
  }
  const targetMs = Date.parse(String(expiresAt).trim());
  if (!Number.isFinite(targetMs)) {
    return { expired: false, text: timeText(String(expiresAt)), urgent: false };
  }
  const now = typeof nowMs === "number" ? nowMs : Date.now();
  const diffMs = targetMs - now;
  if (diffMs <= 0) {
    return { expired: true, text: "已过挂牌有效期", urgent: true };
  }
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days >= 1) {
    return {
      expired: false,
      text: "距结束 " + days + " 天 " + hours + " 小时",
      urgent: days <= 1,
    };
  }
  if (hours >= 1) {
    return {
      expired: false,
      text: "距结束 " + hours + " 小时 " + minutes + " 分",
      urgent: true,
    };
  }
  return {
    expired: false,
    text: "距结束不足 " + Math.max(1, minutes) + " 分钟",
    urgent: true,
  };
}

module.exports = {
  INQUIRE_PILLS_TAKE_ALL,
  INQUIRE_PILLS_PIECE,
  APPOINT_NOTE_PILLS,
  tomorrowDate,
  formatMixedPolicy,
  pillsForMode,
  isSingleSkuMixedWaived,
  clearanceUnavailableToast,
  computeQuantityState,
  resolveFreightText,
  buildDetailViewState,
  markSiblingSoldOut,
  buildUnavailableState,
  isPrecheckSoldOut,
  resolveAppointmentIso,
  formatHotspotGrade,
  normalizeFlawHotspots,
  buildAssetAllocationView,
  computeBidBounds,
  isValidMobilePhone,
  buildClearanceCountdown,
};
