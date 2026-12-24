App({
  globalData: {
    pendingPrivacyResolvers: [],
    privacyListener: null,
    privacyOpen: false,
    tabIntent: null,
  },
  onLaunch() {
    /* source只用于后续统计，绝不当作登录凭证。*/
    if (
      typeof wx !== "undefined" &&
      typeof wx.onNeedPrivacyAuthorization === "function"
    ) {
      wx.onNeedPrivacyAuthorization((resolve, eventInfo) => {
        const queue = this.globalData.pendingPrivacyResolvers;
        queue.push(resolve);
        const referrer = (eventInfo && eventInfo.referrer) || "";
        if (typeof this.globalData.privacyListener === "function") {
          this.globalData.privacyListener(referrer);
          return;
        }
        if (this.globalData.privacyOpen) {
          return;
        }
        if (typeof wx.navigateTo === "function") {
          this.globalData.privacyOpen = true;
          wx.navigateTo({
            url:
              "/subpackages/service/pages/privacy/index?pending=1&referrer=" +
              encodeURIComponent(referrer),
            fail: () => {
              this.globalData.privacyOpen = false;
            },
          });
        }
      });
    }
  },
  resolvePrivacy(agreed, buttonId) {
    this.globalData.privacyOpen = false;
    const queue = this.globalData.pendingPrivacyResolvers.splice(0);
    for (const resolve of queue) {
      if (typeof resolve === "function") {
        if (agreed) {
          resolve(
            buttonId ? { buttonId, event: "agree" } : { event: "agree" },
          );
        } else {
          resolve({ event: "disagree" });
        }
      }
    }
  },
});
