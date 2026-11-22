const ui = require("../../utils/ui");
const { api, run, form, state, money } = ui;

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
    errorRef: "",
    authState: "",
  },
  onLoad(o) {
    this.setData({
      id: (o && o.id) || "",
      orderId: (o && o.orderId) || "",
    });
  },
  onShow() {
    if (api.requireLogin()) this.load();
  },
  load() {
    return run(this, async () => {
      if (this.data.id) {
        const x = await api.request(
          "/api/resources/aftersales/" + encodeURIComponent(this.data.id),
        );
        const decisionLabel =
          x.state === "DISPUTED" ? "申诉说明" : "处理说明";
        this.setData({
          item: Object.assign({}, x, {
            shortNo: "#" + ui.shortId(x.id),
            orderShortNo: "#" + ui.shortId(x.orderId),
            stateText: state(x.state),
            typeText: ui.label("aftersalesType", x.type),
            amountText:
              x.amountCents !== undefined ? money(x.amountCents) : "",
            decisionLabel,
            canWithdraw:
              x.state === "APPLIED" ||
              x.state === "REJECTED" ||
              x.state === "DISPUTED",
          }),
          orderId: x.orderId,
        });
      } else if (this.data.orderId) {
        const o = await api.request(
          "/api/resources/orders/" + encodeURIComponent(this.data.orderId),
        );
        this.setData({
          order: Object.assign({}, o, {
            shortNo: "#" + ui.shortId(o.id),
          }),
          rows: (o.lines || []).map((x) => ({
            id: x.lineId,
            title: x.title,
            maximum: x.quantity,
            quantity: x.quantity,
          })),
        });
      }
    });
  },
  copyCaseNo() {
    if (
      this.data.item &&
      this.data.item.id &&
      typeof wx.setClipboardData === "function"
    ) {
      wx.setClipboardData({ data: this.data.item.id });
    }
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
  pickType(e) {
    const next = e.currentTarget.dataset.type;
    if (next) this.setData({ type: next });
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
      this.setData({ id: result.id, reason: "" });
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
