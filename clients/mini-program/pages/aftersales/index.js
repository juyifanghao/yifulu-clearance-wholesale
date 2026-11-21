const { api, run, form, state } = require("../../utils/ui");
Page({
  data: {
    id: "",
    orderId: "",
    order: null,
    item: null,
    types: ["REFUND_ONLY", "RETURN_REFUND"],
    type: "REFUND_ONLY",
    rows: [],
    reason: "",
    evidenceIds: [],
    includeFreight: false,
    carrier: "",
    trackingNo: "",
    busy: false,
    error: "",
  },
  onLoad(o) {
    this.setData({ id: o.id || "", orderId: o.orderId || "" });
  },
  onShow() {
    if (api.requireLogin()) this.load();
  },
  load() {
    return run(this, async () => {
      if (this.data.id) {
        const x = await api.request(
          "/api/resources/aftersales/" + this.data.id,
        );
        this.setData({
          item: Object.assign(x, { stateText: state(x.state) }),
          orderId: x.orderId,
        });
      } else {
        const o = await api.request(
          "/api/resources/orders/" + this.data.orderId,
        );
        this.setData({
          order: o,
          rows: o.lines.map((x) => ({
            id: x.lineId,
            title: x.title,
            maximum: x.quantity,
            quantity: 0,
          })),
        });
      }
    });
  },
  input(e) {
    this.setData(form(e));
  },
  qty(e) {
    const rows = this.data.rows.map((x) =>
      x.id === e.currentTarget.dataset.id
        ? Object.assign({}, x, { quantity: Number(e.detail.value) })
        : x,
    );
    this.setData({ rows });
  },
  type(e) {
    this.setData({ type: this.data.types[Number(e.detail.value)] });
  },
  freight(e) {
    this.setData({ includeFreight: e.detail.value });
  },
  upload() {
    return run(this, async () => {
      const x = await api.upload("AFTERSALES");
      this.setData({ evidenceIds: this.data.evidenceIds.concat(x.id) });
    });
  },
  submit() {
    return run(this, async () => {
      const quantities = {};
      this.data.rows
        .filter((x) => x.quantity > 0)
        .forEach((x) => (quantities[x.id] = x.quantity));
      const result = await api.command("aftersales.open", {
        orderId: this.data.orderId,
        type: this.data.type,
        quantities,
        includeFreight: this.data.includeFreight,
        reason: this.data.reason,
        evidenceIds: this.data.evidenceIds,
      });
      this.setData({ id: result.id });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  dispute() {
    return run(this, async () => {
      await api.command("aftersales.dispute", {
        afterSalesId: this.data.id,
        reason: this.data.reason,
      });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  withdraw() {
    return run(this, async () => {
      await api.command("aftersales.withdraw", { afterSalesId: this.data.id });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  sendBack() {
    return run(this, async () => {
      await api.command("aftersales.return", {
        afterSalesId: this.data.id,
        carrier: this.data.carrier,
        trackingNo: this.data.trackingNo,
      });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
});
