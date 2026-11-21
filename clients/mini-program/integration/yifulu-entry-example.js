// 放在原易富路小程序入口；替换新小程序AppID。此代码不传登录凭据。
function openMarket(scene) {
  const paths = {
    CLEARANCE: "pages/clearance/index",
    WHOLESALE: "pages/wholesale/index",
  };
  if (!paths[scene]) throw new Error("invalid scene");
  wx.navigateToMiniProgram({
    appId: "REPLACE_WITH_NEW_APPID",
    path: paths[scene],
    envVersion: "release",
    extraData: { source: "yifulu", scene },
    fail(e) {
      wx.showToast({ title: e.errMsg || "跳转失败", icon: "none" });
    },
  });
}
module.exports = { openMarket };
