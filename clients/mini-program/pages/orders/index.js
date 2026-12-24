const api = require("../../utils/api");
const ui = require("../../utils/ui");
const routes = require("../../utils/routes");
const {
  createOrdersLoadGuard,
  appendUniqueOrders,
  fetchBuyerOrdersHubSummary,
} = require("../../utils/ordersHub");
const {
  calcOrderRefundedCents,
  calcOrderHeldRefundCents,
  isOrderPaymentExpired,
} = require("../../utils/orderView");
const {
  CHECKOUT_SELECTIONS_KEY,
  CHECKOUT_FROM_CART_KEY,
} = require("../../utils/checkoutContext");

const ORDER_TABS = [
  { key: "ALL", label: "全部", stateFilter: "" },
  { key: "PENDING_PAYMENT", label: "待付款", stateFilter: "PENDING_PAYMENT" },
  { key: "ACTIVE", label: "待自提·收货", stateFilter: "ACTIVE" },
  { key: "COMPLETED", label: "已完成·开票", stateFilter: "COMPLETED" },
  { key: "QUOTES", label: "议价·看货", stateFilter: "" },
];

function formatPickupCodeDisplay(raw) {
  const code = String(raw || "").trim();
  if (/^\d{8}$/.test(code)) {
    return code.slice(0, 4) + "-" + code.slice(4);
  }
  return code;
}

function decorateOrderRow(raw, invoiceByOrderId, pickupByOrderId) {
  const o = raw || {};
  const lines = Array.isArray(o.lines) ? o.lines : [];
  const firstLine = lines[0] || null;
  const thumbEntries = lines.slice(0, 3).map((ln) => {
    const evidenceId = ui.snapshotImageId(ln);
    const thumb = ui.snapshotThumb(ln, o.id);
    return {
      lineId: ln.lineId || "",
      orderId: o.id || "",
      evidenceId,
      thumb:
        thumb ||
        routes.resolveFallbackProductImage(
          { title: ln.title, scene: o.scene },
          o.scene,
        ),
      title: ln.title || "采购商品",
      quantity: Number(ln.quantity || 0),
    };
  });
  const totalQty = lines.reduce((sum, ln) => sum + Math.max(0, Number((ln && ln.quantity) || 0)), 0);
  const refundedCents = calcOrderRefundedCents(o);
  const heldRefundCents = calcOrderHeldRefundCents(o);
  const totalCents = Math.max(0, Number(o.totalCents || 0));
  const netCents = Math.max(0, totalCents - refundedCents);
  const netParts = ui.priceParts(netCents);
  const invoice = invoiceByOrderId[o.id] || null;
  const hasIssuedInvoice = Boolean(invoice && invoice.state === "ISSUED");
  const isPickup = Boolean(o.delivery && o.delivery.method === "PICKUP");
  const pickupInfo = pickupByOrderId[o.id] || null;
  const displayState =
    o.state === "ACTIVE" ? ui.orderStateText(o) : ui.state(o.state);
  const isPendingPay =
    o.state === "PENDING_PAYMENT" ||
    o.state === "AWAITING_FREIGHT_QUOTE" ||
    o.state === "AWAITING_FREIGHT_CONFIRM";
  const isClearance = o.scene === "CLEARANCE";
  const payExpired = isOrderPaymentExpired(o);

  return {
    id: o.id || "",
    shortNo: "#" + ui.shortId(o.id),
    scene: o.scene || "",
    sceneText: o.scene ? ui.label("sceneShort", o.scene) : "",
    state: o.state || "",
    stateText: hasIssuedInvoice && o.state === "COMPLETED" ? "已签收 · 已开专票" : displayState,
    isPendingPay,
    payExpired,
    isActive: o.state === "ACTIVE",
    isCompleted: o.state === "COMPLETED",
    isPickup,
    isClearance,
    hasIssuedInvoice,
    title: firstLine
      ? firstLine.title + (lines.length > 1 ? " 等" + lines.length + "款" : "")
      : "采购订单",
    totalQty,
    lineCount: lines.length,
    thumbs: thumbEntries,
    createdText: ui.timeText(o.createdAt),
    totalCents,
    refundedCents,
    refundedText: refundedCents > 0 ? ui.money(refundedCents) : "",
    heldRefundCents,
    heldRefundText: heldRefundCents > 0 ? ui.money(heldRefundCents) : "",
    netCents,
    netText: netParts.text,
    netInt: netParts.int,
    netDec: netParts.dec,
    pickupCode: heldRefundCents > 0 ? "" : pickupInfo ? pickupInfo.code : "",
    pickupCodeDisplay:
      heldRefundCents > 0
        ? ""
        : pickupInfo
          ? formatPickupCodeDisplay(pickupInfo.code)
          : "",
    pickupPointName: (o.delivery && o.delivery.pickupPointName) || "",
    canOpenInvoice:
      o.paymentState === "PAID" &&
      (o.state === "COMPLETED" || (o.state === "ACTIVE" && netCents > 0)),
    canOpenPartialClaim:
      o.state === "COMPLETED" && isClearance && heldRefundCents === 0 && netCents > 0,
  };
}

function decorateQuoteRow(q) {
  const safe = q || {};
  const totalParts = ui.priceParts(safe.goodsTotalCents || 0);
  const canAccept = safe.state === "QUOTED" || safe.state === "ISSUED";
  return {
    id: safe.id || "",
    shortNo: "#" + ui.shortId(safe.id),
    lotId: safe.lotId || "",
    quantity: Number(safe.quantity || 0),
    saleMode: safe.saleMode || "",
    saleModeText: ui.label("saleMode", safe.saleMode) || "清仓",
    goodsTotalCents: Number(safe.goodsTotalCents || 0),
    totalInt: totalParts.int,
    totalDec: totalParts.dec,
    totalText: totalParts.text,
    state: safe.state || "",
    stateText: ui.state(safe.state),
    message: safe.message || "",
    orderId: safe.orderId || "",
    createdText: ui.timeText(safe.createdAt),
    expiresText: ui.timeText(safe.expiresAt),
    canAccept,
  };
}

function decorateAppointmentRow(a) {
  const safe = a || {};
  return {
    id: safe.id || "",
    shortNo: "#" + ui.shortId(safe.id),
    lotId: safe.lotId || "",
    state: safe.state || "",
    stateText: ui.label("appointmentState", safe.state) || ui.state(safe.state),
    requestedText: ui.timeText(safe.requestedAt),
    message: safe.message || "",
    reply: safe.reply || "",
    isAccepted: safe.state === "ACCEPTED",
  };
}

function mapIntentToTabKey(params) {
  if (!params || typeof params !== "object") return "";
  const raw = String(params.tab || params.state || "").toUpperCase();
  if (!raw) return "";
  if (raw === "QUOTES" || raw === "APPOINTMENTS" || raw === "QUOTE") return "QUOTES";
  if (raw === "PENDING_PAYMENT" || raw === "PENDING" || raw === "UNPAID") return "PENDING_PAYMENT";
  if (raw === "ACTIVE" || raw === "SHIPPING" || raw === "PICKUP" || raw === "RECEIVE") return "ACTIVE";
  if (raw === "COMPLETED" || raw === "DONE" || raw === "INVOICE") return "COMPLETED";
  if (raw === "ALL") return "ALL";
  return "";
}

Page({
  _guard: null,
  _invoiceMap: null,
  _pickupMap: null,

  data: {
    loggedIn: false,
    loading: false,
    loadingMore: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    tabs: ORDER_TABS,
    activeTab: "ALL",
    tabCounts: {},
    quoteBadge: 0,
    aftersalesBadge: 0,
    orders: [],
    nextCursor: "",
    hasMore: false,
    quotes: [],
    appointments: [],
    quotesEmpty: false,
  },

  onLoad() {
    this._guard = createOrdersLoadGuard();
    this._invoiceMap = Object.create(null);
    this._pickupMap = Object.create(null);
  },

  onShow() {
    if (!this._guard) {
      this._guard = createOrdersLoadGuard();
    }
    const intent = ui.consumeTabIntent(routes.ROUTES.ORDERS);
    const mappedTab = mapIntentToTabKey(intent);
    if (mappedTab && mappedTab !== this.data.activeTab) {
      this.setData({ activeTab: mappedTab });
    }
    this.refreshAll();
  },

  onPullDownRefresh() {
    this.refreshAll().finally(() => {
      if (typeof wx.stopPullDownRefresh === "function") {
        wx.stopPullDownRefresh();
      }
    });
  },

  onReachBottom() {
    if (this.data.activeTab === "QUOTES") return;
    if (!this.data.hasMore || this.data.loadingMore || !this.data.nextCursor) return;
    this.loadOrders(true);
  },

  async refreshAll() {
    const s = api.session();
    if (!s || !s.token || !s.userId) {
      this._guard.invalidateAll("");
      this.setData({
        loggedIn: false,
        loading: false,
        orders: [],
        quotes: [],
        appointments: [],
        nextCursor: "",
        hasMore: false,
        error: "",
      });
      return;
    }
    const switched = this._guard.syncActor(s.userId);
    if (switched) {
      this._invoiceMap = Object.create(null);
      this._pickupMap = Object.create(null);
      this.setData({ orders: [], quotes: [], appointments: [], nextCursor: "", hasMore: false });
    }
    this.setData({ loggedIn: true, error: "", authState: "" });
    this.loadSummary();
    if (this.data.activeTab === "QUOTES") {
      await this.loadQuotesAndAppointments();
    } else {
      await this.loadOrders(false);
    }
  },

  async loadSummary() {
    const s = api.session();
    if (!s || !s.userId) return;
    const token = this._guard.beginSummaryLoad(s.userId);
    if (!token) return;
    try {
      const patch = await fetchBuyerOrdersHubSummary(api);
      if (!this._guard.isCurrentSummary(token)) return;
      this.setData({
        tabCounts: patch.tabCounts || {},
        quoteBadge: patch.quoteBadge || 0,
        aftersalesBadge: patch.aftersalesBadge || 0,
      });
    } catch (ignored) {}
  },

  pickTab(e) {
    const key = e.currentTarget.dataset.key || "ALL";
    if (key === this.data.activeTab) return;
    this._guard.invalidateList();
    this.setData({
      activeTab: key,
      error: "",
      nextCursor: "",
      hasMore: false,
    });
    if (!this.data.loggedIn) return;
    if (key === "QUOTES") {
      this.loadQuotesAndAppointments();
    } else {
      this.setData({ orders: [] });
      this.loadOrders(false);
    }
  },

  async loadOrders(more) {
    const s = api.session();
    if (!s || !s.userId) return;
    const tabMeta = ORDER_TABS.find((t) => t.key === this.data.activeTab) || ORDER_TABS[0];
    const token = this._guard.beginListLoad({
      userId: s.userId,
      stateFilter: tabMeta.stateFilter,
      more,
      cursor: more ? this.data.nextCursor : "",
    });
    if (!token) return;

    this.setData(
      more
        ? { loadingMore: true, error: "" }
        : { loading: !this.data.orders.length, error: "" },
    );

    try {
      const params = {
        view: "orders",
        scope: "buyer",
      };
      if (tabMeta.stateFilter) params.state = tabMeta.stateFilter;
      if (more && token.cursor) params.cursor = token.cursor;

      const page = await api.request("/api/query?" + ui.query(params));
      if (!this._guard.isCurrentList(token)) return;
      const rawItems = (page && Array.isArray(page.items) && page.items) || [];
      const nextCursor = (page && page.nextCursor) || "";

      if (!more) {
        try {
          const invList = await api.all("invoices");
          const invMap = Object.create(null);
          for (const inv of invList || []) {
            if (inv && inv.orderId) invMap[inv.orderId] = inv;
          }
          this._invoiceMap = invMap;
        } catch (ignored) {}
      }

      if (!this._guard.isCurrentList(token)) return;
      const decoratedBatch = rawItems.map((row) =>
        decorateOrderRow(row, this._invoiceMap, this._pickupMap),
      );
      const merged = more
        ? appendUniqueOrders(this.data.orders, decoratedBatch)
        : decoratedBatch;

      this.setData({
        loading: false,
        loadingMore: false,
        orders: merged,
        nextCursor,
        hasMore: Boolean(nextCursor),
      });

      this.prefetchMediaForOrders(decoratedBatch, token);
      this.prefetchPickupCodes(rawItems, token);
    } catch (e) {
      if (!this._guard.isCurrentList(token)) return;
      const loginReq = Boolean(e && e.loginRequired);
      this.setData({
        loading: false,
        loadingMore: false,
        loggedIn: !loginReq,
        error: loginReq ? "" : (e && e.message) || "订单加载失败，请重试",
        errorRef: (e && e.ref) || "",
        authState: loginReq ? "LOGIN_REQUIRED" : "",
      });
    } finally {
      this._guard.finishListLoad(token);
    }
  },

  async prefetchMediaForOrders(orders, token) {
    const entries = [];
    for (const o of orders || []) {
      for (const th of o.thumbs || []) {
        if (th.orderId && th.evidenceId) {
          entries.push({ orderId: th.orderId, evidenceId: th.evidenceId });
        }
      }
    }
    if (!entries.length) return;
    const resolved = await ui.prefetchOrderMedia(entries);
    if (!this._guard.isCurrentList(token) || !resolved) return;
    let changed = false;
    const nextOrders = (this.data.orders || []).map((o) => {
      let rowChanged = false;
      const nextThumbs = (o.thumbs || []).map((th) => {
        const key = th.orderId + ":" + th.evidenceId;
        if (resolved[key] && resolved[key] !== th.thumb) {
          rowChanged = true;
          changed = true;
          return Object.assign({}, th, { thumb: resolved[key] });
        }
        return th;
      });
      return rowChanged ? Object.assign({}, o, { thumbs: nextThumbs }) : o;
    });
    if (changed) {
      this.setData({ orders: nextOrders });
    }
  },

  async prefetchPickupCodes(rawOrders, token) {
    const pickupOrderIds = (rawOrders || [])
      .filter((o) => o && o.state === "ACTIVE" && o.delivery && o.delivery.method === "PICKUP")
      .map((o) => o.id)
      .filter((id) => id && !this._pickupMap[id]);
    if (!pickupOrderIds.length) return;
    try {
      const shipments = await api.all("shipments");
      if (!this._guard.isCurrentList(token)) return;
      const readyByOrder = Object.create(null);
      for (const sh of shipments || []) {
        if (
          sh &&
          sh.method === "PICKUP" &&
          sh.state === "READY" &&
          pickupOrderIds.includes(sh.orderId) &&
          !readyByOrder[sh.orderId]
        ) {
          readyByOrder[sh.orderId] = sh;
        }
      }
      const entries = Object.entries(readyByOrder);
      if (!entries.length) return;
      const settled = await Promise.allSettled(
        entries.map(async ([orderId, sh]) => {
          const res = await api.request("/api/pickup-code/" + encodeURIComponent(sh.id));
          return { orderId, code: (res && res.code) || "" };
        }),
      );
      if (!this._guard.isCurrentList(token)) return;
      let changed = false;
      for (const r of settled) {
        if (r.status === "fulfilled" && r.value && r.value.code) {
          this._pickupMap[r.value.orderId] = { code: r.value.code };
          changed = true;
        }
      }
      if (!changed) return;
      const nextOrders = (this.data.orders || []).map((o) => {
        if (Number(o.heldRefundCents || 0) > 0) return o;
        const hit = this._pickupMap[o.id];
        if (!hit || !hit.code) return o;
        return Object.assign({}, o, {
          pickupCode: hit.code,
          pickupCodeDisplay: formatPickupCodeDisplay(hit.code),
        });
      });
      this.setData({ orders: nextOrders });
    } catch (ignored) {}
  },

  async loadQuotesAndAppointments() {
    this.setData({ loading: true, error: "" });
    try {
      const [qRes, aRes] = await Promise.allSettled([
        api.all("quotes"),
        api.all("appointments"),
      ]);
      const quotes =
        qRes.status === "fulfilled" && Array.isArray(qRes.value)
          ? qRes.value.map(decorateQuoteRow)
          : [];
      const appointments =
        aRes.status === "fulfilled" && Array.isArray(aRes.value)
          ? aRes.value.map(decorateAppointmentRow)
          : [];
      this.setData({
        loading: false,
        quotes,
        appointments,
        quotesEmpty: quotes.length === 0 && appointments.length === 0,
      });
    } catch (e) {
      this.setData({
        loading: false,
        error: (e && e.message) || "议价与看货记录加载失败",
      });
    }
  },

  acceptQuoteToOrder(e) {
    const id = e.currentTarget.dataset.id || "";
    const quote = (this.data.quotes || []).find((q) => q.id === id);
    if (!quote) return;
    if (!quote.canAccept) {
      wx.showToast({ title: "当前议价单不可转单", icon: "none" });
      return;
    }
    return ui.run(this, async () => {
      await api.command("quotation.accept", { quotationId: id });
      wx.setStorageSync(CHECKOUT_SELECTIONS_KEY, [
        {
          listingId: quote.lotId,
          quantity: quote.quantity,
          quotationId: id,
        },
      ]);
      wx.setStorageSync(CHECKOUT_FROM_CART_KEY, false);
      ui.go(routes.ROUTES.CHECKOUT);
    });
  },

  copyPickupCode(e) {
    const code = e.currentTarget.dataset.code || "";
    if (!code) return;
    ui.copyText(code, "已复制8位自提核销码");
  },

  goLogin() {
    ui.go(routes.ROUTES.LOGIN + "?redirect=" + encodeURIComponent(routes.ROUTES.ORDERS));
  },

  goHome() {
    ui.go(routes.ROUTES.HOME);
  },

  goOrderDetail(e) {
    const id = e.currentTarget.dataset.id || "";
    if (!id) return;
    ui.go(routes.ROUTES.ORDER + "?id=" + encodeURIComponent(id));
  },

  goAfterSales(e) {
    const id = e.currentTarget.dataset.id || "";
    if (!id) return;
    ui.go(routes.ROUTES.AFTERSALES + "?orderId=" + encodeURIComponent(id));
  },

  goInvoices(e) {
    const id = e.currentTarget.dataset.id || "";
    if (!id) return;
    ui.go(routes.ROUTES.INVOICES + "?orderId=" + encodeURIComponent(id));
  },

  goQuotesCenter() {
    ui.go(routes.ROUTES.QUOTES);
  },
});
