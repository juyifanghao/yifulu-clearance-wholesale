const ui = require("../../utils/ui");
const brand = require("../../generated/brand");
const capabilities = require("../../utils/capabilities");
const wechatPhone = require("../../utils/wechatPhone");
const { api, run, form } = ui;
const config = require("../../config");

function resolveLoginSubtitle(wholesaleEnabled, clearanceEnabled) {
  if (wholesaleEnabled && !clearanceEnabled) {
    return "源头批发 · 直营批采";
  }
  if (!wholesaleEnabled && clearanceEnabled) {
    return "企业清仓 · 工业尾货";
  }
  return "源头批发 · 企业清仓";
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
    boundPhone: "",
    boundPhoneMasked: "",
    login: "",
    password: "",
    dev: config.allowDevelopmentPassword,
    wechatLogin: true,
    healthLoaded: false,
    wholesaleEnabled: true,
    clearanceEnabled: true,
    loginSubtitle: "源头批发 · 企业清仓",
    agreedPrivacy: false,
  },
  onShow() {
    const s = api.session();
    const cachedCaps = capabilities.readCachedCapabilities();
    /** @type {Record<string, unknown>} */
    const initPatch = {
      current: s,
      accountText: s && s.userId ? ui.accountLabel(s.userId) : "",
    };
    if (cachedCaps) {
      Object.assign(initPatch, {
        wholesaleEnabled: cachedCaps.wholesaleEnabled,
        clearanceEnabled: cachedCaps.clearanceEnabled,
        loginSubtitle: resolveLoginSubtitle(
          cachedCaps.wholesaleEnabled,
          cachedCaps.clearanceEnabled,
        ),
      });
    }
    this.setData(initPatch);
    if (s && s.token) {
      wechatPhone.fetchBoundPhone(api).then((info) => {
        this.setData({
          boundPhone: info.phone,
          boundPhoneMasked: info.maskedPhone,
        });
      });
    } else {
      this.setData({ boundPhone: "", boundPhoneMasked: "" });
    }
    if (api && typeof api.request === "function") {
      Promise.resolve()
        .then(() => api.request("/api/health"))
        .then((h) => {
          capabilities.persistHealthCapabilities(h);
          const caps = capabilities.resolveDeploymentCapabilities(h);
          this.setData({
            wechatLogin:
              h && typeof h.wechatLogin === "boolean"
                ? h.wechatLogin
                : !this.data.dev,
            healthLoaded: true,
            wholesaleEnabled: caps.wholesaleEnabled,
            clearanceEnabled: caps.clearanceEnabled,
            loginSubtitle: resolveLoginSubtitle(
              caps.wholesaleEnabled,
              caps.clearanceEnabled,
            ),
          });
        })
        .catch(() => {
          this.setData({
            wechatLogin: this.data.dev ? false : this.data.wechatLogin,
            healthLoaded: true,
          });
        });
    }
  },
  input(e) {
    this.setData(form(e));
  },
  togglePrivacy() {
    this.setData({
      agreedPrivacy: !this.data.agreedPrivacy,
      error: "",
      errorRef: "",
    });
  },
  performWechatLogin() {
    return run(this, async () => {
      const code = await new Promise((resolve, reject) =>
        wx.login({
          success: (r) =>
            r.code ? resolve(r.code) : reject(new Error("微信登录失败，请重试")),
          fail: reject,
        }),
      );
      const result = await api.request("/api/auth/wechat", "POST", { code });
      api.setSession(result);
      ui.refreshCartBadge();
      this.setData({
        current: result,
        accountText: result && result.userId ? ui.accountLabel(result.userId) : "",
      });
      wx.navigateBack({
        fail: () => ui.go("/pages/home/index"),
      });
    });
  },
  wechat() {
    if (this.data.busy) return Promise.resolve();
    if (!this.data.agreedPrivacy) {
      if (typeof wx !== "undefined" && typeof wx.showModal === "function") {
        return new Promise((/** @type {(value?: void) => void} */ resolve) => {
          wx.showModal({
            title: "隐私保护与用户服务协议",
            content: "登录前请确认已阅读并同意《隐私保护指引与用户服务协议》",
            confirmText: "同意并登录",
            cancelText: "暂不同意",
            success: (res) => {
              if (res && res.confirm) {
                this.setData({ agreedPrivacy: true, error: "", errorRef: "" });
                Promise.resolve(this.performWechatLogin()).then(
                  () => resolve(),
                  () => resolve(),
                );
              } else {
                resolve();
              }
            },
            fail: () => resolve(),
          });
        });
      }
      this.setData({
        error: "请先阅读并勾选同意《隐私保护指引与用户服务协议》",
        errorRef: "",
      });
      return Promise.resolve();
    }
    return this.performWechatLogin();
  },
  passwordLogin() {
    if (!this.data.dev) return Promise.resolve();
    const login = String(this.data.login || "").trim();
    const password = String(this.data.password || "");
    if (!login || !password) {
      this.setData({ error: "请输入账号和密码", errorRef: "" });
      return Promise.resolve();
    }
    return run(this, async () => {
      const result = await api.request("/api/auth/login", "POST", {
        login,
        password,
      });
      api.setSession(result);
      ui.refreshCartBadge();
      this.setData({
        current: result,
        accountText: result && result.userId ? ui.accountLabel(result.userId) : "",
        password: "",
      });
      wx.navigateBack({
        fail: () => ui.go("/pages/home/index"),
      });
    });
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
          boundPhone: "",
          boundPhoneMasked: "",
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
      this.setData({
        boundPhone: bound.phone,
        boundPhoneMasked: bound.maskedPhone,
      });
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "手机号已绑定", icon: "success" });
      }
    });
  },
  goHome() {
    ui.go("/pages/home/index");
  },
});
