const ui = require("../../utils/ui");
const capabilities = require("../../utils/capabilities");
const {
  resolveFrequentEffectiveMin,
  computeFrequentCartAddPlan,
  planFrequentBatchCartAdd,
  resolveEmptyBrowseTarget,
} = require("./frequentCart");
const { api, run, form } = ui;

function decorateFrequentItem(raw) {
  const item = raw && typeof raw === "object" ? raw : {};
  const meta = resolveFrequentEffectiveMin(item);
  const minOrderQty = meta.minOrderQty;
  const effectiveMinQty = meta.effectiveMinQty;
  const purchaseStep = meta.purchaseStep;
  const mixedWaivable = meta.mixedWaivable;
  const unit = String(item.unit || "件").trim() || "件";
  const imageSrc =
    item.purchasable === false
      ? ""
      : item.listingId && item.image
        ? ui.mediaUrl(item.listingId, item.image)
        : "";
  const isMixedWaivedAdd =
    item.scene === "WHOLESALE" && mixedWaivable && effectiveMinQty < minOrderQty;
  const canQuickCart =
    Boolean(item.purchasable) &&
    item.scene === "WHOLESALE" &&
    (meta.available === null || meta.available >= effectiveMinQty);
  const statusSummaryText = !item.purchasable
    ? "暂不可售或库存不足"
    : isMixedWaivedAdd
      ? "现货 " +
        item.available +
        unit +
        " · 混批" +
        effectiveMinQty +
        unit +
        "起加（原" +
        minOrderQty +
        unit +
        "起批）"
      : "现货 " + item.available + unit + " · " + effectiveMinQty + unit + "起批";
  const quickAddLabel = isMixedWaivedAdd
    ? "混批按" + effectiveMinQty + unit + "加车"
    : "按" + effectiveMinQty + unit + "加车";
  return Object.assign({}, item, {
    minOrderQty,
    effectiveMinQty,
    purchaseStep,
    mixedWaivable,
    unit,
    imageSrc,
    sceneLabel: item.scene === "CLEARANCE" ? "企业清仓" : "源头批发",
    currentPriceText: ui.money(item.currentPriceCents),
    lastUnitPriceText: ui.money(item.lastUnitPriceCents),
    lastPurchasedText: item.lastPurchasedAt
      ? ui.timeText(item.lastPurchasedAt)
      : "",
    statusSummaryText,
    quickAddLabel,
    canQuickCart,
  });
}

Page({
  data: {
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    current: null,
    accountText: "",
    accountInitial: "买",
    wholesaleEnabled: true,
    clearanceEnabled: true,
    factorySellerEnabled: true,
    accountGuestDesc: "同步常购清单、阶梯议价与电子发票",
    emptyBrowseUrl: "/pages/wholesale/index",
    emptyBrowseText: "去逛源头批发",
    healthChecked: false,
    frequentScene: "",
    frequentItems: [],
    frequentLoading: false,
    frequentLoaded: false,
    frequentError: "",
    purchasableWholesaleCount: 0,
    confirmingDelete: false,
    confirmation: "",
    deletedNotice: "",
  },
  applyCapabilities(caps, markChecked) {
    if (!caps) return false;
    const emptyBrowse = resolveEmptyBrowseTarget(
      caps.wholesaleEnabled,
      caps.clearanceEnabled,
    );
    /** @type {Record<string, unknown>} */
    const patch = {
      wholesaleEnabled: caps.wholesaleEnabled,
      clearanceEnabled: caps.clearanceEnabled,
      factorySellerEnabled: caps.factorySellerEnabled,
      accountGuestDesc: caps.accountGuestDesc,
      emptyBrowseUrl: emptyBrowse.emptyBrowseUrl,
      emptyBrowseText: emptyBrowse.emptyBrowseText,
    };
    if (markChecked) patch.healthChecked = true;
    let sceneChanged = false;
    if (
      (!caps.clearanceEnabled && this.data.frequentScene === "CLEARANCE") ||
      (!caps.wholesaleEnabled && this.data.frequentScene === "WHOLESALE")
    ) {
      patch.frequentScene = "";
      sceneChanged = true;
    }
    this.setData(patch);
    return sceneChanged;
  },
  async syncCapabilities(force) {
    if (!force && this.data.healthChecked) return;
    const h = await Promise.resolve()
      .then(() => api.request("/api/health"))
      .catch(() => null);
    capabilities.persistHealthCapabilities(h);
    const caps = capabilities.resolveDeploymentCapabilities(h);
    const sceneChanged = this.applyCapabilities(caps, true);
    const s = api.session && api.session();
    if (sceneChanged && s && s.token) {
      await this.loadFrequentItems();
    }
  },
  onShow() {
    const cachedCaps = capabilities.readCachedCapabilities();
    if (cachedCaps) {
      this.applyCapabilities(cachedCaps, false);
    }
    const s = api.session();
    const label = s && s.userId ? ui.accountLabel(s.userId) : "";
    this.setData({
      current: s,
      accountText: label,
      accountInitial: label ? String(label).slice(0, 1) : "买",
    });
    this.syncCapabilities(false);
    if (s && s.token) {
      this.loadFrequentItems();
    } else {
      this.setData({
        frequentItems: [],
        frequentLoaded: false,
        frequentError: "",
        purchasableWholesaleCount: 0,
      });
    }
  },
  loadFrequentItems() {
    const s = api.session();
    if (!s || !s.token) {
      this.setData({
        frequentItems: [],
        frequentLoading: false,
        frequentLoaded: true,
        frequentError: "",
        purchasableWholesaleCount: 0,
      });
      return Promise.resolve();
    }
    this.setData({ frequentLoading: true, frequentError: "" });
    const qs = ui.query({
      scene: this.data.frequentScene || "",
      limit: 20,
    });
    return api
      .request("/api/frequent-items" + (qs ? "?" + qs : ""))
      .then((res) => {
        const rawList = res && Array.isArray(res.items) ? res.items : [];
        const items = rawList.map(decorateFrequentItem);
        const purchasableWholesaleCount = items.filter(
          (i) => i.canQuickCart,
        ).length;
        this.setData({
          frequentItems: items,
          frequentLoading: false,
          frequentLoaded: true,
          frequentError: "",
          purchasableWholesaleCount,
        });
      })
      .catch((err) => {
        this.setData({
          frequentLoading: false,
          frequentLoaded: true,
          frequentError:
            (err && err.message) || "常购清单加载失败，请点击刷新重试",
        });
      });
  },
  pickFrequentScene(e) {
    const nextScene =
      (e && e.currentTarget && e.currentTarget.dataset.scene) || "";
    if (nextScene === "CLEARANCE" && !this.data.clearanceEnabled) {
      return Promise.resolve();
    }
    if (nextScene === "WHOLESALE" && !this.data.wholesaleEnabled) {
      return Promise.resolve();
    }
    if (nextScene === this.data.frequentScene) {
      return Promise.resolve();
    }
    this.setData({ frequentScene: nextScene });
    return this.loadFrequentItems();
  },
  openFrequentDetail(e) {
    const listingId =
      (e && e.currentTarget && e.currentTarget.dataset.listingId) || "";
    if (!listingId) return;
    ui.go("/pages/detail/index?id=" + encodeURIComponent(listingId));
  },
  quickAddFrequent(e) {
    const listingId =
      (e && e.currentTarget && e.currentTarget.dataset.listingId) || "";
    const fallbackQty = Math.max(
      1,
      Number((e && e.currentTarget && e.currentTarget.dataset.qty) || 1),
    );
    if (!listingId) return Promise.resolve();
    const matched = (this.data.frequentItems || []).find(
      (i) => i && i.listingId === listingId,
    );
    const targetItem = matched || {
      listingId,
      scene: "WHOLESALE",
      purchasable: true,
      minOrderQty: fallbackQty,
      effectiveMinQty: fallbackQty,
      purchaseStep: 1,
      unit: "件",
    };
    const unit = String(targetItem.unit || "件").trim() || "件";
    return run(this, async () => {
      let cart = null;
      if (api && typeof api.request === "function") {
        try {
          cart = await api.request("/api/cart");
        } catch (ignored) {
          cart = null;
        }
      }
      const plan = computeFrequentCartAddPlan(targetItem, cart);
      if (plan.status === "MAX_STOCK") {
        if (typeof wx.showToast === "function") {
          wx.showToast({
            title: "该商品在进货车中已达最大可售库存",
            icon: "none",
          });
        }
        return;
      }
      if (plan.status === "INSUFFICIENT_STOCK" || plan.delta <= 0) {
        if (typeof wx.showToast === "function") {
          wx.showToast({
            title: "当前可售库存不足起批量",
            icon: "none",
          });
        }
        return;
      }
      const qty = plan.delta;
      const nextCart = await api.command("cart.batchChange", {
        items: [{ listingId, delta: qty }],
      });
      if (nextCart) {
        ui.syncCartBadge(nextCart);
      } else {
        await ui.refreshCartBadge();
      }
      if (typeof wx.showToast === "function") {
        const title =
          plan.inCart > 0
            ? "已按步长加购至 " + plan.targetQty + unit
            : plan.mixedWaivable && plan.effectiveMinQty < plan.minOrderQty
              ? "已按混批起购量加车（+" + plan.delta + unit + "）"
              : "已加入进货车（+" + plan.delta + unit + "）";
        wx.showToast({ title, icon: "success" });
      }
    });
  },
  quickAddAllFrequent() {
    const candidates = (this.data.frequentItems || []).filter(
      (i) => i.canQuickCart && i.listingId,
    );
    if (!candidates.length) return Promise.resolve();
    return run(this, async () => {
      let cart = null;
      if (api && typeof api.request === "function") {
        try {
          cart = await api.request("/api/cart");
        } catch (ignored) {
          cart = null;
        }
      }
      const batch = planFrequentBatchCartAdd(candidates, cart);
      if (!batch.mutations.length) {
        if (typeof wx.showToast === "function") {
          wx.showToast({
            title:
              batch.skippedMaxStockCount > 0
                ? "常购商品均已达当前最大可售库存"
                : "当前暂无可加购的常购商品",
            icon: "none",
          });
        }
        return;
      }
      const nextCart = await api.command("cart.batchChange", {
        items: batch.mutations,
      });
      if (nextCart) {
        ui.syncCartBadge(nextCart);
      } else {
        await ui.refreshCartBadge();
      }
      if (typeof wx.showToast === "function") {
        const title =
          batch.skippedCount > 0
            ? `已加入 ${batch.mutations.length} 款，${batch.skippedCount} 款已达库存上限`
            : `已将 ${batch.mutations.length} 款常购货源加入进货车`;
        wx.showToast({
          title,
          icon: batch.skippedCount > 0 ? "none" : "success",
        });
      }
    });
  },
  input(e) {
    this.setData(form(e));
  },
  openPrivacyPage() {
    ui.go("/pages/privacy/index");
  },
  openPrivacyContract() {
    if (typeof wx.openPrivacyContract === "function") {
      wx.openPrivacyContract({
        fail: () => ui.go("/pages/privacy/index"),
      });
      return;
    }
    ui.go("/pages/privacy/index");
  },
  goLogin() {
    ui.go("/pages/login/index");
  },
  logout() {
    return run(this, async () => {
      try {
        await api.request("/api/auth/logout", "POST", {});
      } finally {
        api.clearSession();
        ui.refreshCartBadge();
        this.setData({
          current: null,
          accountText: "",
          accountInitial: "买",
          frequentItems: [],
          frequentLoaded: false,
          frequentError: "",
          purchasableWholesaleCount: 0,
          confirmingDelete: false,
          confirmation: "",
        });
      }
    });
  },
  openDeleteConfirm() {
    this.setData({
      confirmingDelete: true,
      confirmation: "",
      error: "",
      errorRef: "",
      deletedNotice: "",
    });
  },
  cancelDeleteConfirm() {
    this.setData({
      confirmingDelete: false,
      confirmation: "",
      error: "",
      errorRef: "",
    });
  },
  submitDeleteAccount() {
    const code = String(this.data.confirmation || "").trim();
    if (code !== "DELETE") {
      this.setData({
        error: "请在确认框中准确输入大写 DELETE 以确认注销账号",
        errorRef: "INVALID_CONFIRMATION",
      });
      return Promise.resolve();
    }
    return run(this, async () => {
      if (typeof wx.showModal === "function") {
        const confirmed = await new Promise((resolve) => {
          wx.showModal({
            title: "确认永久注销账号？",
            content:
              "注销后将立即撤销全部会话、解除登录与微信绑定并清空进货车，此操作不可恢复。",
            confirmText: "确认注销",
            confirmColor: "#D93025",
            cancelText: "再想想",
            success: (res) => resolve(Boolean(res && res.confirm)),
            fail: () => resolve(false),
          });
        });
        if (!confirmed) return;
      }
      await api.command(
        "identity.deleteAccount",
        { confirmation: "DELETE" },
        "identity.deleteAccount",
      );
      ui.clearSearchHistory();
      api.clearSession();
      ui.refreshCartBadge();
      this.setData({
        current: null,
        accountText: "",
        accountInitial: "买",
        frequentItems: [],
        frequentLoaded: false,
        frequentError: "",
        purchasableWholesaleCount: 0,
        confirmingDelete: false,
        confirmation: "",
        deletedNotice: "账号已注销，个人登录凭证、微信绑定与进货车已清除",
      });
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "账号已注销", icon: "none" });
      }
    });
  },
});
