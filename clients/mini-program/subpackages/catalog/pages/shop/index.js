const ui = require("../../../../utils/ui");
const cartBadge = require("../../../../utils/cartBadge");
const { summarizeTaxPolicy } = require("../../../../utils/invoice");
const { buildShopSharePayload } = require("../../../../utils/shareCard");
const config = require("../../../../config");

const SCENE_TABS = [
  { key: "ALL", label: "全部好货" },
  { key: "WHOLESALE", label: "源头批发" },
  { key: "CLEARANCE", label: "企业清仓" },
];

function buildTaxText(shop) {
  const tp = shop && shop.taxPolicy;
  if (!tp) {
    return shop && shop.sellerType === "SELF_OPERATED"
      ? "支持开具 13% 增值税专票 / 普票"
      : "开票规则请联系自营客服确认";
  }
  const types = Array.isArray(tp.supportedInvoiceTypes)
    ? tp.supportedInvoiceTypes
    : Array.isArray(tp.invoiceTypes)
      ? tp.invoiceTypes
      : [];
  const hasSpecial = types.includes("SPECIAL");
  const hasNormal = types.includes("NORMAL");
  if (hasSpecial && hasNormal) return "支持 13% 增值税专票及电子普票";
  if (hasSpecial) return "支持开具 13% 增值税专票";
  if (hasNormal) return "支持开具增值税电子普票";
  return "支持合规票据对接（详询自营客服）";
}

function decorateShopItem(raw, names) {
  const d = ui.decorateListing(raw, names);
  const cover = d.thumb || ui.resolveFallbackProductImage(d, raw.scene);
  return Object.assign({}, d, {
    cover,
    image: cover,
    isClearance: raw.scene === "CLEARANCE",
    cornerText: raw.scene === "CLEARANCE" ? "企业清仓" : "源头直供",
  });
}

Page({
  data: {
    merchantId: "",
    loading: true,
    listLoading: false,
    loadingMore: false,
    error: "",
    shop: null,
    shopLogoSrc: "",
    shopCategories: [],
    taxText: "",
    taxPolicySummary: "",
    pickupPoints: [],
    sceneTabs: SCENE_TABS,
    activeScene: "ALL",
    items: [],
    cursor: "",
    loaded: false,
  },

  /** @type {Array<any>} */
  _rawItems: [],
  /** @type {Record<string, string>} */
  _names: {},
  /** @type {number} */
  _catalogSeq: 0,

  onLoad(options) {
    this._rawItems = [];
    this._names = {};
    this._catalogSeq = 0;
    const merchantId =
      options && options.merchantId
        ? decodeURIComponent(String(options.merchantId))
        : "";
    this.setData({ merchantId });
    if (!merchantId) {
      this.setData({ loading: false, error: "缺少店铺编号，请返回重新选择" });
      return;
    }
    this.bootstrap(merchantId);
  },

  onPullDownRefresh() {
    const id = this.data.merchantId;
    if (!id) {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
      return;
    }
    this.bootstrap(id, { forceRefresh: true }).finally(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },

  onReachBottom() {
    if (this.data.cursor && !this.data.loadingMore) {
      this.loadCatalog(this.data.cursor);
    }
  },

  onShareAppMessage() {
    const shop = Object.assign({}, this.data.shop || {}, {
      merchantId: this.data.merchantId,
      shopLogoSrc: this.data.shopLogoSrc,
    });
    return buildShopSharePayload(shop, { apiBase: config.apiBase });
  },

  /**
   * @param {string} merchantId
   * @param {{forceRefresh?: boolean}} [options]
   */
  async bootstrap(merchantId, options) {
    this.setData({ loading: true, error: "" });
    const reqOpts =
      options && options.forceRefresh ? { forceRefresh: true } : undefined;
    const catalogTask = this.loadCatalog("");
    try {
      const [shop, categories] = await Promise.all([
        ui.api.request("/api/shops/" + encodeURIComponent(merchantId)),
        ui.api.request("/api/categories", "GET", undefined, {}, reqOpts).catch(() => []),
      ]);
      const names = ui.categoryNames(Array.isArray(categories) ? categories : []);
      this._names = names;
      const shopCategories = ui.resolveShopCategories(
        shop && shop.categories,
        names,
      );
      const pickupPoints = ui.sortPickupPoints(
        (shop && Array.isArray(shop.pickupPoints) ? shop.pickupPoints : []).filter(
          (p) => p && p.enabled !== false,
        ),
      );
      const shopLogoSrc =
        shop && shop.logoRef
          ? ui.api.url("/api/shops/" + encodeURIComponent(merchantId) + "/logo")
          : "";
      const taxPolicySummary = shop && shop.taxPolicy ? summarizeTaxPolicy(shop.taxPolicy) : "";
      /** @type {Record<string, any>} */
      const patch = {
        shop: shop || null,
        shopCategories,
        pickupPoints,
        shopLogoSrc,
        taxText: taxPolicySummary || buildTaxText(shop),
        taxPolicySummary,
        loading: false,
      };
      if (Array.isArray(this._rawItems) && this._rawItems.length > 0) {
        this._rawItems = this._rawItems.map((it) =>
          Object.assign({}, it, {
            categoryText: ui.resolveCategoryText(it.category, this._names),
          }),
        );
        patch.items = this._rawItems;
      }
      this.setData(patch);
      if (shop && shop.shopName && typeof wx.setNavigationBarTitle === "function") {
        wx.setNavigationBarTitle({ title: shop.shopName });
      }
      await catalogTask;
    } catch (e) {
      this.setData({
        loading: false,
        error: (e && (e.message || e.errMsg)) || "店铺信息加载失败，请重试",
      });
    }
  },

  async loadCatalog(cursor) {
    const merchantId = this.data.merchantId;
    if (!merchantId) return;
    const isFirst = !cursor;
    const seq = (this._catalogSeq = (this._catalogSeq || 0) + 1);
    if (isFirst) {
      this.setData({ listLoading: true });
    } else {
      this.setData({ loadingMore: true });
    }
    try {
      const params = { merchantId };
      if (this.data.activeScene !== "ALL") {
        params.scene = this.data.activeScene;
      }
      if (cursor) params.cursor = cursor;
      const res = await ui.api.request("/api/catalog?" + ui.query(params));
      if (seq !== this._catalogSeq) return;
      const rows = ((res && res.items) || []).map((raw) =>
        decorateShopItem(raw, this._names || {}),
      );
      const prevRaw = Array.isArray(this._rawItems) ? this._rawItems : [];
      const rawItems = ui.routes.markMultiSpecItems(isFirst ? rows : prevRaw.concat(rows));
      this._rawItems = rawItems;
      /** @type {Record<string, any>} */
      const patch = {
        cursor: (res && res.nextCursor) || "",
        loaded: true,
        listLoading: false,
        loadingMore: false,
      };
      if (!isFirst && prevRaw.length > 0) {
        for (let i = 0; i < prevRaw.length; i += 1) {
          if (rawItems[i] && Boolean(rawItems[i].multiSpec) !== Boolean(prevRaw[i].multiSpec)) {
            patch["items[" + i + "].multiSpec"] = Boolean(rawItems[i].multiSpec);
          }
        }
        for (let i = prevRaw.length; i < rawItems.length; i += 1) {
          patch["items[" + i + "]"] = rawItems[i];
        }
      } else {
        patch.items = rawItems;
      }
      this.setData(patch);
    } catch (e) {
      if (seq !== this._catalogSeq) return;
      this.setData({
        listLoading: false,
        loadingMore: false,
        error: (e && (e.message || e.errMsg)) || "店铺商品加载失败",
      });
    }
  },

  pickScene(e) {
    const key =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key) ||
      "ALL";
    if (key === this.data.activeScene) return;
    this._rawItems = [];
    this.setData({ activeScene: key, items: [], cursor: "" });
    this.loadCatalog("");
  },

  onLogoError() {
    this.setData({ shopLogoSrc: "" });
  },

  callService() {
    const phone = this.data.shop && this.data.shop.servicePhone;
    if (!phone) {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "商家暂未配置客服电话", icon: "none" });
      }
      return;
    }
    if (typeof wx.makePhoneCall === "function") {
      wx.makePhoneCall({ phoneNumber: String(phone) });
    }
  },

  onCardOpen(e) {
    const id = (e && e.detail && e.detail.id) || "";
    if (!id) return;
    ui.go(ui.routes.ROUTES.DETAIL + "?id=" + encodeURIComponent(String(id)));
  },

  async onCardAdd(e) {
    const detail = (e && e.detail) || {};
    const id = detail.id || "";
    if (!id) return;
    const item = detail.item || (this.data.items || []).find((x) => x.id === id);
    if (!item) return;
    const multiSku = Boolean(
      (Array.isArray(item.siblingSkus) && item.siblingSkus.length > 1) ||
        item.multiSpec,
    );
    if (item.isClearance || item.soldOut || multiSku) {
      ui.go(ui.routes.ROUTES.DETAIL + "?id=" + encodeURIComponent(String(id)));
      return;
    }
    if (!ui.api.requireLogin()) return;
    const startX = Number(detail.x || 220);
    const startY = Number(detail.y || 420);
    try {
      const qty = Math.max(1, Number(item.minOrderQty) || 1);
      const res = await cartBadge.addDetailListingToCart(item, qty);
      if (res && !res.maxStock) {
        const self = /** @type {any} */ (this);
        const orb =
          typeof self.selectComponent === "function"
            ? self.selectComponent("#flyCartOrb")
            : null;
        if (orb && typeof orb.fly === "function") {
          orb.fly(startX, startY);
        }
      }
    } catch (err) {
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title: (err && err.message) || "加购失败，请进详情操作",
          icon: "none",
        });
      }
    }
  },

  openDetail(e) {
    const id = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || "";
    if (!id) return;
    ui.go(ui.routes.ROUTES.DETAIL + "?id=" + encodeURIComponent(String(id)));
  },

  async quickAdd(e) {
    const id = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || "";
    if (!id) return;
    const item = (this.data.items || []).find((x) => x.id === id);
    if (!item) return;
    const multiSku = Boolean(
      (Array.isArray(item.siblingSkus) && item.siblingSkus.length > 1) ||
        item.multiSpec,
    );
    if (item.isClearance || item.soldOut || multiSku) {
      ui.go(ui.routes.ROUTES.DETAIL + "?id=" + encodeURIComponent(String(id)));
      return;
    }
    if (!ui.api.requireLogin()) return;
    const touch = (e && e.touches && e.touches[0]) || (e && e.detail) || {};
    const startX = Number(touch.clientX || touch.x || 220);
    const startY = Number(touch.clientY || touch.y || 420);
    try {
      const qty = Math.max(1, Number(item.minOrderQty) || 1);
      const res = await cartBadge.addDetailListingToCart(item, qty);
      if (res && !res.maxStock) {
        const self = /** @type {any} */ (this);
        const orb =
          typeof self.selectComponent === "function"
            ? self.selectComponent("#flyCartOrb")
            : null;
        if (orb && typeof orb.fly === "function") {
          orb.fly(startX, startY);
        }
      }
    } catch (err) {
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title: (err && err.message) || "加购失败，请进详情操作",
          icon: "none",
        });
      }
    }
  },

  retryLoad() {
    if (this.data.merchantId) {
      this.bootstrap(this.data.merchantId);
    }
  },
});
