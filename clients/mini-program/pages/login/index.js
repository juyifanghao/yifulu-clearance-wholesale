const ui = require("../../utils/ui");
const { api, run, form } = ui;
const config = require("../../config");

Page({
  data: {
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    current: null,
    accountText: "",
    login: "",
    password: "",
    dev: config.allowDevelopmentPassword,
  },
  onShow() {
    const s = api.session();
    this.setData({
      current: s,
      accountText: s && s.userId ? ui.accountLabel(s.userId) : "",
    });
  },
  input(e) {
    this.setData(form(e));
  },
  wechat() {
    return run(this, async () => {
      const code = await new Promise((resolve, reject) =>
        wx.login({
          success: (r) =>
            r.code ? resolve(r.code) : reject(new Error("未获取到微信授权凭证，请重试")),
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
  passwordLogin() {
    if (!this.data.dev) return Promise.resolve();
    const login = String(this.data.login || "").trim();
    const password = String(this.data.password || "").trim();
    if (!login || !password) {
      this.setData({ error: "请输入体验买家账号和登录密码", errorRef: "" });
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
        this.setData({ current: null, accountText: "" });
      }
    });
  },
  goHome() {
    ui.go("/pages/home/index");
  },
});
