const ui = require("../../utils/ui");
const { api, run } = ui;

function formatMixed(p) {
  if (p.unitConflict) {
    return {
      id: p.mixedGroupId,
      satisfied: false,
      text: "商品单位不同，暂不支持混批",
    };
  }
  const waived =
    p.skuMinimumWaived !== undefined
      ? !!p.skuMinimumWaived
      : !!(p.satisfied && p.waiveSkuMinimum);
  if (p.thresholdType === "QUANTITY") {
    const unit = p.quantityUnit || "件";
    return {
      id: p.mixedGroupId,
      satisfied: !!p.satisfied,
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

function computeQuickFix(line, minQty, stepQty, unit) {
  const code = line.statusCode || "OK";
  const avail = line.available;
  if (code === "BELOW_MINIMUM") {
    const target = line.minOrderQty || minQty || 1;
    if (avail === undefined || avail === null || avail >= target) {
      return { fixQty: target, fixLabel: "调整至 " + target + unit };
    }
  }
  if (code === "INVALID_PURCHASE_STEP") {
    const target = ui.stepQuantity(line.quantity, 1, minQty, stepQty, avail);
    if (target > 0 && target !== line.quantity) {
      return { fixQty: target, fixLabel: "调整至 " + target + unit };
    }
  }
  if (code === "OUT_OF_STOCK" && avail !== undefined && avail >= minQty) {
    const target = minQty + Math.floor((avail - minQty) / stepQty) * stepQty;
    if (target > 0 && target !== line.quantity) {
      return { fixQty: target, fixLabel: "改为最大 " + target + unit };
    }
  }
  return { fixQty: 0, fixLabel: "" };
}

function decorateGroup(group) {
  const mixedList = (group.mixedProgress || []).map(formatMixed);
  const waiveSkuMinimum = (group.mixedProgress || []).some((p) =>
    p.skuMinimumWaived !== undefined
      ? !!p.skuMinimumWaived
      : !!(p.satisfied && p.waiveSkuMinimum),
  );
  const lines = (group.lines || []).map((line) => {
    const statusCode = line.statusCode || "OK";
    const unit = line.unit || "件";
    const lineWaived = Boolean(
      line.selected &&
        line.mixedGroupId &&
        (group.mixedProgress || []).some(
          (p) =>
            p.mixedGroupId === line.mixedGroupId &&
            (p.skuMinimumWaived !== undefined
              ? !!p.skuMinimumWaived
              : !!(p.satisfied && p.waiveSkuMinimum)),
        ),
    );
    const minQty = lineWaived
      ? line.purchaseStep || 1
      : line.minOrderQty || 1;
    const stepQty = line.purchaseStep || 1;
    const fix = computeQuickFix(line, minQty, stepQty, unit);
    return Object.assign({}, line, {
      listingId: line.listingId,
      title: line.title || "已失效商品",
      specSummary: ui.specText(line.specs),
      unit,
      selected: !!line.selected,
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
      canPlus:
        line.available === undefined ||
        line.available === null ||
        line.quantity + stepQty <= line.available,
      openable: ![
        "UNPUBLISHED",
        "MERCHANT_INACTIVE",
        "SCENE_NOT_ENABLED",
        "SELLER_TYPE_NOT_ENABLED",
        "CATEGORY_NOT_ALLOWED",
        "SUPPLIER_DISABLED",
      ].includes(statusCode),
    });
  });
  const allSelected = lines.length > 0 && lines.every((l) => l.selected);
  let checkoutHint = "";
  if (!group.canCheckout && group.selectedCount > 0) {
    if (group.selectedCount > 50) {
      checkoutHint = "单笔订单最多支持结算 50 款商品，请分批结算";
    } else {
      const problem = lines.find((l) => l.selected && l.statusText);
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
    selectedCount: group.selectedCount || 0,
    selectedGoodsText: ui.money(group.selectedGoodsCents || 0),
    canCheckout: !!group.canCheckout,
    checkoutHint,
  };
}

Page({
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
    const targets = group.lines.filter((l) => l.selected !== nextSelected);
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
    const { group, line } = found;
    const minQty = group.waiveSkuMinimum
      ? line.purchaseStep || 1
      : line.minOrderQty || 1;
    const nextQty = ui.stepQuantity(
      line.quantity,
      delta,
      minQty,
      line.purchaseStep || 1,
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
      .filter((x) => x.selected)
      .map((x) => ({
        listingId: x.listingId,
        quantity: x.quantity,
        quotationId: "",
      }));
    wx.setStorageSync("market.checkout.fromCart", true);
    wx.setStorageSync("market.checkout.selections", selections);
    ui.go("/pages/checkout/index");
  },
});
