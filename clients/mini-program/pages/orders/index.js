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

function formatBadgeText(count, status) {
  if (status === "unavailable") return "—";
  if (status === "partial") return String(count) + "+";
  return count > 0 ? String(count) : "";
}

Page({
  data: {
    tabs: STATUS_TABS,
    tabCounts: {},
    tabCountStatus: {},
    tabCountText: {},
    quoteBadge: 0,
    quoteBadgeStatus: "",
    quoteBadgeText: "",
    aftersalesBadge: 0,
    aftersalesBadgeStatus: "",
    aftersalesBadgeText: "",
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
      this._badgeSeq = (this._badgeSeq || 0) + 1;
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
        tabCounts: {},
        tabCountStatus: {},
        tabCountText: {},
        quoteBadge: 0,
        quoteBadgeStatus: "",
        quoteBadgeText: "",
        aftersalesBadge: 0,
        aftersalesBadgeStatus: "",
        aftersalesBadgeText: "",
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
    if (!api) return Promise.resolve();
    const s = api.session();
    if (!s) return Promise.resolve();
    const reqUserId = s.userId || "";
    const seq = (this._badgeSeq = (this._badgeSeq || 0) + 1);
    const fetchPage = (view) => {
      if (typeof api.page === "function") {
        return api.page(view);
      }
      return api.request("/api/query?view=" + encodeURIComponent(view) + "&scope=buyer");
    };
    return Promise.allSettled([fetchPage("quotes"), fetchPage("aftersales")]).then(
      ([quoRes, afRes]) => {
        const latest = api.session();
        if (this._badgeSeq !== seq || !latest || (latest.userId || "") !== reqUserId) {
          return;
        }
        const patch = {};
        if (quoRes.status === "fulfilled") {
          const p = quoRes.value || {};
          const list = Array.isArray(p.items) ? p.items : [];
          const count = list.filter(
            (q) => q && (q.state === "ISSUED" || q.state === "ACCEPTED"),
          ).length;
          const badgeStatus = p.nextCursor ? "partial" : "complete";
          patch.quoteBadge = count;
          patch.quoteBadgeStatus = badgeStatus;
          patch.quoteBadgeText = formatBadgeText(count, badgeStatus);
        } else if (!(api.isStaleSessionError && api.isStaleSessionError(quoRes.reason))) {
          patch.quoteBadge = null;
          patch.quoteBadgeStatus = "unavailable";
          patch.quoteBadgeText = formatBadgeText(0, "unavailable");
        }
        if (afRes.status === "fulfilled") {
          const p = afRes.value || {};
          const list = Array.isArray(p.items) ? p.items : [];
          const count = list.filter(
            (a) =>
              a &&
              a.state !== "REFUNDED" &&
              a.state !== "CLOSED" &&
              a.state !== "WITHDRAWN",
          ).length;
          const badgeStatus = p.nextCursor ? "partial" : "complete";
          patch.aftersalesBadge = count;
          patch.aftersalesBadgeStatus = badgeStatus;
          patch.aftersalesBadgeText = formatBadgeText(count, badgeStatus);
        } else if (!(api.isStaleSessionError && api.isStaleSessionError(afRes.reason))) {
          patch.aftersalesBadge = null;
          patch.aftersalesBadgeStatus = "unavailable";
          patch.aftersalesBadgeText = formatBadgeText(0, "unavailable");
        }
        if (Object.keys(patch).length > 0) {
          this.setData(patch);
        }
      },
    );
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
        try {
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
            const countStatus = p.nextCursor ? "partial" : "complete";
            patch.tabCounts = counts;
            patch.tabCountStatus = {
              PENDING_PAYMENT: countStatus,
              ACTIVE: countStatus,
            };
            patch.tabCountText = {
              PENDING_PAYMENT: formatBadgeText(counts.PENDING_PAYMENT, countStatus),
              ACTIVE: formatBadgeText(counts.ACTIVE, countStatus),
            };
          }
          this.setData(patch);
        } catch (err) {
          if (
            isCurrent() &&
            !more &&
            !activeFilter &&
            !(api.isStaleSessionError && api.isStaleSessionError(err))
          ) {
            this.setData({
              tabCountStatus: {
                PENDING_PAYMENT: "unavailable",
                ACTIVE: "unavailable",
              },
              tabCountText: {
                PENDING_PAYMENT: "—",
                ACTIVE: "—",
              },
            });
          }
          throw err;
        }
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
