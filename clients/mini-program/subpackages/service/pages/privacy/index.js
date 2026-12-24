const brand = require("../../../../generated/brand");

function formatSupportPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 11) {
    return digits.slice(0, 3) + "-" + digits.slice(3, 7) + "-" + digits.slice(7);
  }
  return String(raw || "");
}

Page({
  data: {
    brandName: brand.brandName,
    legalEntityName: brand.legalEntityName,
    supportPhone: brand.supportPhone,
    supportPhoneDisplay: formatSupportPhone(brand.supportPhone),
    pending: false,
    referrer: "",
    resolved: false,
  },

  onLoad(options) {
    const pending = Boolean(options && (options.pending === "1" || options.pending === "true"));
    let referrer = "";
    if (options && options.referrer) {
      try {
        referrer = decodeURIComponent(String(options.referrer));
      } catch (ignored) {
        referrer = String(options.referrer);
      }
    }
    this.setData({ pending, referrer, resolved: false });
  },

  onUnload() {
    if (this.data.pending && !this.data.resolved) {
      this.resolveAndMark(false, "");
    }
  },

  resolveAndMark(agreed, buttonId) {
    if (this.data.resolved) return;
    this.setData({ resolved: true });
    try {
      const app = getApp();
      if (app && typeof app.resolvePrivacy === "function") {
        app.resolvePrivacy(agreed, buttonId);
      }
    } catch (ignored) {}
  },

  onAgree() {
    this.resolveAndMark(true, "agree-privacy-btn");
    wx.showToast({ title: "已同意隐私保护指引", icon: "success" });
    setTimeout(() => {
      this.navigateOut();
    }, 180);
  },

  onDisagree() {
    this.resolveAndMark(false, "");
    wx.showToast({ title: "已暂不同意授权", icon: "none" });
    setTimeout(() => {
      this.navigateOut();
    }, 180);
  },

  onOpenOfficialContract() {
    if (typeof wx.openPrivacyContract !== "function") {
      wx.showToast({ title: "当前微信版本暂不支持查看协议", icon: "none" });
      return;
    }
    wx.openPrivacyContract({
      fail: () => {
        wx.showToast({ title: "暂无法打开微信隐私协议", icon: "none" });
      },
    });
  },

  onCallSupport() {
    wx.makePhoneCall({ phoneNumber: brand.supportPhone });
  },

  navigateOut() {
    const pages = getCurrentPages();
    if (pages && pages.length > 1) {
      wx.navigateBack({ delta: 1 });
      return;
    }
    wx.switchTab({ url: "/pages/home/index" });
  },
});
