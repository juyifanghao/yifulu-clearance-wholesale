const ui = require("../../utils/ui");
const {
  isValidPurchaseQuantity,
  maxValidPurchaseQuantity,
  alignPurchaseQuantity,
} = require("../../utils/catalog");
const { buildCartSharePayload } = require("../../utils/shareCard");
const { api, run } = ui;

const UNAVAILABLE_STATUSES = [
  "UNPUBLISHED",
  "MERCHANT_INACTIVE",
  "SCENE_NOT_ENABLED",
  "SELLER_TYPE_NOT_ENABLED",
  "CATEGORY_NOT_ALLOWED",
  "SUPPLIER_DISABLED",
];
const DELIVERY_CONFLICT_HINT =
  "所选商品配送方式冲突（仅快递与仅自提不可合单），请分批勾选结算";

/** @type {Record<string, string>} */
const thumbCache = {};

function resolveDirectThumb(line) {
  if (!line || typeof line !== "object") return "";
  const raw =
    line.cover ||
    line.image ||
    (Array.isArray(line.images) && line.images.length ? line.images[0] : "");
  if (raw && line.listingId) {
    return ui.mediaUrl(line.listingId, raw);
  }
  if (
    line.listingId &&
    Object.prototype.hasOwnProperty.call(thumbCache, line.listingId)
  ) {
    return thumbCache[line.listingId] || "";
  }
  return "";
}

function formatMixed(p) {
  if (p.unitConflict) {
    return {
      id: p.mixedGroupId,
      satisfied: false,
      unitConflict: true,
      percent: 0,
      text: "商品单位不同，暂不支持混批",
    };
  }
  const minVal = Math.max(0, Number(p.minimum || 0));
  const curVal = Math.max(0, Number(p.current || 0));
  const percent = p.satisfied
    ? 100
    : minVal > 0
      ? Math.max(4, Math.min(96, Math.round((curVal / minVal) * 100)))
      : 0;
  const waived =
    p.skuMinimumWaived !== undefined
      ? !!p.skuMinimumWaived
      : !!(p.satisfied && p.waiveSkuMinimum);
  if (p.thresholdType === "QUANTITY") {
    const unit = p.quantityUnit || "件";
    return {
      id: p.mixedGroupId,
      satisfied: !!p.satisfied,
      unitConflict: false,
      percent,
      text: p.satisfied
        ? "已满 " +
          p.minimum +
          unit +
          "，享混批" +
          (waived
            ? "（不限单款起批）"
            : p.waiveSkuMinimum
              ? "（满2款不限单款起批）"
              : "")
        : "混批满 " + p.minimum + unit + "起订，还差 " + p.shortfall + unit,
    };
  }
  return {
    id: p.mixedGroupId,
    satisfied: !!p.satisfied,
    unitConflict: false,
    percent,
    text: p.satisfied
      ? "已满 ¥" +
        ui.money(p.minimum) +
        "，享混批" +
        (waived
          ? "（不限单款起批）"
          : p.waiveSkuMinimum
            ? "（满2款不限单款起批）"
            : "")
      : "混批满 ¥" + ui.money(p.minimum) + "起订，还差 ¥" + ui.money(p.shortfall),
  };
}

function computeQuickFix(line, minQty, stepQty, unit, waived) {
  const code = line.statusCode || "OK";
  const avail = line.available;
  const minOrderQty = Math.max(1, Number(line.minOrderQty) || minQty || 1);
  if (code === "BELOW_MINIMUM") {
    const target = minOrderQty;
    if (
      target !== line.quantity &&
      (avail === undefined || avail === null || avail >= target)
    ) {
      return { fixQty: target, fixLabel: "调整至 " + target + unit };
    }
  }
  if (code === "INVALID_PURCHASE_STEP") {
    if (
      isValidPurchaseQuantity(line.quantity, minOrderQty, stepQty, waived) &&
      (avail === undefined || avail === null || line.quantity <= avail)
    ) {
      return { fixQty: 0, fixLabel: "" };
    }
    const target = alignPurchaseQuantity(
      line.quantity,
      minOrderQty,
      stepQty,
      avail,
      waived,
    );
    if (target > 0 && target !== line.quantity) {
      return { fixQty: target, fixLabel: "调整至 " + target + unit };
    }
  }
  if (code === "OUT_OF_STOCK" && avail !== undefined && avail >= minQty) {
    const target = maxValidPurchaseQuantity(avail, minOrderQty, stepQty, waived);
    if (target > 0 && target !== line.quantity) {
      return { fixQty: target, fixLabel: "改为最大 " + target + unit };
    }
  }
  return { fixQty: 0, fixLabel: "" };
}

function hasDeliveryMethodConflict(lines) {
  let allowShip = true;
  let allowPickup = true;
  let hasConstraint = false;
  for (const l of lines || []) {
    if (!l || !l.selected || !l.openable) continue;
    const methods = Array.isArray(l.deliveryMethods) ? l.deliveryMethods : [];
    if (!methods.length) continue;
    hasConstraint = true;
    if (!methods.includes("SHIP")) allowShip = false;
    if (!methods.includes("PICKUP")) allowPickup = false;
  }
  return hasConstraint && !allowShip && !allowPickup;
}

function decorateGroup(group) {
  const mixedProgress = group.mixedProgress || [];
  const mixedList = mixedProgress.map(formatMixed);
  const waiveSkuMinimum = mixedProgress.some((p) =>
    p.skuMinimumWaived !== undefined
      ? !!p.skuMinimumWaived
      : !!(p.satisfied && p.waiveSkuMinimum),
  );
  const lines = (group.lines || []).map((line) => {
    const statusCode = line.statusCode || "OK";
    const unit = line.unit || "件";
    const progress = line.mixedGroupId
      ? mixedProgress.find((p) => p && p.mixedGroupId === line.mixedGroupId)
      : null;
    const linePolicyWaived = Boolean(
      line.mixedGroupId &&
        (typeof line.waiveSkuMinimum === "boolean"
          ? line.waiveSkuMinimum
          : (progress &&
              !progress.unitConflict &&
              (progress.waiveSkuMinimum || progress.skuMinimumWaived)) ||
            line.skuMinimumWaived),
    );
    const lineEffectiveWaived = Boolean(
      line.selected &&
        line.mixedGroupId &&
        progress &&
        !progress.unitConflict &&
        (progress.skuMinimumWaived !== undefined
          ? !!progress.skuMinimumWaived
          : !!(progress.satisfied && progress.waiveSkuMinimum)),
    );
    const stepQty = Math.max(1, Number(line.purchaseStep) || 1);
    const minQty = linePolicyWaived
      ? stepQty
      : Math.max(1, Number(line.minOrderQty) || 1);
    const fix = computeQuickFix(
      line,
      minQty,
      stepQty,
      unit,
      lineEffectiveWaived,
    );
    const openable = !UNAVAILABLE_STATUSES.includes(statusCode);
    const canPlus =
      line.available === undefined || line.available === null
        ? true
        : line.available >= minQty &&
          ui.stepQuantity(
            line.quantity,
            1,
            minQty,
            stepQty,
            line.available,
          ) > line.quantity;
    return Object.assign({}, line, {
      listingId: line.listingId,
      thumb: resolveDirectThumb(line),
      title: line.title || "已失效商品",
      specSummary: ui.specText(line.specs),
      unit,
      selected: !!line.selected,
      lineWaived: linePolicyWaived,
      lineMinQty: minQty,
      hasPrice: line.unitPriceCents !== undefined && line.unitPriceCents !== null,
      unitPriceText:
        line.unitPriceCents !== undefined && line.unitPriceCents !== null
          ? ui.money(line.unitPriceCents)
          : "--",
      subtotalText:
        line.lineSubtotalCents !== undefined && line.lineSubtotalCents !== null
          ? ui.money(line.lineSubtotalCents)
          : "--",
      ruleText: line.minOrderQty
        ? line.minOrderQty +
          unit +
          "起批" +
          (stepQty > 1 ? " · +" + stepQty + unit : "") +
          (line.available !== undefined ? " · 现货" + line.available + unit : "")
        : "",
      statusCode,
      statusText: ui.label("cartStatus", statusCode),
      fixQty: fix.fixQty,
      fixLabel: fix.fixLabel,
      canMinus: line.quantity > minQty,
      canPlus,
      openable,
    });
  });
  const selectableLines = lines.filter((l) => l.openable);
  const hasSelectedUnavailable = lines.some((l) => !l.openable && l.selected);
  const allSelected =
    selectableLines.length > 0
      ? selectableLines.every((l) => l.selected)
      : hasSelectedUnavailable;
  const deliveryConflict = hasDeliveryMethodConflict(lines);
  const canCheckout = !!group.canCheckout && !deliveryConflict;
  let checkoutHint = "";
  if (!canCheckout && group.selectedCount > 0) {
    if (deliveryConflict) {
      checkoutHint = DELIVERY_CONFLICT_HINT;
    } else if (group.selectedCount > 50) {
      checkoutHint = "单笔订单最多支持结算 50 款商品，请分批结算";
    } else {
      const problem = lines.find((l) => l.selected && l.openable && l.statusText);
      checkoutHint = (problem && problem.statusText) || "请先调整商品数量";
    }
  }
  return {
    merchantId: group.merchantId,
    merchantName: group.merchantName || group.merchantId,
    sellerType: group.sellerType || "",
    merchantActive: group.merchantActive !== false,
    allSelected,
    lines,
    mixedViews: mixedList,
    waiveSkuMinimum,
    deliveryConflict,
    selectedCount: group.selectedCount || 0,
    selectedGoodsText: ui.money(group.selectedGoodsCents || 0),
    canCheckout,
    checkoutHint,
  };
}

Page({
  _thumbSeq: 0,
  data: {
    groups: [],
    cart: null,
    loaded: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onShow() {
    if (!api.session()) {
      ui.refreshCartBadge();
      this.setData({
        groups: [],
        cart: null,
        loaded: false,
        authState: "LOGIN_REQUIRED",
        error: "",
        errorRef: "",
      });
      return;
    }
    this.load();
  },
  onPullDownRefresh() {
    if (!api.session()) {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
      return;
    }
    this.load().then(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  load() {
    return run(this, async () => {
      const cart = await api.request("/api/cart");
      ui.syncCartBadge(cart);
      const groups = (cart.merchantGroups || []).map(decorateGroup);
      this.setData({
        cart,
        groups,
        loaded: true,
      });
      this.hydrateThumbs(groups);
    });
  },
  hydrateThumbs(groups) {
    if (typeof wx === "undefined" || typeof wx.request !== "function") return;
    if (!api || typeof api.request !== "function") return;
    /** @type {string[]} */
    const missing = [];
    /** @type {Record<string, boolean>} */
    const seen = {};
    for (const g of groups || []) {
      for (const l of (g && g.lines) || []) {
        const id = l && l.listingId;
        if (
          id &&
          l.openable &&
          !l.thumb &&
          !seen[id] &&
          !Object.prototype.hasOwnProperty.call(thumbCache, id)
        ) {
          seen[id] = true;
          missing.push(id);
        }
      }
    }
    if (!missing.length) return;
    const seq = (this._thumbSeq || 0) + 1;
    this._thumbSeq = seq;
    const targets = missing.slice(0, 24);
    Promise.allSettled(
      targets.map((id) =>
        api
          .request("/api/catalog/" + encodeURIComponent(id))
          .then((detail) => ({ id, detail }))
          .catch(() => ({ id, detail: null })),
      ),
    ).then((results) => {
      if (this._thumbSeq !== seq) return;
      let changed = false;
      for (const r of results) {
        if (r.status !== "fulfilled" || !r.value) continue;
        const { id, detail } = r.value;
        const firstImg =
          detail && Array.isArray(detail.images) && detail.images.length
            ? detail.images[0]
            : detail && (detail.cover || detail.image)
              ? detail.cover || detail.image
              : "";
        const resolved = firstImg ? ui.mediaUrl(id, firstImg) : "";
        thumbCache[id] = resolved;
        if (resolved) changed = true;
      }
      if (!changed) return;
      const nextGroups = (this.data.groups || []).map((g) =>
        Object.assign({}, g, {
          lines: (g.lines || []).map((l) =>
            !l.thumb && thumbCache[l.listingId]
              ? Object.assign({}, l, { thumb: thumbCache[l.listingId] })
              : l,
          ),
        }),
      );
      this.setData({ groups: nextGroups });
    });
  },
  findContext(listingId) {
    for (const group of this.data.groups) {
      for (const line of group.lines) {
        if (line.listingId === listingId) return { group, line };
      }
    }
    return null;
  },
  changeLine(listingId, quantity, selected) {
    if (!listingId) {
      this.setData({ error: "商品信息异常，请刷新重试", errorRef: "" });
      return Promise.resolve();
    }
    const body = {
      listingId,
      quantity,
      expectedVersion: this.data.cart ? this.data.cart.version : -1,
    };
    if (selected !== undefined) body.selected = selected;
    let conflict = false;
    return run(this, async () => {
      try {
        const nextCart = await api.command("cart.change", body);
        ui.syncCartBadge(nextCart);
        this.setData({ cart: nextCart });
      } catch (e) {
        if (e && e.code === "VERSION_CONFLICT") conflict = true;
        throw e;
      }
    }).then(() => {
      if (!this.data.error || conflict) return this.load();
    });
  },
  toggleGroup(e) {
    const merchantId = e.currentTarget.dataset.id;
    const group = this.data.groups.find((g) => g.merchantId === merchantId);
    if (!group || !group.lines.length) return Promise.resolve();
    const nextSelected = !group.allSelected;
    const targets = nextSelected
      ? group.lines.filter((l) => l.openable && !l.selected)
      : group.lines.filter((l) => l.selected);
    if (!targets.length) return Promise.resolve();
    let conflict = false;
    return run(this, async () => {
      try {
        const nextCart = await api.command("cart.batchChange", {
          expectedVersion: this.data.cart ? this.data.cart.version : -1,
          items: targets.map((line) => ({
            listingId: line.listingId,
            quantity: line.quantity,
            selected: nextSelected,
          })),
        });
        ui.syncCartBadge(nextCart);
        this.setData({ cart: nextCart });
      } catch (err) {
        if (err && err.code === "VERSION_CONFLICT") conflict = true;
        throw err;
      }
    }).then(() => {
      if (!this.data.error || conflict) return this.load();
    });
  },
  toggle(e) {
    const id = e.currentTarget.dataset.id;
    const found = this.findContext(id);
    if (!found) return;
    if (!found.line.openable && !found.line.selected) return Promise.resolve();
    return this.changeLine(id, found.line.quantity, !found.line.selected);
  },
  quickFix(e) {
    const id = e.currentTarget.dataset.id;
    const targetQty = Number(e.currentTarget.dataset.qty);
    if (!id || !targetQty) return Promise.resolve();
    return this.changeLine(id, targetQty, true);
  },
  step(e) {
    const id = e.currentTarget.dataset.id;
    const delta = Number(e.currentTarget.dataset.delta);
    const found = this.findContext(id);
    if (!found) return;
    const { line } = found;
    const stepQty = Math.max(1, Number(line.purchaseStep) || 1);
    const minQty = line.lineWaived
      ? stepQty
      : Math.max(1, Number(line.minOrderQty) || 1);
    const nextQty = ui.stepQuantity(
      line.quantity,
      delta,
      minQty,
      stepQty,
      line.available,
    );
    if (nextQty === line.quantity) return;
    return this.changeLine(id, nextQty, line.selected);
  },
  edit(e) {
    const id = e.currentTarget.dataset.id;
    const value = Number(e.detail.value);
    if (!Number.isInteger(value) || value < 0) {
      this.setData({
        error: "请输入有效数量",
        errorRef: "",
        groups: this.data.groups.slice(),
      });
      return Promise.resolve();
    }
    const found = this.findContext(id);
    if (found && found.line.quantity === value) return Promise.resolve();
    return this.changeLine(
      id,
      value,
      found ? found.line.selected : undefined,
    );
  },
  remove(e) {
    const id = e.currentTarget.dataset.id;
    return this.changeLine(id, 0);
  },
  openShop(e) {
    const merchantId =
      e.currentTarget.dataset.merchantId || e.currentTarget.dataset.id;
    if (!merchantId) return;
    ui.go("/pages/shop/index?merchantId=" + encodeURIComponent(merchantId));
  },
  openDetail(e) {
    const id = e.currentTarget.dataset.id;
    const found = this.findContext(id);
    if (!id || (found && !found.line.openable)) return;
    ui.go("/pages/detail/index?id=" + encodeURIComponent(id));
  },
  goBrowse() {
    ui.go("/pages/wholesale/index");
  },
  checkout(e) {
    const merchantId = e.currentTarget.dataset.id;
    const group = this.data.groups.find((x) => x.merchantId === merchantId);
    if (!group) return;
    if (!group.canCheckout) {
      this.setData({
        error: group.checkoutHint || "当前店铺商品暂不满足结算条件",
        errorRef: "",
      });
      return;
    }
    const selections = group.lines
      .filter((x) => x.selected && x.openable && x.statusCode === "OK")
      .map((x) => ({
        listingId: x.listingId,
        quantity: x.quantity,
        quotationId: "",
      }));
    if (!selections.length) {
      this.setData({
        error: group.checkoutHint || "当前没有可结算的有效商品",
        errorRef: "",
      });
      return;
    }
    wx.setStorageSync("market.checkout.fromCart", true);
    wx.setStorageSync("market.checkout.selections", selections);
    ui.go("/pages/checkout/index");
  },
  onShareAppMessage() {
    return buildCartSharePayload(this.data.groups);
  },
});
