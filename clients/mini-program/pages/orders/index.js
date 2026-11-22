const ui = require("../../utils/ui");
const { api, run, money, state } = ui;

const STATUS_TABS = [
  { code: "", name: "全部" },
  { code: "PENDING_PAYMENT", name: "待付款" },
  { code: "ACTIVE", name: "待履约" },
  { code: "COMPLETED", name: "已完成" },
  { code: "CANCELLED", name: "已取消" },
];

function fulfillmentLabel(order) {
  if (order.state !== "ACTIVE") return "";
  const lines = order.lines || [];
  const totalQty = lines.reduce((sum, l) => sum + (l.quantity || 0), 0);
  const shippedMap = order.shipped || {};
  const receivedMap = order.received || {};
  const shippedQty = Object.keys(shippedMap).reduce(
    (sum, k) => sum + (shippedMap[k] || 0),
    0,
  );
  const receivedQty = Object.keys(receivedMap).reduce(
    (sum, k) => sum + (receivedMap[k] || 0),
    0,
  );
  const isPickup = order.delivery && order.delivery.method === "PICKUP";
  if (shippedQty === 0) return isPickup ? "待备货" : "待发货";
  if (receivedQty < shippedQty) return isPickup ? "待到店自提" : "已发货待收货";
  if (shippedQty < totalQty) return "部分发货";
  return "";
}

function decorateOrder(x) {
  const lines = (x.lines || []).map((l) =>
    Object.assign({}, l, {
      goodsText: money(l.goodsCents),
    }),
  );
  const totalPieces = lines.reduce((sum, l) => sum + (l.quantity || 0), 0);
  const subStatus = fulfillmentLabel(x);
  const d = x.delivery || {};
  const isPickup = d.method === "PICKUP";
  const pickupPointSummary = isPickup
    ? d.pickupPointName
      ? d.pickupPointName + (d.address ? " · " + d.address : "")
      : d.address || ""
    : "";
  const primaryAction =
    x.state === "PENDING_PAYMENT"
      ? "去支付"
      : x.state === "ACTIVE" && isPickup
        ? "查看提货码"
        : x.state === "ACTIVE" && subStatus === "已发货待收货"
          ? "确认收货"
          : "查看详情";
  const isPrimaryHighlight =
    x.state === "PENDING_PAYMENT" ||
    (x.state === "ACTIVE" && (isPickup || subStatus === "已发货待收货"));
  const stateTone =
    x.state === "COMPLETED"
      ? "done"
      : x.state === "CANCELLED" || x.state === "CLOSED"
        ? "muted"
        : "active";
  return Object.assign({}, x, {
    shortNo: "#" + ui.shortId(x.id),
    lines,
    previewLines: lines.slice(0, 3),
    moreLineCount: lines.length > 3 ? lines.length - 3 : 0,
    totalPieces,
    goodsText: money(x.goodsCents),
    freightText: money(x.freightCents),
    totalText: money(x.totalCents),
    stateText: state(x.state),
    subStatusText: subStatus,
    stateTone,
    primaryAction,
    isPrimaryHighlight,
    paymentStateText: state(x.paymentState),
    sceneText: ui.label("sceneShort", x.scene),
    isPickup,
    deliveryText: isPickup
      ? "门店自提"
      : d.method
        ? ui.label("delivery", d.method)
        : "",
    pickupPointSummary,
    createdText: ui.timeText(x.createdAt),
  });
}

Page({
  data: {
    tabs: STATUS_TABS,
    stateFilter: "",
    items: [],
    cursor: "",
    loaded: false,
    userId: "",
    accountText: "",
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onShow() {
    const s = api.session();
    if (!s) {
      this.setData({
        userId: "",
        accountText: "",
        items: [],
        cursor: "",
        loaded: false,
        authState: "LOGIN_REQUIRED",
        error: "",
        errorRef: "",
      });
      return;
    }
    const uid = s.userId || "";
    this.setData({ userId: uid, accountText: ui.accountLabel(uid) });
    this.load(false);
  },
  onPullDownRefresh() {
    if (!api.session()) {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
      return;
    }
    this.load(false).then(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  onReachBottom() {
    if (this.data.cursor && api.session()) this.load(true);
  },
  pickTab(e) {
    const code = e.currentTarget.dataset.code || "";
    this.setData({ stateFilter: code, items: [], cursor: "", loaded: false });
    if (!api.session()) return Promise.resolve();
    return this.load(false);
  },
  load(more) {
    return run(this, async () => {
      const p = await api.request(
        "/api/query?" +
          ui.query({
            view: "orders",
            scope: "buyer",
            state: this.data.stateFilter,
            cursor: more ? this.data.cursor : "",
          }),
      );
      this.setData({
        items: (more ? this.data.items : []).concat(
          (p.items || []).map(decorateOrder),
        ),
        cursor: p.nextCursor || "",
        loaded: true,
      });
    });
  },
  refresh() {
    return this.load(false);
  },
  more() {
    return this.load(true);
  },
  openOrder(e) {
    ui.go(
      "/pages/order/index?id=" +
        encodeURIComponent(e.currentTarget.dataset.id),
    );
  },
});
