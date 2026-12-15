const ui = require("../../utils/ui");
const ordersHub = require("../../utils/ordersHub");
const capabilities = require("../../utils/capabilities");
const { api, money, state } = ui;

/** @type {WeakMap<object, ReturnType<typeof ordersHub.createOrdersLoadGuard>>} */
const pageGuards = new WeakMap();

function ensureGuard(page) {
  let guard = pageGuards.get(page);
  if (!guard) {
    guard = ordersHub.createOrdersLoadGuard();
    pageGuards.set(page, guard);
  }
  return guard;
}

const STATUS_TABS = [
  { code: "", name: "全部" },
  { code: "PENDING_PAYMENT", name: "待付款" },
  { code: "ACTIVE", name: "进行中" },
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
  const rb = (x && x.refundBudget) || {};
  const heldFromMap =
    Object.keys(rb.heldCents || {}).reduce(
      (s, k) => s + Number(rb.heldCents[k] || 0),
      0,
    ) + Number(rb.freightHeld || 0);
  const refundHeldCents = Math.max(
    0,
    Number(rb.held || 0) || 0,
    Number((x && x.refundHeldCents) || 0) || 0,
    heldFromMap,
  );
  const hasAfterSalesHold = refundHeldCents > 0;
  const canShowPickupCodeShortcut =
    x.state === "ACTIVE" &&
    isPickup &&
    refinedActive === "待自提" &&
    !hasAfterSalesHold;
  const primaryAction =
    x.state === "AWAITING_FREIGHT_CONFIRM"
      ? "确认运费"
      : x.state === "PENDING_PAYMENT"
        ? "去支付"
        : canShowPickupCodeShortcut
          ? "查看提货码"
          : x.state === "ACTIVE" && refinedActive === "待收货"
            ? "确认收货"
            : "查看详情";
  const isPrimaryHighlight =
    x.state === "AWAITING_FREIGHT_CONFIRM" ||
    x.state === "PENDING_PAYMENT" ||
    canShowPickupCodeShortcut ||
    (x.state === "ACTIVE" && refinedActive === "待收货");
  const refundedCents =
    typeof rb.refunded === "number"
      ? rb.refunded
      : Object.keys(rb.paidCents || {}).reduce((s, k) => s + Number(rb.paidCents[k] || 0), 0) +
        Number(rb.freightPaid || 0);
  const isPaymentException =
    x.state === "PAYMENT_EXCEPTION" || x.paymentState === "CAPTURED_EXCEPTION";
  const isRefundedException =
    x.state === "CANCELLED" && x.paymentState === "REFUNDED_EXCEPTION";
  const refundedText =
    isRefundedException
      ? money(refundedCents > 0 ? refundedCents : x.totalCents)
      : refundedCents > 0
        ? money(refundedCents)
        : "";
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
    refundedText,
    hasAfterSalesHold,
    isPaymentException,
    isRefundedException,
    stateText: isRefundedException
      ? "已取消 · 异常款已退回"
      : x.state === "ACTIVE"
        ? refinedActive
        : state(x.state),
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
    quoteTargetUrl: "/pages/quotes/index",
    aftersalesBadge: 0,
    stateFilter: "",
    wholesaleEnabled: true,
    clearanceEnabled: true,
    healthChecked: false,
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
  applyCapabilities(caps, markChecked) {
    if (!caps) return;
    /** @type {Record<string, unknown>} */
    const patch = {
      wholesaleEnabled: caps.wholesaleEnabled,
      clearanceEnabled: caps.clearanceEnabled,
    };
    if (markChecked) patch.healthChecked = true;
    this.setData(patch);
  },
  syncCapabilities(force) {
    if (!force && this.data.healthChecked) return Promise.resolve();
    if (!api || typeof api.request !== "function") return Promise.resolve();
    let req;
    try {
      req = api.request("/api/health");
    } catch (ignored) {
      return Promise.resolve();
    }
    return Promise.resolve(req)
      .then((h) => {
        if (!h || typeof h !== "object") return;
        capabilities.persistHealthCapabilities(h);
        this.applyCapabilities(
          capabilities.resolveDeploymentCapabilities(h),
          true,
        );
      })
      .catch(() => {});
  },
  onLoad() {
    pageGuards.set(this, ordersHub.createOrdersLoadGuard());
    const cachedCaps = capabilities.readCachedCapabilities();
    if (cachedCaps) {
      this.applyCapabilities(cachedCaps, false);
    }
    this.syncCapabilities(false);
  },
  onShow() {
    const cachedCaps = capabilities.readCachedCapabilities();
    if (cachedCaps) {
      this.applyCapabilities(cachedCaps, false);
    }
    const guard = ensureGuard(this);
    const s = api.session();
    if (!s || !s.userId) {
      guard.invalidateAll("");
      ui.refreshCartBadge();
      this.setData(
        Object.assign(
          {
            userId: "",
            accountText: "",
            accountInitial: "买",
            stateFilter: "",
            items: [],
            cursor: "",
            loaded: false,
            busy: false,
            authState: "LOGIN_REQUIRED",
            error: "",
            errorRef: "",
          },
          ordersHub.emptyOrdersHubPatch(),
        ),
      );
      return;
    }
    const uid = s.userId || "";
    const switchedAccount =
      guard.syncActor(uid) || Boolean(this.data.userId && this.data.userId !== uid);
    const label = ui.accountLabel(uid);
    const patch = {
      userId: uid,
      accountText: label,
      accountInitial: String(label || "买").slice(0, 1),
    };
    if (switchedAccount) {
      Object.assign(
        patch,
        {
          stateFilter: "",
          items: [],
          cursor: "",
          loaded: false,
          busy: false,
          authState: "",
          error: "",
          errorRef: "",
        },
        ordersHub.emptyOrdersHubPatch(),
      );
    }
    this.setData(patch);
    ui.refreshCartBadge();
    this.loadHubBadges();
    this.load(false);
  },
  loadHubBadges() {
    const s = api && typeof api.session === "function" ? api.session() : null;
    const uid = (s && s.userId) || "";
    if (!uid || !api || typeof api.request !== "function") {
      return Promise.resolve();
    }
    const guard = ensureGuard(this);
    const token = guard.beginSummaryLoad(uid);
    if (!token) return Promise.resolve();
    return ordersHub
      .fetchBuyerOrdersHubSummary(api)
      .then((hubPatch) => {
        const live = api.session();
        if (
          !guard.isCurrentSummary(token) ||
          !live ||
          (live.userId || "") !== token.userId
        ) {
          return;
        }
        this.setData(hubPatch);
      })
      .catch(() => {});
  },
  onPullDownRefresh() {
    if (!api.session()) {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
      return Promise.resolve();
    }
    return Promise.all([this.loadHubBadges(), this.load(false)]).finally(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  onReachBottom() {
    if (this.data.cursor && api.session()) {
      return this.load(true);
    }
    return Promise.resolve();
  },
  pickTab(e) {
    const code =
      (e &&
        e.currentTarget &&
        e.currentTarget.dataset &&
        e.currentTarget.dataset.code) ||
      "";
    ensureGuard(this).invalidateList();
    this.setData({
      stateFilter: code,
      items: [],
      cursor: "",
      loaded: false,
      busy: false,
      error: "",
      errorRef: "",
    });
    if (!api.session()) return Promise.resolve();
    return this.load(false);
  },
  async load(more) {
    const s = api && typeof api.session === "function" ? api.session() : null;
    const uid = (s && s.userId) || "";
    if (!uid) return;
    const guard = ensureGuard(this);
    const isMore = Boolean(more);
    const token = guard.beginListLoad({
      userId: uid,
      stateFilter: this.data.stateFilter,
      more: isMore,
      cursor: isMore ? this.data.cursor : "",
    });
    if (!token) return;
    this.setData({ busy: true, error: "", errorRef: "", authState: "" });
    try {
      let p;
      let rawList = [];
      if (token.stateFilter === "PENDING_PAYMENT" && !token.more) {
        const [pendingRes, freightConfirmRes, freightQuoteRes] = await Promise.all([
          api.request(
            "/api/query?" +
              ui.query({
                view: "orders",
                scope: "buyer",
                state: "PENDING_PAYMENT",
                cursor: "",
              }),
          ),
          Promise.resolve()
            .then(() =>
              api.request(
                "/api/query?" +
                  ui.query({
                    view: "orders",
                    scope: "buyer",
                    state: "AWAITING_FREIGHT_CONFIRM",
                  }),
              ),
            )
            .catch(() => ({ items: [] })),
          Promise.resolve()
            .then(() =>
              api.request(
                "/api/query?" +
                  ui.query({
                    view: "orders",
                    scope: "buyer",
                    state: "AWAITING_FREIGHT_QUOTE",
                  }),
              ),
            )
            .catch(() => ({ items: [] })),
        ]);
        p = pendingRes;
        rawList = ordersHub.appendUniqueOrders(
          (pendingRes && pendingRes.items) || [],
          (freightConfirmRes && freightConfirmRes.items) || [],
        );
        rawList = ordersHub.appendUniqueOrders(
          rawList,
          (freightQuoteRes && freightQuoteRes.items) || [],
        );
        rawList.sort((a, b) => {
          const ta = Date.parse(String((a && a.createdAt) || "")) || 0;
          const tb = Date.parse(String((b && b.createdAt) || "")) || 0;
          return tb - ta;
        });
      } else {
        p = await api.request(
          "/api/query?" +
            ui.query({
              view: "orders",
              scope: "buyer",
              state: token.stateFilter,
              cursor: token.cursor,
            }),
        );
        rawList = (p && p.items) || [];
      }
      const live = api.session();
      if (
        !guard.isCurrentList(token) ||
        !live ||
        (live.userId || "") !== token.userId
      ) {
        return;
      }
      guard.finishListLoad(token);
      const decorated = rawList.map(decorateOrder);
      const nextItems = token.more
        ? ordersHub.appendUniqueOrders(this.data.items, decorated)
        : decorated;
      this.setData({
        items: nextItems,
        cursor: (p && p.nextCursor) || "",
        loaded: true,
        busy: false,
      });
      this.prefetchOrderThumbs(decorated, token);
    } catch (e) {
      if (!guard.isCurrentList(token)) {
        return;
      }
      const live = api.session();
      if (live && (live.userId || "") !== token.userId) {
        return;
      }
      if (!live && !(e && e.loginRequired)) {
        guard.finishListLoad(token);
        this.setData({ busy: false });
        return;
      }
      guard.finishListLoad(token);
      this.setData({
        busy: false,
        error: (e && (e.message || e.errMsg)) || "操作失败",
        errorRef: (e && e.ref) || "",
        authState:
          e && e.loginRequired
            ? "LOGIN_REQUIRED"
            : e && e.forbidden
              ? "FORBIDDEN"
              : "",
      });
    }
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
  prefetchOrderThumbs(orders, token) {
    /** @type {Array<{orderId: string, evidenceId: string}>} */
    const entries = [];
    for (const ord of orders || []) {
      if (!ord || !ord.id) continue;
      for (const ln of ord.previewLines || []) {
        if (ln && ln.evidenceId && !ln.thumb) {
          entries.push({ orderId: ord.id, evidenceId: ln.evidenceId });
        }
      }
    }
    if (!entries.length) return Promise.resolve();
    return ui.prefetchOrderMedia(entries).then((resolved) => {
      if (!resolved || !Object.keys(resolved).length) return;
      const live = api.session && api.session();
      if (
        !live ||
        (live.userId || "") !== token.userId ||
        this.data.stateFilter !== token.stateFilter
      ) {
        return;
      }
      let changed = false;
      const nextItems = (this.data.items || []).map((ord) => {
        if (!ord || !ord.id) return ord;
        let ordChanged = false;
        const mapLine = (ln) => {
          if (!ln || ln.thumb || !ln.evidenceId) return ln;
          const hit = resolved[ord.id + ":" + ln.evidenceId];
          if (!hit) return ln;
          ordChanged = true;
          changed = true;
          return Object.assign({}, ln, { thumb: hit });
        };
        const nextLines = (ord.lines || []).map(mapLine);
        const nextPreviewLines = (ord.previewLines || []).map(mapLine);
        return ordChanged
          ? Object.assign({}, ord, {
              lines: nextLines,
              previewLines: nextPreviewLines,
            })
          : ord;
      });
      if (changed) {
        this.setData({ items: nextItems });
      }
    });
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
