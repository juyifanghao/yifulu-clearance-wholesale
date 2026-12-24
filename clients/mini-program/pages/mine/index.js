const brand = require("../../generated/brand");
const ui = require("../../utils/ui");
const api = require("../../utils/api");
const capabilities = require("../../utils/capabilities");
const wechatPhone = require("../../utils/wechatPhone");
const { ROUTES } = ui.routes;

function formatSupportPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 11) {
    return digits.slice(0, 3) + "-" + digits.slice(3, 7) + "-" + digits.slice(7);
  }
  return String(raw || "");
}

function buildEmptyDashboard() {
  return {
    pendingPay: 0,
    pendingReceivePickup: 0,
    pendingQuotesAppts: 0,
    invoiceCount: 0,
  };
}

function decorateFrequentItem(item) {
  const unit = item.unit || "件";
  const lastQty = Math.max(1, Number(item.lastPurchasedQty || item.minOrderQty || 1));
  const minQty = Math.max(1, Number(item.minOrderQty || 1));
  const priceCents = Number(
    item.currentPriceCents > 0 ? item.currentPriceCents : item.lastUnitPriceCents || 0,
  );
  const purchasable = item.purchasable !== false;
  const fallbackImg = ui.resolveFallbackProductImage(item, item.scene);
  const resolvedImg =
    purchasable && item.image
      ? ui.mediaUrl(item.listingId, item.image) || fallbackImg
      : fallbackImg;
  return Object.assign({}, item, {
    unitText: unit,
    lastQty,
    minQty,
    priceText: ui.money(priceCents),
    priceParts: ui.priceParts(priceCents),
    sceneText: item.scene === "CLEARANCE" ? "清仓" : "批发",
    sceneClass: item.scene === "CLEARANCE" ? "tag-indigo" : "tag-orange",
    specSummaryText: item.specSummary || ("起批 " + minQty + unit),
    imageSrc: resolvedImg,
    fallbackImg,
    purchasable,
  });
}

function decorateFavoriteItem(item) {
  const available = item.available !== false;
  const fallbackImg = ui.resolveFallbackProductImage(item, item.scene);
  const resolvedImg =
    available && item.firstImage
      ? ui.mediaUrl(item.listingId, item.firstImage) || fallbackImg
      : fallbackImg;
  return Object.assign({}, item, {
    available,
    priceText:
      item.unitPriceCents !== null && item.unitPriceCents !== undefined
        ? ui.money(Number(item.unitPriceCents))
        : "",
    unitText: item.unit || "件",
    sceneText: item.scene === "CLEARANCE" ? "清仓" : "批发",
    sceneClass: item.scene === "CLEARANCE" ? "tag-indigo" : "tag-orange",
    imageSrc: resolvedImg,
    fallbackImg,
  });
}

Page({
  data: {
    brandName: brand.brandName,
    legalEntityName: brand.legalEntityName,
    supportPhone: brand.supportPhone,
    supportPhoneDisplay: formatSupportPhone(brand.supportPhone),

    loggedIn: false,
    loading: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",

    accountText: "",
    rawLogin: "",
    userIdShort: "",
    phone: "",
    maskedPhone: "",
    hasPcLogin: false,

    wholesaleEnabled: true,
    clearanceEnabled: true,
    factorySellerEnabled: true,
    accountGuestDesc: "同步常购清单、阶梯议价与电子发票",

    dashboard: buildEmptyDashboard(),

    frequentScene: "",
    allFrequentItems: [],
    frequentItems: [],
    frequentLoading: false,
    frequentError: "",

    favoriteItems: [],
    staleListingIds: [],
    favoriteStaleCount: 0,
    favoriteLoading: false,
    favoriteError: "",

    securitySheetOpen: false,
    securityTab: "password",
    pwdMode: "bind",
    pwdLogin: "",
    pwdCurrent: "",
    pwdNew: "",
    pwdConfirm: "",
    pwdError: "",

    deleteConfirmText: "",
    deleteError: "",
  },

  onLoad() {
    this.applyCaps(capabilities.readCachedCapabilities());
    this.syncSessionSnapshot();
  },

  onShow() {
    ui.refreshCartBadge();
    this.syncSessionSnapshot();
    this.refreshHealthAndData();
  },

  async onPullDownRefresh() {
    try {
      await this.refreshHealthAndData();
    } finally {
      if (typeof wx.stopPullDownRefresh === "function") {
        wx.stopPullDownRefresh();
      }
    }
  },

  applyCaps(caps) {
    if (!caps) return;
    const patch = {
      wholesaleEnabled: caps.wholesaleEnabled,
      clearanceEnabled: caps.clearanceEnabled,
      factorySellerEnabled: caps.factorySellerEnabled,
      accountGuestDesc: caps.accountGuestDesc,
    };
    if (!caps.clearanceEnabled && this.data.frequentScene === "CLEARANCE") {
      patch.frequentScene = "";
    }
    this.setData(patch);
  },

  syncSessionSnapshot() {
    const sess = api.session();
    const loggedIn = Boolean(sess && sess.token);
    if (!loggedIn) {
      this.setData({
        loggedIn: false,
        accountText: "",
        rawLogin: "",
        userIdShort: "",
        phone: "",
        maskedPhone: "",
        hasPcLogin: false,
        dashboard: buildEmptyDashboard(),
        allFrequentItems: [],
        frequentItems: [],
        favoriteItems: [],
        staleListingIds: [],
        favoriteStaleCount: 0,
        frequentError: "",
        favoriteError: "",
      });
      return;
    }
    this.setData({
      loggedIn: true,
      userIdShort: ui.shortId(sess.userId),
      accountText: this.data.accountText || ui.accountLabel(sess),
    });
  },

  async refreshHealthAndData() {
    const healthTask = api
      .request("/api/health")
      .then((health) => {
        capabilities.persistHealthCapabilities(health);
        this.applyCaps(capabilities.resolveDeploymentCapabilities(health));
      })
      .catch(() => {});

    const sess = api.session();
    if (!sess || !sess.token) {
      await healthTask;
      return;
    }

    this.setData({ loading: true, error: "" });
    await Promise.allSettled([
      healthTask,
      this.loadProfile(),
      this.loadDashboard(),
      this.loadFrequentItems(),
      this.loadFavorites(),
    ]);
    this.setData({ loading: false });
  },

  async loadProfile() {
    try {
      const me = await api.request("/api/me");
      if (!me) return;
      const phone = typeof me.phone === "string" ? me.phone.trim() : "";
      const rawLogin = typeof me.login === "string" ? me.login.trim() : "";
      const hasPcLogin = Boolean(rawLogin && !rawLogin.startsWith("wx_"));
      this.setData({
        accountText: ui.accountLabel(me),
        rawLogin,
        userIdShort: ui.shortId(me.id),
        phone,
        maskedPhone: wechatPhone.maskPhone(phone),
        hasPcLogin,
        pwdMode: hasPcLogin ? "change" : "bind",
        pwdLogin: hasPcLogin ? rawLogin : this.data.pwdLogin,
      });
    } catch (e) {
      if (e && e.loginRequired) {
        this.syncSessionSnapshot();
      }
    }
  },

  async loadDashboard() {
    try {
      const res = await api.buyerDashboard("all");
      if (!res) return;
      const pendingPay = Number(res.pendingPay || res.pendingPaymentOrders || 0);
      const pendingReceivePickup =
        Number(res.pendingReceive || 0) + Number(res.pendingPickup || 0);
      const pendingQuotesAppts =
        Number(res.pendingQuotes || 0) + Number(res.pendingAppointments || 0);
      const invoiceCount = Number(res.invoiceCount || 0);
      this.setData({
        dashboard: {
          pendingPay,
          pendingReceivePickup,
          pendingQuotesAppts,
          invoiceCount,
        },
      });
    } catch (ignored) {}
  },

  async loadFrequentItems() {
    this.setData({ frequentLoading: true, frequentError: "" });
    try {
      const res = await api.frequentItems();
      const raw = res && Array.isArray(res.items) ? res.items : [];
      const decorated = raw.map(decorateFrequentItem);
      this.setData({
        allFrequentItems: decorated,
        frequentItems: this.filterFrequent(decorated, this.data.frequentScene),
      });
    } catch (e) {
      this.setData({
        frequentError: (e && e.message) || "常购清单暂未加载成功",
      });
    } finally {
      this.setData({ frequentLoading: false });
    }
  },

  filterFrequent(list, scene) {
    if (!scene) return list;
    return list.filter((x) => x.scene === scene);
  },

  onFrequentSceneTap(e) {
    const scene = (e && e.currentTarget && e.currentTarget.dataset.scene) || "";
    this.setData({
      frequentScene: scene,
      frequentItems: this.filterFrequent(this.data.allFrequentItems, scene),
    });
  },

  onFrequentImgError(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    if (!id) return;
    const patchList = (list) =>
      list.map((it) =>
        it.listingId === id ? Object.assign({}, it, { imageSrc: it.fallbackImg }) : it,
      );
    this.setData({
      allFrequentItems: patchList(this.data.allFrequentItems),
      frequentItems: patchList(this.data.frequentItems),
    });
  },

  async onQuickRebuy(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    if (!id) return;
    const item = this.data.allFrequentItems.find((x) => x.listingId === id);
    if (!item) return;
    if (!item.purchasable) {
      wx.showToast({ title: "该商品当前暂不可售", icon: "none" });
      return;
    }
    if (!api.requireLogin(ROUTES.MINE)) return;
    const qty = Math.max(1, Number(item.lastQty || item.minQty || 1));
    await ui.run(this, async () => {
      const nextCart = await api.command("cart.batchChange", {
        items: [
          {
            listingId: id,
            delta: qty,
            selected: true,
          },
        ],
      });
      ui.syncCartBadge(nextCart);
      wx.showToast({
        title: "已按上次量加购 " + qty + item.unitText,
        icon: "success",
      });
      setTimeout(() => {
        ui.go(ROUTES.CART);
      }, 300);
    });
  },

  async loadFavorites() {
    this.setData({ favoriteLoading: true, favoriteError: "" });
    try {
      const res = await api.request("/api/buyer/favorites");
      const rawItems = res && Array.isArray(res.items) ? res.items : [];
      const staleIds =
        res && Array.isArray(res.staleListingIds) ? res.staleListingIds : [];
      this.setData({
        favoriteItems: rawItems.map(decorateFavoriteItem),
        staleListingIds: staleIds,
        favoriteStaleCount: staleIds.length,
      });
    } catch (e) {
      this.setData({
        favoriteError: (e && e.message) || "云端收藏暂未加载成功",
      });
    } finally {
      this.setData({ favoriteLoading: false });
    }
  },

  onFavoriteImgError(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    if (!id) return;
    this.setData({
      favoriteItems: this.data.favoriteItems.map((it) =>
        it.listingId === id ? Object.assign({}, it, { imageSrc: it.fallbackImg }) : it,
      ),
    });
  },

  async onToggleFavorite(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    if (!id) return;
    await ui.run(this, async () => {
      await api.toggleFavorite(id);
      wx.showToast({ title: "已取消收藏", icon: "none" });
      await this.loadFavorites();
    });
  },

  async onClearStaleFavorites() {
    if (!this.data.favoriteStaleCount) return;
    await ui.run(this, async () => {
      await api.clearStaleFavorites();
      wx.showToast({ title: "已清理失效收藏", icon: "success" });
      await this.loadFavorites();
    });
  },

  onBindPhone(e) {
    const parsed = wechatPhone.extractPhoneCode(e);
    if (parsed.status === "DENIED") {
      wx.showToast({ title: "已取消手机号授权", icon: "none" });
      return;
    }
    if (parsed.status !== "OK") {
      wx.showToast({
        title: parsed.message || "暂不支持快捷获取手机号",
        icon: "none",
      });
      return;
    }
    if (!api.requireLogin(ROUTES.MINE)) return;
    return ui.run(this, async () => {
      const bound = await wechatPhone.bindWechatPhoneCode(api, parsed.code);
      this.setData({
        phone: bound.phone,
        maskedPhone: bound.maskedPhone,
      });
      wx.showToast({ title: "手机号已绑定", icon: "success" });
    });
  },

  onGoLogin() {
    ui.go(ROUTES.LOGIN + "?redirect=" + encodeURIComponent(ROUTES.MINE));
  },

  onOpenDetail(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    if (!id) return;
    ui.go(ROUTES.DETAIL + "?id=" + encodeURIComponent(id));
  },

  onDashTap(e) {
    const target = e && e.currentTarget && e.currentTarget.dataset.target;
    if (!api.requireLogin(ROUTES.MINE)) return;
    if (target === "PENDING_PAY") {
      ui.setTabIntent(ROUTES.ORDERS, { tab: "PENDING_PAY" });
      wx.switchTab({ url: ROUTES.ORDERS });
      return;
    }
    if (target === "PENDING_RECEIVE") {
      ui.setTabIntent(ROUTES.ORDERS, { tab: "PENDING_RECEIVE" });
      wx.switchTab({ url: ROUTES.ORDERS });
      return;
    }
    if (target === "QUOTES") {
      ui.go(ROUTES.QUOTES);
      return;
    }
    if (target === "INVOICES") {
      ui.go(ROUTES.INVOICES);
    }
  },

  onNavService(e) {
    const url = e && e.currentTarget && e.currentTarget.dataset.url;
    const auth = e && e.currentTarget && e.currentTarget.dataset.auth === "1";
    if (!url) return;
    if (auth && !api.requireLogin(url)) return;
    ui.go(url);
  },

  onCallSupport() {
    wx.makePhoneCall({ phoneNumber: brand.supportPhone });
  },

  onOpenSecurity() {
    if (!api.requireLogin(ROUTES.MINE)) return;
    this.setData({
      securitySheetOpen: true,
      securityTab: "password",
      pwdMode: this.data.hasPcLogin ? "change" : "bind",
      pwdCurrent: "",
      pwdNew: "",
      pwdConfirm: "",
      pwdError: "",
      deleteConfirmText: "",
      deleteError: "",
    });
  },

  onCloseSecurity() {
    this.setData({ securitySheetOpen: false });
  },

  onSwitchSecurityTab(e) {
    const tab = (e && e.currentTarget && e.currentTarget.dataset.tab) || "password";
    this.setData({ securityTab: tab, pwdError: "", deleteError: "" });
  },

  onFormInput(e) {
    this.setData(ui.form(e));
  },

  async onSubmitPassword() {
    const { pwdMode, pwdLogin, pwdCurrent, pwdNew, pwdConfirm } = this.data;
    const cleanNew = String(pwdNew || "").trim();
    const cleanConfirm = String(pwdConfirm || "").trim();
    if (cleanNew.length < 8) {
      this.setData({ pwdError: "新密码至少 8 位字符" });
      return;
    }
    if (cleanNew !== cleanConfirm) {
      this.setData({ pwdError: "两次输入的新密码不一致" });
      return;
    }

    if (pwdMode === "bind") {
      const cleanLogin = String(pwdLogin || "").trim();
      if (!/^[A-Za-z0-9_.-]{4,32}$/.test(cleanLogin)) {
        this.setData({ pwdError: "PC 登录账号需为 4-32 位字母、数字或 _.-" });
        return;
      }
      this.setData({ pwdError: "" });
      await ui.run(this, async () => {
        const updated = await api.request("/api/auth/bind-credentials", "POST", {
          login: cleanLogin,
          password: cleanNew,
        });
        this.setData({
          hasPcLogin: true,
          rawLogin: (updated && updated.login) || cleanLogin,
          accountText: ui.accountLabel(updated || { login: cleanLogin }),
          pwdMode: "change",
          pwdCurrent: "",
          pwdNew: "",
          pwdConfirm: "",
          securitySheetOpen: false,
        });
        wx.showToast({ title: "PC 登录账号已设置", icon: "success" });
      });
      return;
    }

    const cleanCurrent = String(pwdCurrent || "");
    if (!cleanCurrent) {
      this.setData({ pwdError: "请输入当前登录密码" });
      return;
    }
    this.setData({ pwdError: "" });
    await ui.run(this, async () => {
      const res = await api.request("/api/auth/change-password", "POST", {
        currentPassword: cleanCurrent,
        newPassword: cleanNew,
      });
      if (res && res.token && res.user && res.user.id) {
        api.setSession({ token: res.token, userId: res.user.id });
      }
      this.setData({
        pwdCurrent: "",
        pwdNew: "",
        pwdConfirm: "",
        securitySheetOpen: false,
      });
      wx.showToast({ title: "密码修改成功", icon: "success" });
    });
  },

  async onSubmitDeleteAccount() {
    if (String(this.data.deleteConfirmText || "").trim() !== "DELETE") {
      this.setData({ deleteError: "请准确输入大写 DELETE 以确认注销" });
      return;
    }
    this.setData({ deleteError: "" });
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: "确认注销采购账号",
        content: "注销后无法恢复登录，未完结订单或售后会阻止注销。是否继续？",
        confirmText: "确认注销",
        confirmColor: "#DC2626",
        success: (res) => resolve(Boolean(res && res.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;

    await ui.run(this, async () => {
      await api.command("identity.deleteAccount", { confirmation: "DELETE" });
      api.clearSession();
      ui.syncCartBadge(0);
      this.setData({ securitySheetOpen: false });
      this.syncSessionSnapshot();
      wx.showToast({ title: "账号已注销", icon: "none" });
    });
  },

  onLogout() {
    wx.showModal({
      title: "退出登录",
      content: "确定退出当前采购账号吗？",
      confirmText: "退出",
      success: async (res) => {
        if (!res || !res.confirm) return;
        try {
          await api.request("/api/auth/logout", "POST", {});
        } catch (ignored) {}
        api.clearSession();
        ui.syncCartBadge(0);
        this.syncSessionSnapshot();
        wx.showToast({ title: "已退出登录", icon: "none" });
      },
    });
  },

  onStopProp() {},
});
