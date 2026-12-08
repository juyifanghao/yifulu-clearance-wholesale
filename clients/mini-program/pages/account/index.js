const ui = require("../../utils/ui");
const { api, run, form } = ui;

Page({
  data: {
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    current: null,
    accountText: "",
    confirmingDelete: false,
    confirmation: "",
    deletedNotice: "",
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
