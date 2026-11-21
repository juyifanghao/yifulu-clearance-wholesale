const { api, run, money } = require("../../utils/ui");
Page({
  data: {
    title: "企业清仓",
    items: [],
    q: "",
    cursor: "",
    busy: false,
    error: "",
  },
  onLoad() {
    this.search();
  },
  input(e) {
    this.setData({ q: e.detail.value });
  },
  search() {
    this.setData({ items: [], cursor: "" });
    return this.load("");
  },
  more() {
    return this.load(this.data.cursor);
  },
  load(cursor) {
    return run(this, async () => {
      const p = await api.request(
        "/api/catalog?scene=CLEARANCE&q=" +
          encodeURIComponent(this.data.q) +
          (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
      );
      this.setData({
        items: (cursor ? this.data.items : []).concat(
          p.items.map((x) =>
            Object.assign(x, { priceText: money(x.priceCents) }),
          ),
        ),
        cursor: p.nextCursor || "",
      });
    });
  },
});
