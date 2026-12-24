Component({
  options: {
    multipleSlots: true,
    addGlobalClass: true,
  },
  properties: {
    variant: {
      type: String,
      value: "page",
    },
    title: {
      type: String,
      value: "聚方好货",
    },
    subtitle: {
      type: String,
      value: "企业采购 · 批发进货 · 库存清仓",
    },
    showBack: {
      type: Boolean,
      value: true,
    },
    bgColor: {
      type: String,
      value: "",
    },
  },
  data: {
    statusBarHeight: 20,
    navBarHeight: 44,
    navRightPadding: 96,
    totalHeight: 64,
    brandImgError: false,
  },
  lifetimes: {
    attached() {
      const winInfo =
        typeof wx !== "undefined" && typeof wx.getWindowInfo === "function"
          ? wx.getWindowInfo()
          : typeof wx !== "undefined" && typeof wx.getSystemInfoSync === "function"
            ? wx.getSystemInfoSync()
            : { windowWidth: 375, statusBarHeight: 20 };
      const rawWinW = Number(winInfo && winInfo.windowWidth);
      const windowWidth = Number.isFinite(rawWinW) && rawWinW > 0 ? rawWinW : 375;
      const rawStatusH = Number(winInfo && winInfo.statusBarHeight);
      const statusBarHeight = Number.isFinite(rawStatusH) && rawStatusH >= 0 ? rawStatusH : 20;
      let navBarHeight = 44;
      let navRightPadding = 96;
      if (
        typeof wx !== "undefined" &&
        typeof wx.getMenuButtonBoundingClientRect === "function"
      ) {
        try {
          const menu = wx.getMenuButtonBoundingClientRect();
          if (menu && typeof menu === "object") {
            const menuTop = Number(menu.top);
            const menuHeight = Number(menu.height);
            const menuLeft = Number(menu.left);
            if (Number.isFinite(menuHeight) && menuHeight > 0 && Number.isFinite(menuTop)) {
              const rawGap = Math.min(20, Math.max(0, menuTop - statusBarHeight));
              navBarHeight = Math.min(64, Math.max(40, Math.round(menuHeight + rawGap * 2)));
            }
            const validLeft =
              Number.isFinite(menuLeft) && menuLeft > windowWidth * 0.4 && menuLeft < windowWidth;
            navRightPadding = validLeft
              ? Math.min(
                  Math.round(windowWidth * 0.45),
                  Math.max(88, Math.round(windowWidth - menuLeft + 8)),
                )
              : 96;
          }
        } catch (ignored) {}
      }
      const totalHeight = statusBarHeight + navBarHeight;
      this.setData({
        statusBarHeight,
        navBarHeight,
        navRightPadding,
        totalHeight,
      });
      this.triggerEvent("ready", {
        totalHeight,
        statusBarHeight,
        navBarHeight,
      });
    },
  },
  methods: {
    onBrandImgError() {
      if (!this.data.brandImgError) {
        this.setData({ brandImgError: true });
      }
    },
    onTapBack() {
      if (typeof getCurrentPages === "function" && getCurrentPages().length > 1) {
        wx.navigateBack({ delta: 1 });
        return;
      }
      if (typeof wx !== "undefined" && typeof wx.switchTab === "function") {
        wx.switchTab({ url: "/pages/home/index" });
      }
    },
  },
});
