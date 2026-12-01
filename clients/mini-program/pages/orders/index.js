const ui = require("../../utils/ui");
const { api, runQuery, money, state } = ui;

const STATUS_TABS = [
  { code: "", name: "全部" },
  { code: "PENDING_PAYMENT", name: "待付款" },
  { code: "ACTIVE", name: "待收货" },
  { code: "COMPLETED", name: "已完成" },
  { code: "CANCELLED", name: "已取消" },
];

function decorateOrder(x) {
  const lines = (x.lines || []).map((l) =>
    Object.assign({}, l, {
      goodsText: money(l.goodsCents),
      evidenceId: ui.snapshotImageId(l),
      thumb: ui.snapshotThumb(l, x.id),
    }),
  );
  const totalPieces = lines.reduce((sum, l) => sum + (l.quantity || 0), 0);
  const refinedActive = x.state === "ACTIVE" ? ui.orderStateText(x) : "";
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
      : x.state === "ACTIVE" && isPickup && refinedActive === "待自提"
        ? "查看提货码"
        : x.state === "ACTIVE" && refinedActive === "待收货"
          ? "确认收货"
          : "查看详情";
  const isPrimaryHighlight =
    x.state === "PENDING_PAYMENT" ||
    (x.state === "ACTIVE" &&
      ((isPickup && refinedActive === "待自提") || refinedActive === "待收货"));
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
    stateText: x.state === "ACTIVE" ? refinedActive : state(x.state),
    subStatusText: refinedActive,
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
    tabCounts: {},
    quoteBadge: 0,
    aftersalesBadge: 0,
    stateFilter: "",
    items: [],
    cursor: "",
    loaded: false,
    userId: "",
    accountText: "",
    accountInitial: "买",
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onShow() {
    const s = api.session();
    if (!s) {
      ui.refreshCartBadge();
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
    const label = ui.accountLabel(uid);
    this.setData({
      userId: uid,
      accountText: label,
      accountInitial: String(label || "买").slice(0, 1),
    });
    ui.refreshCartBadge();
    this.loadHubBadges();
    this.load(false);
  },
  loadHubBadges() {
    if (!api) return;
    const fetchOne = (view) => {
      if (typeof api.page === "function") {
        return api.page(view).then((p) => p.items || []);
      }
      if (typeof api.all === "function") {
        return api.all(view);
      }
      return Promise.resolve([]);
    };
    Promise.all([
      Promise.resolve()
        .then(() => fetchOne("quotes"))
        .catch(() => []),
      Promise.resolve()
        .then(() => fetchOne("aftersales"))
        .catch(() => []),
    ]).then(([quotes, aftersales]) => {
      const quoteBadge = (quotes || []).filter(
        (q) => q && (q.state === "ISSUED" || q.state === "ACCEPTED"),
      ).length;
      const aftersalesBadge = (aftersales || []).filter(
        (a) =>
          a &&
          a.state !== "REFUNDED" &&
          a.state !== "CLOSED" &&
          a.state !== "WITHDRAWN",
      ).length;
      this.setData({ quoteBadge, aftersalesBadge });
    });
  },
  onPullDownRefresh() {
    if (!api.session()) {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
      return;
    }
    this.loadHubBadges();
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
    const activeFilter = this.data.stateFilter;
    const reqCursor = more ? this.data.cursor : "";
    return runQuery(
      this,
      async ({ isCurrent }) => {
        const p = await api.request(
          "/api/query?" +
            ui.query({
              view: "orders",
              scope: "buyer",
              state: activeFilter,
              cursor: reqCursor,
            }),
        );
        if (!isCurrent()) return;
        const rawList = p.items || [];
        const nextItems = (more ? this.data.items : []).concat(
          rawList.map(decorateOrder),
        );
        const patch = {
          items: nextItems,
          cursor: p.nextCursor || "",
          loaded: true,
        };
        if (!more && !activeFilter) {
          const counts = {
            PENDING_PAYMENT: 0,
            ACTIVE: 0,
          };
          for (const o of nextItems) {
            if (o.state === "PENDING_PAYMENT") counts.PENDING_PAYMENT += 1;
            else if (o.state === "ACTIVE") counts.ACTIVE += 1;
          }
          patch.tabCounts = counts;
        }
        this.setData(patch);
      },
      { mode: more ? "append" : "replace", channel: "orders" },
    );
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
  onThumbError(e) {
    return ui.fallbackOrderThumb(e, (orderId, _evId, tempPath, lineId) => {
      const nextItems = (this.data.items || []).map((ord) => {
        if (ord.id !== orderId) return ord;
        const mapLine = (ln) =>
          ln.lineId === lineId && !ln._thumbRetried
            ? Object.assign({}, ln, { thumb: tempPath, _thumbRetried: true })
            : ln;
        return Object.assign({}, ord, {
          lines: (ord.lines || []).map(mapLine),
          previewLines: (ord.previewLines || []).map(mapLine),
        });
      });
      this.setData({ items: nextItems });
    });
  },
});
