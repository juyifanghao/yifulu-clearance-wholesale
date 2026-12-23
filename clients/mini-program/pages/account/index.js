const ui = require("../../utils/ui");
const brand = require("../../generated/brand");
const capabilities = require("../../utils/capabilities");
const wechatPhone = require("../../utils/wechatPhone");
const {
  resolveFrequentEffectiveMin,
  computeFrequentCartAddPlan,
  planFrequentBatchCartAdd,
  resolveEmptyBrowseTarget,
} = require("./frequentCart");
const { api, run, form } = ui;

const RESERVED_LOGIN_NAMES = new Set([
  "admin",
  "market_admin",
  "root",
  "system",
]);

/**
 * @param {string} value
 * @param {number} baseCode
 * @param {number} mod
 * @returns {boolean}
 */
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

/** @param {string} raw @returns {boolean} */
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

/** @param {string} raw @returns {boolean} */
function hasAtLeastTwoCharClasses(raw) {
  const classes = [
    /[a-zA-Z]/.test(raw),
    /[0-9]/.test(raw),
    /[^a-zA-Z0-9]/.test(raw),
  ].filter(Boolean).length;
  return classes >= 2;
}

/** @param {string} rawPassword @returns {string} */
function validateStrongPassword(rawPassword) {
  if (!rawPassword) return "请输入登录密码";
  if (!rawPassword.trim()) return "密码不能全为空白字符";
  if (rawPassword.length < 8) {
    return "密码请至少设置 8 位字符（含字母、数字或符号至少两种组合）";
  }
  if (rawPassword.length > 200) return "密码不能为空且长度不能超过 200 位";
  if (!hasAtLeastTwoCharClasses(rawPassword)) {
    return "8 位以上密码请至少包含字母、数字、符号中的两种组合";
  }
  if (isWeakPassword(rawPassword)) {
    return "密码过于简单，不能使用全相同或连续递增/递减字符，请增强密码复杂度";
  }
  return "";
}

/** @param {string} rawLogin @returns {{ normalized: string, error: string }} */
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
      error:
        "账号名请使用 3~80 位字母、数字、_、. 或 -（须以字母或数字开头）",
    };
  }
  return { normalized, error: "" };
}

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
    brandName: brand.brandName,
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
    accountLogin: "",
    boundPhone: "",
    boundPhoneMasked: "",
    isWechatUnbound: false,
    securityModalOpen: false,
    securityLoading: false,
    securityLoadError: "",
    bindLogin: "",
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
    securityError: "",
    securityNotice: "",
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
      this.loadAccountProfile();
    } else {
      this.setData({
        frequentItems: [],
        frequentLoaded: false,
        frequentError: "",
        purchasableWholesaleCount: 0,
        accountLogin: "",
        isWechatUnbound: false,
        securityModalOpen: false,
        securityLoadError: "",
      });
    }
  },
  /** @param {{ throwOnError?: boolean }} [options] */
  loadAccountProfile(options) {
    const throwOnError = Boolean(options && options.throwOnError);
    const s = api.session && api.session();
    if (!s || !s.token || typeof api.request !== "function") {
      this.setData({
        accountLogin: "",
        boundPhone: "",
        boundPhoneMasked: "",
        isWechatUnbound: false,
      });
      if (throwOnError && s && s.token) {
        return Promise.reject(new Error("当前环境暂不支持读取账号安全状态"));
      }
      return Promise.resolve(null);
    }
    return Promise.resolve()
      .then(() => api.request("/api/me"))
      .then((me) => {
        const login =
          me && typeof me.login === "string" ? me.login.trim() : "";
        if (!login) {
          if (throwOnError) {
            throw new Error("账号安全状态加载失败，请点击重新加载");
          }
          return null;
        }
        const phone =
          me && typeof me.phone === "string" ? me.phone.trim() : "";
        const isWechatUnbound = login.startsWith("wx_");
        /** @type {Record<string, unknown>} */
        const patch = {
          accountLogin: login,
          boundPhone: phone,
          boundPhoneMasked: wechatPhone.maskPhone(phone),
          isWechatUnbound,
          securityLoadError: "",
        };
        if (isWechatUnbound && phone && !this.data.bindLogin) {
          patch.bindLogin = phone;
        }
        if (!isWechatUnbound) {
          patch.accountText = login;
          patch.accountInitial = login.slice(0, 1).toUpperCase();
        }
        this.setData(patch);
        return me;
      })
      .catch((err) => {
        if (throwOnError) {
          throw err;
        }
        return null;
      });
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
          accountLogin: "",
          boundPhone: "",
          boundPhoneMasked: "",
          isWechatUnbound: false,
          securityModalOpen: false,
          securityLoadError: "",
          bindLogin: "",
          currentPassword: "",
          newPassword: "",
          confirmPassword: "",
          securityError: "",
          securityNotice: "",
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
  onGetPhoneNumber(e) {
    if (!this.data.current || this.data.busy) return Promise.resolve();
    const parsed = wechatPhone.extractPhoneCode(e);
    if (parsed.status === "DENIED") {
      return Promise.resolve();
    }
    if (parsed.status !== "OK") {
      this.setData({ error: parsed.message, errorRef: "" });
      return Promise.resolve();
    }
    return run(this, async () => {
      const bound = await wechatPhone.bindWechatPhoneCode(api, parsed.code);
      /** @type {Record<string, unknown>} */
      const patch = {
        boundPhone: bound.phone,
        boundPhoneMasked: bound.maskedPhone,
        securityNotice:
          "已绑定微信手机号 " +
          (bound.maskedPhone || bound.phone) +
          "，结算时可自动带入联系电话并用于跨端识别",
      };
      if (this.data.isWechatUnbound && bound.phone && !this.data.bindLogin) {
        patch.bindLogin = bound.phone;
      }
      this.setData(patch);
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "手机号已绑定", icon: "success" });
      }
    });
  },
  openSecurityModal() {
    const s = api.session && api.session();
    if (!s || !s.token) {
      ui.go("/pages/login/index");
      return Promise.resolve();
    }
    this.setData({
      securityModalOpen: true,
      securityLoading: true,
      securityLoadError: "",
      bindLogin: "",
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
      securityError: "",
      securityNotice: "",
      error: "",
      errorRef: "",
    });
    return this.loadAccountProfile({ throwOnError: true })
      .catch((err) => {
        if (err && err.loginRequired) {
          this.setData({
            current: null,
            securityModalOpen: false,
            securityLoadError: "",
            authState: "LOGIN_REQUIRED",
            error: err.message || "登录已失效，请重新登录",
            errorRef: err.ref || "",
          });
          return;
        }
        this.setData({
          securityLoadError:
            (err && err.message) || "账号安全状态加载失败，请点击重新加载",
        });
      })
      .finally(() => {
        this.setData({ securityLoading: false });
      });
  },
  closeSecurityModal() {
    if (this.data.busy) return;
    this.setData({
      securityModalOpen: false,
      securityLoading: false,
      securityLoadError: "",
      bindLogin: "",
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
      securityError: "",
    });
  },
  submitBindCredentials() {
    if (this.data.busy) return Promise.resolve();
    const loginCheck = validateBindableLogin(this.data.bindLogin);
    if (loginCheck.error) {
      this.setData({ securityError: loginCheck.error });
      return Promise.resolve();
    }
    const newPassword = String(this.data.newPassword || "");
    const confirmPassword = String(this.data.confirmPassword || "");
    const passwordErr = validateStrongPassword(newPassword);
    if (passwordErr) {
      this.setData({ securityError: passwordErr });
      return Promise.resolve();
    }
    if (newPassword !== confirmPassword) {
      this.setData({ securityError: "两次输入的密码不一致，请核对后再试" });
      return Promise.resolve();
    }
    this.setData({ busy: true, securityError: "", error: "", errorRef: "" });
    return Promise.resolve()
      .then(() =>
        api.request("/api/auth/bind-credentials", "POST", {
          login: loginCheck.normalized,
          password: newPassword,
        }),
      )
      .then((updated) => {
        const nextLogin =
          updated && typeof updated.login === "string" && updated.login.trim()
            ? updated.login.trim()
            : loginCheck.normalized;
        this.setData({
          accountLogin: nextLogin,
          isWechatUnbound: nextLogin.startsWith("wx_"),
          accountText: nextLogin,
          accountInitial: nextLogin.slice(0, 1).toUpperCase(),
          bindLogin: "",
          currentPassword: "",
          newPassword: "",
          confirmPassword: "",
          securityError: "",
          securityModalOpen: false,
          securityNotice:
            "已绑定 PC 登录账号 " +
            nextLogin +
            "，现在可使用该账号密码在网页端登录",
        });
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "PC 登录账号绑定成功", icon: "success" });
        }
      })
      .catch((err) => {
        if (err && err.loginRequired) {
          this.setData({
            current: null,
            securityModalOpen: false,
            authState: "LOGIN_REQUIRED",
            error: err.message || "登录已失效，请重新登录",
            errorRef: err.ref || "",
          });
          return;
        }
        const msg =
          err && err.code === "UNIQUE_CLAIM_CONFLICT"
            ? "当前账号已绑定登录凭证，请改用修改密码功能"
            : (err && err.message) || "绑定登录账号失败，请核对后重试";
        this.setData({ securityError: msg });
      })
      .finally(() => {
        this.setData({ busy: false });
      });
  },
  submitChangePassword() {
    if (this.data.busy) return Promise.resolve();
    const currentPassword = String(this.data.currentPassword || "");
    const newPassword = String(this.data.newPassword || "");
    const confirmPassword = String(this.data.confirmPassword || "");
    if (!currentPassword) {
      this.setData({ securityError: "请输入当前登录密码" });
      return Promise.resolve();
    }
    const passwordErr = validateStrongPassword(newPassword);
    if (passwordErr) {
      this.setData({ securityError: passwordErr });
      return Promise.resolve();
    }
    if (newPassword === currentPassword) {
      this.setData({ securityError: "新密码不能与当前密码相同，请更换新密码" });
      return Promise.resolve();
    }
    if (newPassword !== confirmPassword) {
      this.setData({
        securityError: "两次输入的新密码不一致，请核对后再试",
      });
      return Promise.resolve();
    }
    this.setData({ busy: true, securityError: "", error: "", errorRef: "" });
    return Promise.resolve()
      .then(() =>
        api.request("/api/auth/change-password", "POST", {
          currentPassword,
          newPassword,
        }),
      )
      .then((result) => {
        if (result && result.token && typeof api.setSession === "function") {
          api.setSession(result);
        }
        this.setData({
          current: (api.session && api.session()) || result || this.data.current,
          currentPassword: "",
          newPassword: "",
          confirmPassword: "",
          securityError: "",
          securityModalOpen: false,
          securityNotice: "登录密码已修改，其它设备登录已自动下线",
        });
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "登录密码已更新", icon: "success" });
        }
      })
      .catch((err) => {
        if (err && err.code === "INVALID_CREDENTIALS") {
          this.setData({ securityError: "当前登录密码不正确，请核对后重试" });
          return;
        }
        if (err && err.loginRequired) {
          this.setData({
            current: null,
            securityModalOpen: false,
            authState: "LOGIN_REQUIRED",
            error: err.message || "登录已失效，请重新登录",
            errorRef: err.ref || "",
          });
          return;
        }
        this.setData({
          securityError: (err && err.message) || "修改密码失败，请核对后重试",
        });
      })
      .finally(() => {
        this.setData({ busy: false });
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
        accountLogin: "",
        isWechatUnbound: false,
        securityModalOpen: false,
        securityLoadError: "",
        bindLogin: "",
        currentPassword: "",
        newPassword: "",
        confirmPassword: "",
        securityError: "",
        securityNotice: "",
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
