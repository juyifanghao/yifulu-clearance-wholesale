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

Page({
  data: {
    brandName: brand.brandName,
    legalEntityName: brand.legalEntityName,
    supportPhone: brand.supportPhone,
    redirectUrl: "",
    wholesaleEnabled: true,
    clearanceEnabled: true,
    loginSubtitle: "源头批发 · 企业清仓",

    agreedPrivacy: false,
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

  finishLogin(res) {
    if (!res || !res.token || !res.userId) {
      throw new Error("登录响应缺少有效会话凭证");
    }
    api.setSession({ token: res.token, userId: res.userId });
    ui.refreshCartBadge();
    wx.showToast({ title: "登录成功", icon: "success" });

    const target = this.data.redirectUrl
      ? ui.normalizeRoute(this.data.redirectUrl)
      : ROUTES.MINE;
    setTimeout(() => {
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
    }, 220);
  },

  ensurePrivacyAgreed() {
    if (this.data.agreedPrivacy) return Promise.resolve(true);
    if (typeof wx !== "undefined" && typeof wx.showModal === "function") {
      return new Promise((resolve) => {
        wx.showModal({
          title: "隐私保护提示",
          content:
            "登录前请先阅读并同意《" +
            this.data.brandName +
            "隐私保护指引》与企业采购服务协议",
          confirmText: "同意并登录",
          cancelText: "暂不同意",
          confirmColor: "#F35B14",
          success: (res) => {
            if (res && res.confirm) {
              this.setData({ agreedPrivacy: true, error: "" });
              resolve(true);
              return;
            }
            resolve(false);
          },
          fail: () => resolve(false),
        });
      });
    }
    if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
      wx.showToast({ title: "请先阅读并勾选隐私保护指引", icon: "none" });
    }
    this.setData({ error: "请先阅读并勾选《隐私保护指引》后再登录" });
    return Promise.resolve(false);
  },

  async onWechatLogin() {
    if (!(await this.ensurePrivacyAgreed())) return;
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

  async passwordLogin() {
    if (!(await this.ensurePrivacyAgreed())) return;
    const login = String(this.data.login || "").trim();
    const password = String(this.data.password || "");
    if (!login || !password) {
      this.setData({ error: "请输入采购账号与登录密码" });
      return;
    }
    await ui.run(this, async () => {
      const res = await ui.api.request("/api/auth/login", "POST", { login, password });
      if (!res || !res.token || !res.userId) {
        throw new Error("登录响应缺少有效会话凭证");
      }
      ui.api.setSession({ token: res.token, userId: res.userId });
      this.setData({ password: "" });
      ui.refreshCartBadge();
      if (this.data.redirectUrl) {
        const target = ui.normalizeRoute(this.data.redirectUrl);
        if (api.isTabPage(target)) {
          const clean = target.split("?")[0];
          if (target.includes("?")) {
            ui.setTabIntent(clean, ui.routes.parseQueryString(target.split("?")[1]));
          }
          wx.switchTab({ url: clean });
        } else {
          wx.redirectTo({
            url: target,
            fail: () => wx.switchTab({ url: ROUTES.MINE }),
          });
        }
      } else if (typeof wx.navigateBack === "function") {
        wx.navigateBack();
      } else {
        wx.switchTab({ url: ROUTES.MINE });
      }
    });
  },

  async onPasswordLogin() {
    if (!(await this.ensurePrivacyAgreed())) return;
    const login = String(this.data.login || "").trim();
    const password = String(this.data.password || "");
    if (!login || !password) {
      this.setData({ error: "请输入采购账号与登录密码" });
      return;
    }
    await ui.run(this, async () => {
      const res = await ui.api.request("/api/auth/login", "POST", { login, password });
      this.setData({ password: "" });
      this.finishLogin(res);
    });
  },

  onGoHome() {
    wx.switchTab({ url: ROUTES.HOME });
  },
});
