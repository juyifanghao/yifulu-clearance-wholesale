const brand = require("../../../../generated/brand");
const ui = require("../../../../utils/ui");
const api = require("../../../../utils/api");
const capabilities = require("../../../../utils/capabilities");
const { ROUTES } = ui.routes;

function resolveLoginSubtitle(wholesaleEnabled, clearanceEnabled) {
  if (wholesaleEnabled && clearanceEnabled) return "源头批发 · 企业清仓";
  if (wholesaleEnabled) return "源头批发 · 直营批采";
  if (clearanceEnabled) return "企业清仓 · 工业尾货";
  return "企业自营批采商城 · 含 13% 数电专票";
}

function navigatePostLogin(redirectUrl, allowNavigateBack) {
  if (redirectUrl) {
    const target = ui.normalizeRoute(redirectUrl);
    if (api.isTabPage(target)) {
      const clean = target.split("?")[0];
      if (target.includes("?")) {
        ui.setTabIntent(clean, ui.routes.parseQueryString(target.split("?")[1]));
      }
      wx.switchTab({ url: clean });
      return;
    }
    wx.redirectTo({
      url: target,
      fail: () => wx.switchTab({ url: ROUTES.MINE }),
    });
    return;
  }
  if (allowNavigateBack && typeof wx.navigateBack === "function") {
    wx.navigateBack();
    return;
  }
  wx.switchTab({ url: ROUTES.MINE });
}

async function submitPasswordAuth(page, syncBack) {
  if (!(await page.ensurePrivacyAgreed(syncBack ? "passwordRaw" : "password"))) return;
  const login = String(page.data.login || "").trim();
  const password = String(page.data.password || "");
  if (!login || !password) {
    page.setData({ error: "请输入采购账号与登录密码" });
    return;
  }
  await ui.run(page, async () => {
    const res = await ui.api.request("/api/auth/login", "POST", { login, password });
    page.finishLogin(res, syncBack);
    page.setData({ password: "" });
  });
}

Page({
  data: {
    brandName: brand.brandName,
    legalEntityName: brand.legalEntityName,
    redirectUrl: "",
    wholesaleEnabled: true,
    clearanceEnabled: true,
    loginSubtitle: "源头批发 · 企业清仓",

    agreedPrivacy: false,
    consentSheetOpen: false,
    pendingLoginAction: "",
    showPasswordForm: false,
    login: "",
    password: "",

    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },

  onLoad(options) {
    let redirectUrl = "";
    if (options && options.redirect) {
      try {
        redirectUrl = decodeURIComponent(String(options.redirect));
      } catch (ignored) {
        redirectUrl = String(options.redirect);
      }
    }
    this.setData({ redirectUrl });
  },

  applyCapabilities(caps) {
    if (!caps) return;
    const wholesaleEnabled = caps.wholesaleEnabled !== false;
    const clearanceEnabled = caps.clearanceEnabled !== false;
    this.setData({
      wholesaleEnabled,
      clearanceEnabled,
      loginSubtitle: resolveLoginSubtitle(wholesaleEnabled, clearanceEnabled),
    });
  },

  onShow() {
    const cached = capabilities.readCachedCapabilities();
    if (cached) {
      this.applyCapabilities(cached);
    }
    return api
      .request("/api/health")
      .then((health) => {
        capabilities.persistHealthCapabilities(health);
        this.applyCapabilities(capabilities.resolveDeploymentCapabilities(health));
      })
      .catch(() => {});
  },

  onTogglePrivacy() {
    this.setData({ agreedPrivacy: !this.data.agreedPrivacy, error: "" });
  },

  onOpenPrivacy() {
    ui.go(ROUTES.PRIVACY);
  },

  onTogglePasswordMode() {
    this.setData({ showPasswordForm: !this.data.showPasswordForm, error: "" });
  },

  onFormInput(e) {
    this.setData(ui.form(e));
  },

  finishLogin(res, syncBack) {
    if (!res || !res.token || !res.userId) {
      throw new Error("登录响应缺少有效会话凭证");
    }
    ui.api.setSession({ token: res.token, userId: res.userId });
    ui.refreshCartBadge();
    if (syncBack) {
      navigatePostLogin(this.data.redirectUrl, true);
      return;
    }
    wx.showToast({ title: "登录成功", icon: "success" });
    setTimeout(() => {
      navigatePostLogin(this.data.redirectUrl, false);
    }, 220);
  },

  openConsentSheet(action) {
    this.setData({
      consentSheetOpen: true,
      pendingLoginAction: action || "wechat",
      error: "",
    });
  },

  onCancelConsent() {
    this.setData({
      consentSheetOpen: false,
      pendingLoginAction: "",
    });
  },

  onConsentVisibleChange(e) {
    if ((!e || !e.detail || !e.detail.visible) && this.data.consentSheetOpen) {
      this.onCancelConsent();
    }
  },

  onConfirmConsentLogin() {
    const action = this.data.pendingLoginAction || "wechat";
    this.setData({
      agreedPrivacy: true,
      consentSheetOpen: false,
      pendingLoginAction: "",
      error: "",
    });
    if (action === "passwordRaw") {
      return this.passwordLogin();
    }
    if (action === "password") {
      return this.onPasswordLogin();
    }
    return this.onWechatLogin();
  },

  ensurePrivacyAgreed(action) {
    if (this.data.agreedPrivacy) return Promise.resolve(true);
    this.openConsentSheet(action || "wechat");
    return Promise.resolve(false);
  },

  async onWechatLogin() {
    if (!(await this.ensurePrivacyAgreed("wechat"))) return;
    await ui.run(this, async () => {
      const code = await new Promise((resolve, reject) => {
        wx.login({
          success: (res) => {
            if (res && res.code) resolve(res.code);
            else reject(new Error("未获取到微信登录凭证"));
          },
          fail: (err) => reject(new Error((err && err.errMsg) || "微信登录失败")),
        });
      });
      const res = await api.request("/api/auth/wechat", "POST", { code });
      this.finishLogin(res);
    });
  },

  passwordLogin() {
    return submitPasswordAuth(this, true);
  },

  onPasswordLogin() {
    return submitPasswordAuth(this, false);
  },

  onGoHome() {
    wx.switchTab({ url: ROUTES.HOME });
  },

  onStopProp() {},
});
