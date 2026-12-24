Page({
  data: {
    loading: false,
    navTotalHeight: 64,
  },
  onNavbarReady(e) {
    const h = e && e.detail && Number(e.detail.totalHeight);
    if (h > 0) {
      this.setData({ navTotalHeight: h });
    }
  },
  onLoad() {},
});
