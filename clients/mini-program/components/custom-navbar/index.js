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
  },
  lifetimes: {
    attached() {
      const winInfo =
        typeof wx !== "undefined" && typeof wx.getWindowInfo === "function"
          ? wx.getWindowInfo()
          : typeof wx !== "undefined" && typeof wx.getSystemInfoSync === "function"
            ? wx.getSystemInfoSync()
            : { windowWidth: 375, statusBarHeight: 20 };
      const windowWidth = Number((winInfo && winInfo.windowWidth) || 375);
      const statusBarHeight = Number((winInfo && winInfo.statusBarHeight) || 20);
      let navBarHeight = 44;
      let navRightPadding = 96;
      if (
        typeof wx !== "undefined" &&
        typeof wx.getMenuButtonBoundingClientRect === "function"
      ) {
        try {
          const menu = wx.getMenuButtonBoundingClientRect();
          if (menu && menu.height > 0 && menu.top >= statusBarHeight) {
            const gap = menu.top - statusBarHeight;
            navBarHeight = Math.max(40, Math.round(menu.height + gap * 2));
            navRightPadding = Math.max(88, Math.round(windowWidth - menu.left + 8));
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
