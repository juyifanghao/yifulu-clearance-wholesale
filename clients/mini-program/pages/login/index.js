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
    login: "",
    password: "",
    dev: config.allowDevelopmentPassword,
  },
  onShow() {
    this.setData({ current: api.session() });
  },
  input(e) {
    this.setData(form(e));
  },
  wechat() {
    return run(this, async () => {
      const code = await new Promise((resolve, reject) =>
        wx.login({
          success: (r) =>
            r.code ? resolve(r.code) : reject(new Error("微信未返回登录凭证")),
          fail: reject,
        }),
      );
      const result = await api.request("/api/auth/wechat", "POST", { code });
      api.setSession(result);
      this.setData({ current: result });
      wx.navigateBack({
        fail: () => ui.go("/pages/home/index"),
      });
    });
  },
  passwordLogin() {
    if (!this.data.dev) return Promise.resolve();
    return run(this, async () => {
      const result = await api.request("/api/auth/login", "POST", {
        login: this.data.login,
        password: this.data.password,
      });
      api.setSession(result);
      this.setData({ current: result, password: "" });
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
        this.setData({ current: null });
      }
    });
  },
  goHome() {
    ui.go("/pages/home/index");
  },
});
