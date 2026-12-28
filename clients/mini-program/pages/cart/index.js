const api = require("../../utils/api");
const ui = require("../../utils/ui");
const routes = require("../../utils/routes");
const cartBadge = require("../../utils/cartBadge");
const { buildCartSharePayload } = require("../../utils/shareCard");
const { stepQuantity } = require("../../utils/catalog");
const {
  CHECKOUT_SELECTIONS_KEY,
  CHECKOUT_FROM_CART_KEY,
} = require("../../utils/checkoutContext");

const INVALID_STATUS_CODES = new Set([
  "UNPUBLISHED",
  "MERCHANT_INACTIVE",
  "SCENE_NOT_ENABLED",
  "SELLER_TYPE_NOT_ENABLED",
  "CATEGORY_NOT_ALLOWED",
  "SUPPLIER_DISABLED",
]);

function decorateMixedBanner(progressList) {
  const list = Array.isArray(progressList) ? progressList : [];
  if (!list.length) return [];
  return list.map((p) => {
    const isAmount = p.thresholdType === "AMOUNT";
    const minimum = Number(p.minimum || 0);
    const current = Number(p.current || 0);
    const shortfall = Math.max(0, Number(p.shortfall || 0));
    const percent =
      minimum > 0 ? Math.min(100, Math.max(4, Math.floor((current * 100) / minimum))) : 100;
    const unit = p.quantityUnit || "件";
    const satisfied = Boolean(p.satisfied);
    let descText = "";
    if (p.unitConflict) {
      descText = "混批商品计价单位不一致，请分别按起订量采购";
    } else if (satisfied) {
      descText = p.skuMinimumWaived
        ? "已享跨款混批门槛，已自动免除单款起批量限制"
        : "已满足店铺跨款混批门槛，可按阶梯价直接结算";
    } else if (isAmount) {
      descText =
        "再凑 ¥" +
        ui.money(shortfall) +
        (p.waiveSkuMinimum ? " 享混批豁免单款起批量" : " 享跨款混批结算");
    } else {
      descText =
        "再凑 " +
        shortfall +
        unit +
        (p.waiveSkuMinimum ? " 享混批豁免单款起批量" : " 享跨款混批结算");
    }
    const minText = isAmount ? "¥" + ui.money(minimum) : minimum + unit;
    const curText = isAmount ? "¥" + ui.money(current) : current + unit;
    return Object.assign({}, p, {
      percent,
      satisfied,
      minText,
      curText,
      descText,
    });
  });
}

function buildCartViewState(cart) {
  const rawGroups = (cart && Array.isArray(cart.merchantGroups) && cart.merchantGroups) || [];
  const validGroups = [];
  const invalidLines = [];
  let totalSelectedCount = 0;
  let totalSelectedGoodsCents = 0;
  let totalValidLineCount = 0;
  let totalLineCount = 0;
  let selectedMerchantIds = [];
  let primaryMixedBanner = null;
  let canSubmitCheckout = false;
  let checkoutBlockedHint = "";

  for (const g of rawGroups) {
    if (!g) continue;
    const rawLines = Array.isArray(g.lines) ? g.lines : [];
    const activeLines = [];
    const displayLines = [];
    for (const line of rawLines) {
      if (!line || !line.listingId) continue;
      totalLineCount += 1;
      const statusCode = String(line.statusCode || "OK");
      const isSoldOut =
        statusCode === "OUT_OF_STOCK" ||
        (line.available !== undefined && line.available !== null && Number(line.available) <= 0);
      const isInvalid =
        !g.merchantActive ||
        INVALID_STATUS_CODES.has(statusCode) ||
        (isSoldOut && Number(line.available || 0) <= 0);
      const fallbackThumb = "/assets/flagship/prod-box.png";
      const thumb =
        ui.mediaUrl(line.listingId, line.firstImage) ||
        routes.resolveFallbackProductImage(
          { title: line.title, category: line.skuCode },
          "WHOLESALE",
        );
      const unitPriceCents = Number(line.unitPriceCents || 0);
      const subtotalCents =
        line.lineSubtotalCents !== undefined && line.lineSubtotalCents !== null
          ? Number(line.lineSubtotalCents)
          : unitPriceCents * Number(line.quantity || 0);
      const minQty = Math.max(1, Number(line.minOrderQty || 1));
      const stepQty = Math.max(1, Number(line.purchaseStep || 1));
      const lineWaived = Boolean(line.waiveSkuMinimum);
      const lineMinQty = lineWaived ? stepQty : minQty;
      const available =
        line.available !== undefined && line.available !== null ? Number(line.available) : null;
      const statusText = statusCode && statusCode !== "OK" ? ui.label("cartStatus", statusCode) : "";
      const lowStock = available !== null && available > 0 && available <= Math.max(10, minQty * 2);
      const specText = ui.specText(line.specs);
      const priceParts = ui.priceParts(unitPriceCents);
      const subtotalParts = ui.priceParts(subtotalCents);
      const canMinus = Number(line.quantity || 0) > lineMinQty;
      const decorated = Object.assign({}, line, {
        merchantId: g.merchantId || line.merchantId || "",
        merchantName: g.merchantName || "",
        thumb,
        fallbackThumb,
        specText,
        unitText: line.unit || "件",
        minQty,
        lineWaived,
        lineMinQty,
        stepQty,
        available,
        lowStock,
        statusCode,
        statusText,
        isInvalid,
        openable: !INVALID_STATUS_CODES.has(statusCode),
        unitPriceCents,
        subtotalCents,
        unitPriceText: priceParts.text,
        subtotalText: subtotalParts.text,
        subtotalInt: subtotalParts.int,
        subtotalDec: subtotalParts.dec,
        tierBadgeText:
          line.matchedTierThreshold && Number(line.matchedTierThreshold) > 1
            ? "≥" + line.matchedTierThreshold + (line.unit || "件") + " 阶梯价"
            : minQty + (line.unit || "件") + "起批",
        canMinus,
        qtyMinusDisabled: !canMinus,
      });

      displayLines.push(decorated);
      if (isInvalid) {
        invalidLines.push(decorated);
      } else {
        activeLines.push(decorated);
        totalValidLineCount += 1;
        if (decorated.selected) {
          totalSelectedCount += 1;
          if (!selectedMerchantIds.includes(g.merchantId)) {
            selectedMerchantIds.push(g.merchantId);
          }
        }
      }
    }
    if (!activeLines.length) continue;

    const mixedProgress = decorateMixedBanner(g.mixedProgress);
    if (!primaryMixedBanner && mixedProgress.length > 0) {
      primaryMixedBanner = Object.assign(
        { merchantName: g.merchantName || "", merchantId: g.merchantId || "" },
        mixedProgress[0],
      );
    }
    const groupSelectedCount = activeLines.filter((l) => l.selected).length;
    const allSelected = groupSelectedCount > 0 && groupSelectedCount === activeLines.length;
    const serverSelectedGoodsCents = Number(g.selectedGoodsCents || 0);
    if (groupSelectedCount > 0) {
      totalSelectedGoodsCents += serverSelectedGoodsCents;
    }
    const firstValidBlocking = activeLines.find(
      (l) => l.selected && l.statusCode && l.statusCode !== "OK",
    );
    const checkoutHint = firstValidBlocking
      ? ui.label("cartStatus", firstValidBlocking.statusCode)
      : "";
    validGroups.push({
      merchantId: g.merchantId || "",
      merchantName: g.merchantName || "聚方自营仓",
      sellerType: g.sellerType || "",
      merchantActive: g.merchantActive !== false,
      lines: activeLines,
      mixedProgress,
      selectedCount: groupSelectedCount,
      allSelected,
      selectedGoodsCents: serverSelectedGoodsCents,
      selectedGoodsText: ui.money(serverSelectedGoodsCents),
      canCheckout: Boolean(g.canCheckout),
      checkoutHint,
    });
  }

  const selectedGroups = validGroups.filter((g) => g.selectedCount > 0);
  const allChecked =
    totalValidLineCount > 0 && totalSelectedCount === totalValidLineCount;
  let canOpenSplitCheckout = false;
  if (totalSelectedCount === 0) {
    checkoutBlockedHint = "请先勾选要结算的商品";
  } else if (selectedMerchantIds.length > 1) {
    const hasCheckoutable = selectedGroups.some((g) => g.canCheckout);
    if (hasCheckoutable) {
      canSubmitCheckout = true;
      canOpenSplitCheckout = true;
      checkoutBlockedHint = "已选多个发货批次，点击去结算可分批提交";
    } else {
      checkoutBlockedHint = "所选批次暂未满足起订量/混批门槛或库存不足";
    }
  } else {
    const targetGroup = validGroups.find((g) => g.merchantId === selectedMerchantIds[0]);
    if (targetGroup && !targetGroup.canCheckout) {
      checkoutBlockedHint = "所选商品暂未满足起订量/混批门槛或库存不足";
    } else if (targetGroup) {
      canSubmitCheckout = true;
    }
  }

  const totalParts = ui.priceParts(totalSelectedGoodsCents);
  return {
    cartVersion: Number((cart && cart.version) || 0),
    groups: validGroups,
    invalidLines,
    primaryMixedBanner,
    totalLineCount,
    totalValidLineCount,
    selectedCount: totalSelectedCount,
    selectedGoodsCents: totalSelectedGoodsCents,
    selectedGoodsText: totalParts.text,
    selectedGoodsInt: totalParts.int,
    selectedGoodsDec: totalParts.dec,
    allChecked,
    canSubmitCheckout,
    canOpenSplitCheckout,
    checkoutBlockedHint,
    singleMerchantSelected: selectedMerchantIds.length === 1,
    splitCheckoutGroups: selectedMerchantIds.length > 1 ? selectedGroups : [],
    splitCheckoutOpen: false,
    hasMixedBanner: Boolean(primaryMixedBanner),
    isEmpty: validGroups.length === 0 && invalidLines.length === 0,
  };
}

Page({
  data: {
    loggedIn: false,
    loading: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    cartVersion: 0,
    groups: [],
    invalidLines: [],
    primaryMixedBanner: null,
    hasMixedBanner: false,
    totalLineCount: 0,
    totalValidLineCount: 0,
    selectedCount: 0,
    selectedGoodsCents: 0,
    selectedGoodsText: "0.00",
    selectedGoodsInt: "0",
    selectedGoodsDec: ".00",
    allChecked: false,
    canSubmitCheckout: false,
    canOpenSplitCheckout: false,
    checkoutBlockedHint: "",
    singleMerchantSelected: false,
    splitCheckoutOpen: false,
    splitCheckoutGroups: [],
    isEmpty: true,
    deleteMode: false,
  },

  onShow() {
    const s = ui.api.session();
    if (!s) {
      cartBadge.syncCartBadge(0);
      this.setData({
        loggedIn: false,
        loading: false,
        error: "",
        groups: [],
        invalidLines: [],
        primaryMixedBanner: null,
        hasMixedBanner: false,
        selectedCount: 0,
        selectedGoodsCents: 0,
        selectedGoodsText: "0.00",
        selectedGoodsInt: "0",
        selectedGoodsDec: ".00",
        allChecked: false,
        canSubmitCheckout: false,
        canOpenSplitCheckout: false,
        splitCheckoutOpen: false,
        splitCheckoutGroups: [],
        isEmpty: true,
      });
      return;
    }
    this.loadCart();
  },

  onPullDownRefresh() {
    this.loadCart().finally(() => {
      if (typeof wx.stopPullDownRefresh === "function") {
        wx.stopPullDownRefresh();
      }
    });
  },

  load() {
    return this.loadCart();
  },

  async loadCart() {
    this.setData({ loggedIn: true, loading: !this.data.groups.length, error: "", authState: "" });
    try {
      const cart = await ui.api.request("/api/cart");
      cartBadge.syncCartBadge(cart);
      this.setData(Object.assign({ loading: false, error: "" }, buildCartViewState(cart)));
    } catch (e) {
      const loginReq = Boolean(e && e.loginRequired);
      this.setData({
        loading: false,
        loggedIn: !loginReq,
        error: loginReq ? "" : (e && e.message) || "购物车加载失败，请稍后重试",
        errorRef: (e && e.ref) || "",
        authState: loginReq ? "LOGIN_REQUIRED" : "",
      });
    }
  },

  goLogin() {
    ui.go(routes.ROUTES.LOGIN + "?redirect=" + encodeURIComponent(routes.ROUTES.CART));
  },

  goHome() {
    ui.go(routes.ROUTES.HOME);
  },

  goShop(e) {
    const merchantId = e.currentTarget.dataset.merchantId || "";
    if (!merchantId) return;
    ui.go(routes.ROUTES.SHOP + "?merchantId=" + encodeURIComponent(merchantId));
  },

  openDetail(e) {
    const id = e.currentTarget.dataset.id || "";
    if (!id) return;
    ui.go(routes.ROUTES.DETAIL + "?id=" + encodeURIComponent(id));
  },

  onLineImgError(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id;
    if (!id) return;
    const defaultFallback = "/assets/flagship/prod-box.png";
    const groups = (this.data.groups || []).map((g) => ({
      ...g,
      lines: (g.lines || []).map((ln) =>
        ln.listingId === id && ln.thumb !== (ln.fallbackThumb || defaultFallback)
          ? Object.assign({}, ln, { thumb: ln.fallbackThumb || defaultFallback })
          : ln,
      ),
    }));
    const invalidLines = (this.data.invalidLines || []).map((ln) =>
      ln.listingId === id && ln.thumb !== (ln.fallbackThumb || defaultFallback)
        ? Object.assign({}, ln, { thumb: ln.fallbackThumb || defaultFallback })
        : ln,
    );
    this.setData({ groups, invalidLines });
  },

  findLineById(listingId) {
    for (const g of this.data.groups || []) {
      const hit = (g.lines || []).find((l) => l.listingId === listingId);
      if (hit) return hit;
    }
    return (this.data.invalidLines || []).find((l) => l.listingId === listingId) || null;
  },

  async hydrateCartView(nextCart) {
    let viewCart = nextCart;
    // cart.change / cart.batchChange 返回 CartResponseDTO（不含 merchantGroups 富视图），需补拉一次 /api/cart 避免列表被清空
    if (!viewCart || !Array.isArray(viewCart.merchantGroups)) {
      viewCart = await ui.api.request("/api/cart");
    }
    if (viewCart) {
      cartBadge.syncCartBadge(viewCart);
      this.setData(buildCartViewState(viewCart));
    }
    return viewCart;
  },

  async applyCartChange(listingId, quantity, selected) {
    return ui.run(this, async () => {
      const nextCart = await ui.api.command("cart.change", {
        listingId,
        quantity,
        expectedVersion: this.data.cartVersion,
        selected,
      });
      await this.hydrateCartView(nextCart);
    });
  },

  toggleLineSelect(e) {
    const id = e.currentTarget.dataset.id || "";
    const line = this.findLineById(id);
    if (!line || line.isInvalid) return;
    this.applyCartChange(id, line.quantity, !line.selected);
  },

  toggleGroupSelect(e) {
    const merchantId = e.currentTarget.dataset.merchantId || "";
    const group = (this.data.groups || []).find((g) => g.merchantId === merchantId);
    if (!group || !group.lines.length) return;
    const nextSelected = !group.allSelected;
    const targets = group.lines.filter((line) => Boolean(line.selected) !== nextSelected);
    if (!targets.length) return;
    return ui.run(this, async () => {
      const latest = await api.command("cart.batchChange", {
        expectedVersion: this.data.cartVersion,
        items: targets.map((line) => ({
          listingId: line.listingId,
          quantity: line.quantity,
          selected: nextSelected,
        })),
      });
      if (latest) {
        await this.hydrateCartView(latest);
      }
    });
  },

  toggleAllSelect() {
    const groups = this.data.groups || [];
    if (!groups.length) return;
    const nextSelected = !this.data.allChecked;
    const items = [];
    for (const g of groups) {
      for (const line of g.lines || []) {
        if (Boolean(line.selected) === nextSelected) continue;
        items.push({
          listingId: line.listingId,
          quantity: line.quantity,
          selected: nextSelected,
        });
      }
    }
    if (!items.length) return;
    return ui.run(this, async () => {
      const latest = await api.command("cart.batchChange", {
        expectedVersion: this.data.cartVersion,
        items,
      });
      if (latest) {
        await this.hydrateCartView(latest);
      }
    });
  },

  step(e) {
    const id = e.currentTarget.dataset.id || "";
    const delta = Number(e.currentTarget.dataset.delta || 0);
    return this.stepLineQty({
      currentTarget: { dataset: { id, dir: delta } },
    });
  },

  stepLineQty(e) {
    const id = e.currentTarget.dataset.id || "";
    const dir = Number(e.currentTarget.dataset.dir || 0);
    const line = this.findLineById(id);
    if (!line || !dir) return;
    const effectiveMin = line.lineMinQty || (line.waiveSkuMinimum ? line.stepQty : line.minQty);
    const nextQty = stepQuantity(
      line.quantity,
      dir,
      effectiveMin,
      line.stepQty,
      line.available,
    );
    if (nextQty === line.quantity) {
      if (dir > 0 && line.available !== null && nextQty >= line.available) {
        wx.showToast({ title: "已达最大可售库存", icon: "none" });
      } else if (dir < 0) {
        wx.showToast({ title: "最小起订量为 " + effectiveMin + line.unitText, icon: "none" });
      }
      return;
    }
    return this.applyCartChange(id, nextQty, line.selected);
  },

  removeLine(e) {
    const id = e.currentTarget.dataset.id || "";
    if (!id) return;
    wx.showModal({
      title: "移除商品",
      content: "确定将该商品从购物车移除吗？",
      confirmText: "移除",
      confirmColor: "#E1251B",
      success: (res) => {
        if (res && res.confirm) {
          this.applyCartChange(id, 0, false);
        }
      },
    });
  },

  clearInvalidLines() {
    const invalid = this.data.invalidLines || [];
    if (!invalid.length) return;
    wx.showModal({
      title: "清理失效商品",
      content: "确定一键移除 " + invalid.length + " 件失效或售罄商品吗？",
      confirmText: "确认清理",
      confirmColor: "#F35B14",
      success: (res) => {
        if (!res || !res.confirm) return;
        ui.run(this, async () => {
          const latest = await api.command("cart.batchChange", {
            expectedVersion: this.data.cartVersion,
            items: invalid.map((line) => ({
              listingId: line.listingId,
              quantity: 0,
              selected: false,
            })),
          });
          if (latest) {
            await this.hydrateCartView(latest);
            wx.showToast({ title: "已清理失效商品", icon: "success" });
          }
        });
      },
    });
  },

  collectSelectedSelections() {
    const selections = [];
    for (const g of this.data.groups || []) {
      for (const line of g.lines || []) {
        if (line && line.selected && !line.isInvalid) {
          selections.push({
            listingId: line.listingId,
            quantity: Number(line.quantity),
          });
        }
      }
    }
    return selections;
  },

  goApprovalSheet() {
    if (!api.requireLogin(routes.ROUTES.CART)) return;
    const selections = this.collectSelectedSelections();
    if (!selections.length) {
      wx.showToast({ title: "请先勾选要生成报批单的商品", icon: "none" });
      return;
    }
    if (!this.data.singleMerchantSelected) {
      wx.showToast({ title: "报批单仅支持同一商家商品", icon: "none" });
      return;
    }
    ui.go(
      routes.ROUTES.APPROVAL +
        "?selections=" +
        encodeURIComponent(JSON.stringify(selections)),
    );
  },

  checkout(e) {
    const merchantId =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || "";
    const group = (this.data.groups || []).find((g) => g.merchantId === merchantId);
    if (!group) return;
    const selections = (group.lines || [])
      .filter((l) => l && l.selected && !l.isInvalid && !INVALID_STATUS_CODES.has(l.statusCode))
      .map((l) => ({
        listingId: l.listingId,
        quantity: Number(l.quantity),
        quotationId: l.quotationId || "",
      }));
    if (!selections.length) return;
    wx.setStorageSync(CHECKOUT_FROM_CART_KEY, true);
    wx.setStorageSync(CHECKOUT_SELECTIONS_KEY, selections);
    ui.go("/pages/checkout/index");
  },

  getSelectedMerchantGroups() {
    return (this.data.groups || []).filter((g) => {
      if (!g) return false;
      if (typeof g.selectedCount === "number") return g.selectedCount > 0;
      return (g.lines || []).some((l) => l && l.selected && !l.isInvalid);
    });
  },

  onSplitCheckoutVisibleChange(e) {
    const visible = Boolean(e && e.detail && e.detail.visible);
    if (!visible) {
      this.setData({ splitCheckoutOpen: false });
    }
  },

  closeSplitCheckout() {
    this.setData({ splitCheckoutOpen: false });
  },

  onCheckoutSingleGroup(e) {
    if (!api.requireLogin(routes.ROUTES.CART)) return;
    const merchantId =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.merchantId) ||
      "";
    const group = (this.data.groups || []).find((g) => g.merchantId === merchantId);
    if (!group) return;
    if (!group.canCheckout) {
      wx.showToast({
        title: group.checkoutHint || "该批次暂不满足结算条件",
        icon: "none",
      });
      return;
    }
    const selections = (group.lines || [])
      .filter((l) => l && l.selected && !l.isInvalid && !INVALID_STATUS_CODES.has(l.statusCode))
      .map((l) => ({
        listingId: l.listingId,
        quantity: Number(l.quantity),
        quotationId: l.quotationId || "",
      }));
    if (!selections.length) {
      wx.showToast({ title: "该批次暂无可结算商品", icon: "none" });
      return;
    }
    wx.setStorageSync(CHECKOUT_SELECTIONS_KEY, selections);
    wx.setStorageSync(CHECKOUT_FROM_CART_KEY, true);
    this.setData({ splitCheckoutOpen: false });
    ui.go(routes.ROUTES.CHECKOUT);
  },

  goCheckout() {
    if (!api.requireLogin(routes.ROUTES.CART)) return;
    const selections = this.collectSelectedSelections();
    if (!selections.length) {
      wx.showToast({ title: "请先勾选需要结算的商品", icon: "none" });
      return;
    }
    const selectedGroups = this.getSelectedMerchantGroups();
    if (selectedGroups.length > 1) {
      if (!selectedGroups.some((g) => g.canCheckout)) {
        wx.showToast({
          title: this.data.checkoutBlockedHint || "所选批次暂不满足结算条件",
          icon: "none",
        });
        return;
      }
      this.setData({
        splitCheckoutOpen: true,
        splitCheckoutGroups: selectedGroups,
      });
      return;
    }
    if (!this.data.canSubmitCheckout) {
      wx.showToast({
        title: this.data.checkoutBlockedHint || "暂不满足结算条件",
        icon: "none",
      });
      return;
    }
    wx.setStorageSync(CHECKOUT_SELECTIONS_KEY, selections);
    wx.setStorageSync(CHECKOUT_FROM_CART_KEY, true);
    ui.go(routes.ROUTES.CHECKOUT);
  },

  noop() {},

  onShareAppMessage() {
    return buildCartSharePayload(this.data.groups || []);
  },
});
