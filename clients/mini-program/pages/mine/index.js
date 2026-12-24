const brand = require("../../generated/brand");
const ui = require("../../utils/ui");
const api = require("../../utils/api");
const capabilities = require("../../utils/capabilities");
const wechatPhone = require("../../utils/wechatPhone");
const {
  resolveFrequentEffectiveMin,
  computeFrequentCartAddPlan,
  planFrequentBatchCartAdd,
  resolveEmptyBrowseTarget,
} = require("./frequentCart");
const { ROUTES } = ui.routes;

const RESERVED_LOGIN_NAMES = new Set(["admin", "market_admin", "root", "system"]);

function isCyclicStepOne(value, baseCode, mod) {
  let asc = true;
  let desc = true;
  for (let i = 1; i < value.length; i += 1) {
    const prev = value.charCodeAt(i - 1) - baseCode;
    const cur = value.charCodeAt(i) - baseCode;
    if ((prev + 1) % mod !== cur) asc = false;
    if ((prev + mod - 1) % mod !== cur) desc = false;
  }
  return asc || desc;
}

function isWeakPassword(raw) {
  if (!raw || !raw.trim() || new Set(raw).size <= 1) return true;
  let asciiAsc = true;
  let asciiDesc = true;
  for (let i = 1; i < raw.length; i += 1) {
    const diff = raw.charCodeAt(i) - raw.charCodeAt(i - 1);
    if (diff !== 1) asciiAsc = false;
    if (diff !== -1) asciiDesc = false;
  }
  if (asciiAsc || asciiDesc) return true;
  if (/^[0-9]+$/.test(raw) && isCyclicStepOne(raw, 48, 10)) return true;
  const lower = raw.toLowerCase();
  return /^[a-z]+$/.test(lower) && isCyclicStepOne(lower, 97, 26);
}

function validateStrongPassword(rawPassword) {
  if (!rawPassword) return "请输入登录密码";
  if (!rawPassword.trim()) return "密码不能全为空白字符";
  if (rawPassword.length < 8) {
    return "密码请至少设置 8 位字符（含字母、数字或符号至少两种组合）";
  }
  if (rawPassword.length > 200) return "密码不能为空且长度不能超过 200 位";
  const classes = [
    /[a-zA-Z]/.test(rawPassword),
    /[0-9]/.test(rawPassword),
    /[^a-zA-Z0-9]/.test(rawPassword),
  ].filter(Boolean).length;
  if (classes < 2) {
    return "8 位以上密码请至少包含字母、数字、符号中的两种组合";
  }
  if (isWeakPassword(rawPassword)) {
    return "密码过于简单，不能使用全相同或连续递增/递减字符，请增强密码复杂度";
  }
  return "";
}

function validateBindableLogin(rawLogin) {
  const normalized = String(rawLogin || "").trim().toLowerCase();
  if (!normalized) return { normalized, error: "请输入要绑定的登录账号名" };
  if (
    normalized.startsWith("wx_") ||
    normalized.startsWith("deleted_") ||
    RESERVED_LOGIN_NAMES.has(normalized)
  ) {
    return {
      normalized,
      error: "账号名不能使用 wx_、deleted_ 或系统保留名称，请更换",
    };
  }
  if (!/^[a-z0-9][a-z0-9_.-]{2,79}$/.test(normalized)) {
    return {
      normalized,
      error: "账号名请使用 3~80 位字母、数字、_、. 或 -（须以字母或数字开头）",
    };
  }
  return { normalized, error: "" };
}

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
  const meta = resolveFrequentEffectiveMin(item);
  const unit = String(item.unit || "件").trim() || "件";
  const lastQty = Math.max(1, Number(item.lastPurchasedQty || meta.effectiveMinQty || 1));
  const minQty = meta.minOrderQty;
  const priceCents = Number(
    item.currentPriceCents > 0 ? item.currentPriceCents : item.lastUnitPriceCents || 0,
  );
  const purchasable = item.purchasable !== false;
  const fallbackImg = ui.resolveFallbackProductImage(item, item.scene);
  const imageSrc =
    purchasable && item.image
      ? ui.mediaUrl(item.listingId, item.image) || ""
      : "";
  const isMixedWaivedAdd =
    item.scene === "WHOLESALE" &&
    meta.mixedWaivable &&
    meta.effectiveMinQty < minQty;
  const canQuickCart =
    purchasable &&
    item.scene === "WHOLESALE" &&
    (meta.available === null || meta.available >= meta.effectiveMinQty);
  const statusSummaryText = !purchasable
    ? "暂不可售或库存不足"
    : isMixedWaivedAdd
      ? "现货 " +
        item.available +
        unit +
        " · 混批" +
        meta.effectiveMinQty +
        unit +
        "起加（原" +
        minQty +
        unit +
        "起批）"
      : "现货 " + (item.available || 0) + unit + " · " + meta.effectiveMinQty + unit + "起批";
  const quickAddLabel = isMixedWaivedAdd
    ? "混批按" + meta.effectiveMinQty + unit + "加车"
    : "按" + meta.effectiveMinQty + unit + "加车";
  return Object.assign({}, item, {
    unit,
    unitText: unit,
    lastQty,
    minQty,
    minOrderQty: minQty,
    effectiveMinQty: meta.effectiveMinQty,
    purchaseStep: meta.purchaseStep,
    mixedWaivable: meta.mixedWaivable,
    canQuickCart,
    statusSummaryText,
    quickAddLabel,
    priceText: ui.money(priceCents),
    priceParts: ui.priceParts(priceCents),
    sceneText: item.scene === "CLEARANCE" ? "清仓" : "批发",
    sceneClass: item.scene === "CLEARANCE" ? "tag-indigo" : "tag-orange",
    specSummaryText: item.specSummary || statusSummaryText,
    imageSrc,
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
    brandImgHidden: false,

    wholesaleEnabled: true,
    clearanceEnabled: true,
    factorySellerEnabled: true,
    accountGuestDesc: "同步常购清单、阶梯议价与电子发票",
    emptyBrowseUrl: "/pages/category/index",
    emptyBrowseText: "去逛源头批发",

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
    securityModalOpen: false,
    securityLoading: false,
    securityLoadError: "",
    securityTab: "password",
    pwdMode: "bind",
    accountLogin: "",
    isWechatUnbound: false,
    bindLogin: "",
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
    securityError: "",
    securityNotice: "",
    pwdLogin: "",
    pwdCurrent: "",
    pwdNew: "",
    pwdConfirm: "",
    pwdError: "",

    deleteConfirmText: "",
    deleteError: "",
  },

  /** @type {boolean} */
  _hidden: false,
  /** @type {boolean} */
  _unloaded: false,
  /** @type {number | null} */
  _navTimer: null,

  onLoad() {
    this._hidden = false;
    this._unloaded = false;
    this.applyCaps(capabilities.readCachedCapabilities());
    this.syncSessionSnapshot();
  },

  onShow() {
    this._hidden = false;
    ui.refreshCartBadge();
    this.syncSessionSnapshot();
    this.refreshHealthAndData();
  },

  onHide() {
    this._hidden = true;
    if (this._navTimer) {
      clearTimeout(this._navTimer);
      this._navTimer = null;
    }
  },

  onUnload() {
    this._unloaded = true;
    if (this._navTimer) {
      clearTimeout(this._navTimer);
      this._navTimer = null;
    }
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
    const browseTarget = resolveEmptyBrowseTarget(
      caps.wholesaleEnabled,
      caps.clearanceEnabled,
    );
    const patch = {
      wholesaleEnabled: caps.wholesaleEnabled,
      clearanceEnabled: caps.clearanceEnabled,
      factorySellerEnabled: caps.factorySellerEnabled,
      accountGuestDesc: caps.accountGuestDesc,
      emptyBrowseUrl: browseTarget.emptyBrowseUrl,
      emptyBrowseText: browseTarget.emptyBrowseText,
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
    const apiRef = ui.api;
    const healthTask = apiRef
      .request("/api/health")
      .then((health) => {
        capabilities.persistHealthCapabilities(health);
        this.applyCaps(capabilities.resolveDeploymentCapabilities(health));
      })
      .catch(() => {});

    const sess = apiRef.session();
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
      const res = await ui.api.request("/api/frequent-items?limit=20");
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

  async quickAddFrequent(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const listingId = ds.listingId || ds.id;
    if (!listingId) return;
    const item = (this.data.frequentItems || []).find((x) => x.listingId === listingId);
    if (!item || !item.purchasable) return;
    if (!ui.api.requireLogin(ROUTES.MINE)) return;
    let cart = null;
    try {
      cart = await ui.api.request("/api/cart");
    } catch (ignored) {}
    const plan = computeFrequentCartAddPlan(item, cart);
    if (plan.status === "MAX_STOCK") {
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "已在进货车达最大可售库存", icon: "none" });
      }
      return;
    }
    if (plan.status !== "ADD" || plan.delta <= 0) {
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "当前库存不足", icon: "none" });
      }
      return;
    }
    const qty = plan.delta;
    await ui.run(this, async () => {
      const nextCart = await ui.api.command("cart.batchChange", {
        items: [{ listingId, delta: qty }],
      });
      ui.syncCartBadge(nextCart);
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "已加购 " + qty + item.unitText, icon: "success" });
      }
    });
  },

  async quickAddAllFrequent() {
    if (!ui.api.requireLogin(ROUTES.MINE)) return;
    let cart = null;
    try {
      cart = await ui.api.request("/api/cart");
    } catch (ignored) {}
    const batch = planFrequentBatchCartAdd(this.data.frequentItems || [], cart);
    if (!batch.mutations.length) {
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({
          title:
            batch.skippedMaxStockCount > 0
              ? "所有可购商品均已达最大可售库存"
              : "暂无可批量加购的商品",
          icon: "none",
        });
      }
      return;
    }
    await ui.run(this, async () => {
      const nextCart = await ui.api.command("cart.batchChange", {
        items: batch.mutations,
      });
      ui.syncCartBadge(nextCart);
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({
          title:
            batch.skippedMaxStockCount > 0
              ? "已加入 " + batch.mutations.length + " 款（" + batch.skippedMaxStockCount + " 款已达库存上限）"
              : batch.skippedCount > 0
                ? "已加入 " + batch.mutations.length + " 款，跳过 " + batch.skippedCount + " 款"
                : "已加入 " + batch.mutations.length + " 款常购商品",
          icon: "success",
        });
      }
    });
  },

  async batchAddFrequent() {
    return this.quickAddAllFrequent();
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

  onBrandImgError() {
    if (!this.data.brandImgHidden) {
      this.setData({ brandImgHidden: true });
    }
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
      if (this._navTimer) clearTimeout(this._navTimer);
      this._navTimer = setTimeout(() => {
        this._navTimer = null;
        if (!this._unloaded && !this._hidden) {
          ui.go(ROUTES.CART);
        }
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

  openSecurityModal() {
    const apiRef = ui.api;
    if (!apiRef.session()) {
      if (typeof apiRef.requireLogin === "function") apiRef.requireLogin(ROUTES.MINE);
      return Promise.resolve();
    }
    this.setData({
      securitySheetOpen: true,
      securityModalOpen: true,
      securityLoading: true,
      securityLoadError: "",
      securityError: "",
      securityTab: "password",
      bindLogin: "",
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
      pwdCurrent: "",
      pwdNew: "",
      pwdConfirm: "",
      pwdError: "",
      deleteConfirmText: "",
      deleteError: "",
    });
    return Promise.resolve()
      .then(() => apiRef.request("/api/me"))
      .then((me) => {
        const rawLogin = me && typeof me.login === "string" ? me.login.trim() : "";
        const isWechatUnbound = rawLogin.startsWith("wx_");
        this.setData({
          securityLoading: false,
          securityLoadError: "",
          accountLogin: rawLogin,
          rawLogin,
          hasPcLogin: Boolean(rawLogin && !isWechatUnbound),
          isWechatUnbound,
          pwdMode: isWechatUnbound ? "bind" : "change",
          pwdLogin: isWechatUnbound ? "" : rawLogin,
        });
      })
      .catch((err) => {
        if (err && err.loginRequired) {
          this.setData({
            securityLoading: false,
            securityLoadError: "",
            securitySheetOpen: false,
            securityModalOpen: false,
            loggedIn: false,
            current: null,
            authState: "LOGIN_REQUIRED",
            error: err.message || "登录已失效，请重新登录",
            errorRef: err.ref || "",
          });
          return;
        }
        this.setData({
          securityLoading: false,
          securityLoadError: (err && err.message) || "账号信息加载失败，请重试",
        });
      });
  },

  closeSecurityModal() {
    this.setData({
      securitySheetOpen: false,
      securityModalOpen: false,
      securityLoadError: "",
      securityError: "",
    });
  },

  submitBindCredentials() {
    const apiRef = ui.api;
    if (this.data.busy) return Promise.resolve();
    const loginCheck = validateBindableLogin(this.data.bindLogin || this.data.pwdLogin);
    if (loginCheck.error) {
      this.setData({ securityError: loginCheck.error, pwdError: loginCheck.error });
      return Promise.resolve();
    }
    const newPassword = String(this.data.newPassword || this.data.pwdNew || "");
    const confirmPassword = String(this.data.confirmPassword || this.data.pwdConfirm || "");
    const passwordErr = validateStrongPassword(newPassword);
    if (passwordErr) {
      this.setData({ securityError: passwordErr, pwdError: passwordErr });
      return Promise.resolve();
    }
    if (newPassword !== confirmPassword) {
      const msg = "两次输入的新密码不一致，请核对后再试";
      this.setData({ securityError: msg, pwdError: msg });
      return Promise.resolve();
    }
    this.setData({ busy: true, securityError: "", pwdError: "" });
    return Promise.resolve()
      .then(() =>
        apiRef.request("/api/auth/bind-credentials", "POST", {
          login: loginCheck.normalized,
          password: newPassword,
        }),
      )
      .then((updated) => {
        const finalLogin = (updated && updated.login) || loginCheck.normalized;
        this.setData({
          hasPcLogin: true,
          isWechatUnbound: false,
          accountLogin: finalLogin,
          rawLogin: finalLogin,
          accountText: ui.accountLabel(updated || { login: finalLogin }),
          pwdMode: "change",
          bindLogin: "",
          newPassword: "",
          confirmPassword: "",
          pwdNew: "",
          pwdConfirm: "",
          securityError: "",
          pwdError: "",
          securitySheetOpen: false,
          securityModalOpen: false,
          securityNotice: "已成功绑定 PC 登录账号 " + finalLogin,
        });
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "PC 登录账号绑定成功", icon: "success" });
        }
      })
      .catch((err) => {
        if (err && err.loginRequired) {
          this.setData({
            securitySheetOpen: false,
            securityModalOpen: false,
            loggedIn: false,
            authState: "LOGIN_REQUIRED",
            error: err.message || "登录已失效，请重新登录",
          });
          return;
        }
        const msg = (err && err.message) || "绑定失败，请核对后重试";
        this.setData({ securityError: msg, pwdError: msg });
      })
      .finally(() => {
        this.setData({ busy: false });
      });
  },

  submitChangePassword() {
    const apiRef = ui.api;
    if (this.data.busy) return Promise.resolve();
    const currentPassword = String(this.data.currentPassword || this.data.pwdCurrent || "");
    const newPassword = String(this.data.newPassword || this.data.pwdNew || "");
    const confirmPassword = String(this.data.confirmPassword || this.data.pwdConfirm || "");
    if (!currentPassword) {
      const msg = "请输入当前登录密码";
      this.setData({ securityError: msg, pwdError: msg });
      return Promise.resolve();
    }
    const passwordErr = validateStrongPassword(newPassword);
    if (passwordErr) {
      this.setData({ securityError: passwordErr, pwdError: passwordErr });
      return Promise.resolve();
    }
    if (newPassword === currentPassword) {
      const msg = "新密码不能与当前密码相同，请更换新密码";
      this.setData({ securityError: msg, pwdError: msg });
      return Promise.resolve();
    }
    if (newPassword !== confirmPassword) {
      const msg = "两次输入的新密码不一致，请核对后再试";
      this.setData({ securityError: msg, pwdError: msg });
      return Promise.resolve();
    }
    this.setData({ busy: true, securityError: "", pwdError: "" });
    return Promise.resolve()
      .then(() =>
        apiRef.request("/api/auth/change-password", "POST", {
          currentPassword,
          newPassword,
        }),
      )
      .then((result) => {
        if (result && result.token && typeof apiRef.setSession === "function") {
          apiRef.setSession(result);
        }
        this.setData({
          currentPassword: "",
          newPassword: "",
          confirmPassword: "",
          pwdCurrent: "",
          pwdNew: "",
          pwdConfirm: "",
          securityError: "",
          pwdError: "",
          securitySheetOpen: false,
          securityModalOpen: false,
          securityNotice: "登录密码已修改，其它设备登录已自动下线",
        });
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "登录密码已更新", icon: "success" });
        }
      })
      .catch((err) => {
        if (err && err.code === "INVALID_CREDENTIALS") {
          const msg = "当前登录密码不正确，请核对后重试";
          this.setData({ securityError: msg, pwdError: msg });
          return;
        }
        if (err && err.loginRequired) {
          this.setData({
            securitySheetOpen: false,
            securityModalOpen: false,
            loggedIn: false,
            authState: "LOGIN_REQUIRED",
            error: err.message || "登录已失效，请重新登录",
          });
          return;
        }
        const msg = (err && err.message) || "修改密码失败，请核对后重试";
        this.setData({ securityError: msg, pwdError: msg });
      })
      .finally(() => {
        this.setData({ busy: false });
      });
  },

  onOpenSecurity() {
    return this.openSecurityModal();
  },

  onCloseSecurity() {
    this.setData({ securitySheetOpen: false, securityModalOpen: false });
  },

  onSecurityVisibleChange(e) {
    const visible = Boolean(e && e.detail && e.detail.visible);
    if (!visible) {
      this.setData({ securitySheetOpen: false, securityModalOpen: false });
    }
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
      if (res && res.token && res.userId) {
        api.setSession({ token: res.token, userId: res.userId });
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
