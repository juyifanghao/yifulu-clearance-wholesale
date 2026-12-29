const api = require("../../../../utils/api");
const ui = require("../../../../utils/ui");
const routes = require("../../../../utils/routes");

function decorateSheet(raw) {
  if (!raw || typeof raw !== "object") return null;
  const lines = (Array.isArray(raw.lines) ? raw.lines : []).map((ln) => ({
    listingId: ln.listingId || "",
    title: ln.title || "采购商品",
    skuCode: ln.skuCode || "",
    unit: ln.unit || "件",
    quantity: Number(ln.quantity || 0),
    unitPriceText: ui.money(ln.unitPriceCents || 0),
    lineGoodsText: ui.money(ln.lineGoodsCents || 0),
    lineSavedCents: Number(ln.lineSavedCents || 0),
    lineSavedText: ui.money(ln.lineSavedCents || 0),
  }));
  const payableParts = ui.priceParts(raw.payableCents || 0);
  return {
    sheetNo: raw.sheetNo || "",
    supplierLegalName: raw.supplierLegalName || "",
    buyerOrgName: raw.buyerOrgName || "",
    generatedText: ui.timeText(raw.generatedAt, true),
    deliveryMethod: raw.deliveryMethod || "SHIP",
    deliveryText: raw.deliveryMethod === "PICKUP" ? "自营仓自提（免运费）" : "物流配送",
    lines,
    goodsText: ui.money(raw.goodsCents || 0),
    discountCents: Number(raw.discountCents || 0),
    discountText: ui.money(raw.discountCents || 0),
    freightText: ui.money(raw.freightCents || 0),
    payableCents: Number(raw.payableCents || 0),
    payableText: payableParts.text,
    payableInt: payableParts.int,
    payableDec: payableParts.dec,
    tierSavedCents: Number(raw.tierSavedCents || 0),
    tierSavedText: ui.money(raw.tierSavedCents || 0),
    taxRatePercent: Number(raw.taxRatePercent || 13),
    exTaxText: ui.money(raw.exTaxCents || 0),
    taxText: ui.money(raw.taxCents || 0),
    mixedBatchNote: raw.mixedBatchNote || "",
    copySummaryText: raw.copySummaryText || "",
  };
}

Page({
  _unloaded: false,
  _orgDebounceTimer: null,
  _sheetSeq: 0,

  data: {
    loggedIn: false,
    loading: false,
    busy: false,
    error: "",
    selections: [],
    deliveryMethod: "SHIP",
    buyerOrgName: "",
    sheet: null,
  },

  onLoad(options) {
    this._unloaded = false;
    this._orgDebounceTimer = null;
    this._sheetSeq = 0;
    if (!api.session()) {
      this.setData({ loggedIn: false });
      return;
    }
    this.setData({ loggedIn: true });
    let selections = [];
    if (options && options.selections) {
      try {
        const parsed = JSON.parse(decodeURIComponent(options.selections));
        if (Array.isArray(parsed)) {
          selections = parsed.filter((s) => s && s.listingId && Number(s.quantity) > 0);
        }
      } catch (ignored) {}
    }
    if (selections.length) {
      this.setData({ selections });
      this.loadSheet();
    } else {
      this.loadFromCart();
    }
  },

  onHide() {
    if (this._orgDebounceTimer) {
      clearTimeout(this._orgDebounceTimer);
      this._orgDebounceTimer = null;
    }
  },

  onUnload() {
    this._unloaded = true;
    if (this._orgDebounceTimer) {
      clearTimeout(this._orgDebounceTimer);
      this._orgDebounceTimer = null;
    }
  },

  async loadFromCart() {
    this.setData({ loading: true, error: "" });
    try {
      const cart = await api.request("/api/cart");
      const selections = [];
      for (const g of (cart && cart.merchantGroups) || []) {
        for (const ln of (g && g.lines) || []) {
          if (ln && ln.selected && ln.purchasable) {
            selections.push({
              listingId: ln.listingId,
              quantity: Number(ln.quantity),
            });
          }
        }
      }
      if (!selections.length) {
        this.setData({
          loading: false,
          error: "购物车暂无已勾选商品，请先勾选后再生成报批单",
        });
        return;
      }
      this.setData({ selections });
      await this.loadSheet();
    } catch (e) {
      this.setData({
        loading: false,
        error: (e && e.message) || "加载购物车失败",
      });
    }
  },

  async loadSheet(options) {
    const selections = this.data.selections || [];
    if (!selections.length) return;
    const silent = Boolean(options && options.silent);
    const seq = (this._sheetSeq || 0) + 1;
    this._sheetSeq = seq;
    if (!silent) {
      this.setData({ loading: true, error: "" });
    } else {
      this.setData({ error: "" });
    }
    try {
      const raw = await api.approvalSheet({
        selections: selections.map((s) => {
          const entry = { listingId: s.listingId, quantity: Number(s.quantity) };
          if (s.quotationId) entry.quotationId = s.quotationId;
          return entry;
        }),
        deliveryMethod: this.data.deliveryMethod,
        buyerOrgName: String(this.data.buyerOrgName || "").trim(),
      });
      if (this._unloaded || seq !== this._sheetSeq) return;
      this.setData({
        loading: false,
        sheet: decorateSheet(raw),
      });
    } catch (e) {
      if (this._unloaded || seq !== this._sheetSeq) return;
      this.setData({
        loading: false,
        error: (e && e.message) || "报批单生成失败，请返回购物车核对",
      });
    }
  },

  pickDeliveryMethod(e) {
    const method = e.currentTarget.dataset.method || "SHIP";
    if (method === this.data.deliveryMethod) return;
    if (this._orgDebounceTimer) {
      clearTimeout(this._orgDebounceTimer);
      this._orgDebounceTimer = null;
    }
    this.setData({ deliveryMethod: method });
    this.loadSheet({ silent: Boolean(this.data.sheet) });
  },

  onOrgNameInput(e) {
    const value = (e && e.detail && e.detail.value) || "";
    const patch = { buyerOrgName: value };
    if (this.data.sheet) {
      patch.sheet = Object.assign({}, this.data.sheet, {
        buyerOrgName: String(value).trim(),
      });
    }
    this.setData(patch);
    if (this._orgDebounceTimer) {
      clearTimeout(this._orgDebounceTimer);
    }
    this._orgDebounceTimer = setTimeout(() => {
      this._orgDebounceTimer = null;
      if (!this._unloaded && this.data.selections && this.data.selections.length) {
        this.loadSheet({ silent: true });
      }
    }, 350);
  },

  copySummary() {
    const text = this.data.sheet && this.data.sheet.copySummaryText;
    if (!text) {
      wx.showToast({ title: "暂无可复制的报批摘要", icon: "none" });
      return;
    }
    ui.copyText(text, "已复制报批摘要，可粘贴给老板审批");
  },

  goCart() {
    ui.go(routes.ROUTES.CART);
  },

  goLogin() {
    ui.go(routes.ROUTES.LOGIN + "?redirect=" + encodeURIComponent(routes.ROUTES.APPROVAL));
  },

  onShareAppMessage() {
    const sheet = this.data.sheet;
    const selections = encodeURIComponent(JSON.stringify(this.data.selections || []));
    return {
      title: sheet
        ? "【采购预算报批单】含税总额 ¥" + sheet.payableText + " · 请批复"
        : "《企业采购预算报批单》预览",
      path: routes.ROUTES.APPROVAL + "?selections=" + selections,
    };
  },
});
