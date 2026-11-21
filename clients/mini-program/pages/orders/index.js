const { api, run, money, state } = require("../../utils/ui");
Page({
  data: { items: [], cursor: "", busy: false, error: "" },
  onShow() {
    if (api.requireLogin()) this.load(false);
  },
  load(more) {
    return run(this, async () => {
      const p = await api.request(
        "/api/query?view=orders&scope=buyer" +
          (more && this.data.cursor
            ? "&cursor=" + encodeURIComponent(this.data.cursor)
            : ""),
      );
      this.setData({
        items: (more ? this.data.items : []).concat(
          p.items.map((x) =>
            Object.assign(x, {
              totalText: money(x.totalCents),
              stateText: state(x.state),
            }),
          ),
        ),
        cursor: p.nextCursor || "",
      });
    });
  },
  refresh() {
    return this.load(false);
  },
  more() {
    return this.load(true);
  },
});
