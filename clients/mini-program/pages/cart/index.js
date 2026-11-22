const ui = require("../../utils/ui");
const { api, run } = ui;

function formatMixed(p) {
  if (p.unitConflict) {
    return {
      id: p.mixedGroupId,
      satisfied: false,
      text: "混批组内商品计量单位不一致，无法合并累计",
    };
  }
  if (p.thresholdType === "QUANTITY") {
    const unit = p.quantityUnit || "件";
    return {
      id: p.mixedGroupId,
      satisfied: !!p.satisfied,
      text: p.satisfied
        ? "已达混批门槛（已选 " +
          p.current +
          "/" +
          p.minimum +
          unit +
          "）" +
          (p.waiveSkuMinimum ? " · 已豁免单规格起批量" : "")
        : "混批门槛：满 " +
          p.minimum +
          unit +
          " 起订，当前已选 " +
          p.current +
          unit +
          "，还差 " +
          p.shortfall +
          unit,
    };
  }
  return {
    id: p.mixedGroupId,
    satisfied: !!p.satisfied,
    text: p.satisfied
      ? "已达混批门槛（已选 ¥" +
        ui.money(p.current) +
        " / 满 ¥" +
        ui.money(p.minimum) +
        "）" +
        (p.waiveSkuMinimum ? " · 已豁免单规格起批量" : "")
      : "混批门槛：满 ¥" +
        ui.money(p.minimum) +
        " 起订，还差 ¥" +
        ui.money(p.shortfall),
  };
}

function decorateGroup(group) {
  const mixedList = (group.mixedProgress || []).map(formatMixed);
  const waiveSkuMinimum = (group.mixedProgress || []).some(
    (p) => p.satisfied && p.waiveSkuMinimum,
  );
  const lines = (group.lines || []).map((line) => {
    const statusCode = line.statusCode || "OK";
    const unit = line.unit || "件";
    const minQty = waiveSkuMinimum
      ? line.purchaseStep || 1
      : line.minOrderQty || 1;
    const stepQty = line.purchaseStep || 1;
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
          (stepQty > 1 ? " · 步长" + stepQty + unit : "") +
          (line.available !== undefined ? " · 库存" + line.available + unit : "")
        : "",
      statusCode,
      statusText: ui.label("cartStatus", statusCode),
      canMinus: line.quantity > minQty,
      canPlus:
        line.available === undefined ||
        line.available === null ||
        line.quantity + stepQty <= line.available,
      openable: statusCode !== "UNPUBLISHED",
    });
  });
  let checkoutHint = "";
  if (!group.canCheckout) {
    if (!group.selectedCount) {
      checkoutHint = "请勾选本店铺要结算的商品";
    } else {
      const problem = lines.find((l) => l.selected && l.statusText);
      checkoutHint =
        (problem && problem.statusText) || "请先调整不满足条件的商品后再结算";
    }
  }
  return {
    merchantId: group.merchantId,
    merchantName: group.merchantName || group.merchantId,
    sellerType: group.sellerType || "",
    merchantActive: group.merchantActive !== false,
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
      this.setData({ error: "商品标识缺失，请刷新进货车后重试", errorRef: "" });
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
        this.setData({ cart: nextCart });
      } catch (e) {
        if (e && e.code === "VERSION_CONFLICT") conflict = true;
        throw e;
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
        error: "请输入有效的整数数量（输入 0 可移除商品）",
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
    wx.setStorageSync("market.checkout.selections", selections);
    ui.go("/pages/checkout/index");
  },
});
