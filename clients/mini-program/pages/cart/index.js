const { api, run } = require("../../utils/ui");
Page({
  data: { groups: [], cart: null, busy: false, error: "" },
  onShow() {
    if (api.requireLogin()) this.load();
  },
  load() {
    return run(this, async () => {
      const cart = await api.request("/api/cart");
      const groups = {};
      for (const line of cart.items) {
        let detail;
        try {
          detail = await api.request("/api/catalog/" + line.listingId);
        } catch (e) {
          if (e.network || e.status >= 500) throw e;
          detail = { title: "已失效商品", merchantName: line.merchantId };
        }
        const item = Object.assign({}, line, {
          title: detail.title,
          active: !!detail.id,
        });
        (
          groups[line.merchantId] ||
          (groups[line.merchantId] = {
            merchantId: line.merchantId,
            name: detail.merchantName,
            items: [],
          })
        ).items.push(item);
      }
      this.setData({ cart, groups: Object.values(groups) });
    });
  },
  edit(e) {
    const id = e.currentTarget.dataset.id;
    const value = Number(e.detail.value);
    return run(this, async () => {
      const cart = await api.command("cart.change", {
        listingId: id,
        quantity: value,
        expectedVersion: this.data.cart.version,
      });
      this.setData({ cart });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  remove(e) {
    return this.edit({ currentTarget: e.currentTarget, detail: { value: 0 } });
  },
  checkout(e) {
    const group = this.data.groups.find(
      (x) => x.merchantId === e.currentTarget.dataset.id,
    );
    if (group.items.some((x) => !x.active)) {
      this.setData({ error: "请先移除失效商品" });
      return;
    }
    wx.setStorageSync(
      "market.checkout.selections",
      group.items.map((x) => ({
        listingId: x.listingId,
        quantity: x.quantity,
        quotationId: "",
      })),
    );
    wx.navigateTo({ url: "/pages/checkout/index" });
  },
});
