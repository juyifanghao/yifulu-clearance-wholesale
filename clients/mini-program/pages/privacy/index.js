const ui = require("../../utils/ui");
const brand = require("../../generated/brand");

Page({
  _settled: false,
  data: {
    brandName: brand.brandName,
    legalEntityName: brand.legalEntityName,
    supportPhone: brand.supportPhone,
    tagline: brand.tagline,
    pending: false,
    referrer: "",
    notice: "",
  },
  onLoad(options = {}) {
    this._settled = false;
    const app = typeof getApp === "function" ? getApp() : null;
    const hasQueued = Boolean(
      app &&
        app.globalData &&
        Array.isArray(app.globalData.pendingPrivacyResolvers) &&
        app.globalData.pendingPrivacyResolvers.length > 0,
    );
    const isPending = options.pending === "1" || hasQueued;
    if (isPending && app && app.globalData) {
      app.globalData.privacyOpen = true;
    }
    this.setData({
      pending: isPending,
      referrer: String(options.referrer || ""),
      notice: "",
    });
  },
  onUnload() {
    const app = typeof getApp === "function" ? getApp() : null;
    if (app && app.globalData) {
      app.globalData.privacyOpen = false;
    }
    if (!this._settled && this.data.pending) {
      this._settled = true;
      if (app && typeof app.resolvePrivacy === "function") {
        app.resolvePrivacy(false);
      }
    }
  },
  openOfficialContract() {
    if (typeof wx.openPrivacyContract === "function") {
      wx.openPrivacyContract({
        fail: () => {
          this.setData({
            notice: "当前环境暂无法唤起微信官方隐私保护指引弹窗，请参照下方完整条款",
          });
        },
      });
      return;
    }
    this.setData({
      notice: "微信真机端支持打开官方备案《小程序隐私保护指引》，下方为完整平台条款",
    });
  },
  agreePrivacy() {
    if (this._settled) return;
    this._settled = true;
    const app = typeof getApp === "function" ? getApp() : null;
    if (app && typeof app.resolvePrivacy === "function") {
      app.resolvePrivacy(true, "agree-privacy-btn");
    }
    this.setData({ pending: false, notice: "已完成隐私授权" });
    if (typeof wx.navigateBack === "function") {
      wx.navigateBack({
        fail: () => ui.go("/pages/home/index"),
      });
    }
  },
  disagreePrivacy() {
    if (this._settled) return;
    this._settled = true;
    const app = typeof getApp === "function" ? getApp() : null;
    if (app && typeof app.resolvePrivacy === "function") {
      app.resolvePrivacy(false);
    }
    this.setData({ pending: false });
    if (typeof wx.navigateBack === "function") {
      wx.navigateBack({
        fail: () => ui.go("/pages/home/index"),
      });
    }
  },
  openAccount() {
    ui.go("/pages/account/index", { redirect: true });
  },
});
