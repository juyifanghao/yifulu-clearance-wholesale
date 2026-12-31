const ui = require("../../utils/ui");
const routes = require("../../utils/routes");
const capabilities = require("../../utils/capabilities");
const ordersHub = require("../../utils/ordersHub");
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
  { key: "ALL", code: "", label: "全部", stateFilter: "" },
  { key: "PENDING_PAYMENT", code: "PENDING_PAYMENT", label: "待付款", stateFilter: "PENDING_PAYMENT" },
  { key: "ACTIVE", code: "ACTIVE", label: "待收提", stateFilter: "ACTIVE" },
  { key: "COMPLETED", code: "COMPLETED", label: "已完成", stateFilter: "COMPLETED" },
  { key: "QUOTES", code: "QUOTES", label: "议价", stateFilter: "" },
];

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
  const previewLines = lines.slice(0, 3).map((ln) => {
    const evidenceId = ui.snapshotImageId(ln);
    const thumb = ui.snapshotThumb(ln, o.id);
    return {
      lineId: ln.lineId || "",
      orderId: o.id || "",
      evidenceId,
      thumb: thumb || "",
      title: ln.title || "采购商品",
      quantity: Number(ln.quantity || 0),
      goodsText: ui.money(ln.goodsCents),
    };
  });
  const thumbEntries = previewLines.map((ln) =>
    Object.assign({}, ln, {
      thumb:
        ln.thumb ||
        routes.resolveFallbackProductImage(
          { title: ln.title, scene: o.scene },
          o.scene,
        ),
    }),
  );
  const totalQty = lines.reduce(
    (sum, ln) => sum + Math.max(0, Number((ln && ln.quantity) || 0)),
    0,
  );
  const refundedCents = calcOrderRefundedCents(o);
  const rb = (o && o.refundBudget) || {};
  const heldFromMap =
    Object.keys(rb.heldCents || {}).reduce(
      (s, k) => s + Number(rb.heldCents[k] || 0),
      0,
    ) + Number(rb.freightHeld || 0);
  const heldRefundCents = Math.max(
    0,
    calcOrderHeldRefundCents(o),
    Number(rb.held || 0) || 0,
    Number((o && o.refundHeldCents) || 0) || 0,
    heldFromMap,
  );
  const hasAfterSalesHold = heldRefundCents > 0;
  const totalCents = Math.max(0, Number(o.totalCents || 0));
  const netCents = Math.max(0, totalCents - refundedCents);
  const netParts = ui.priceParts(netCents);
  const invoice = (invoiceByOrderId && invoiceByOrderId[o.id]) || null;
  const hasIssuedInvoice = Boolean(invoice && invoice.state === "ISSUED");
  const isPickup = Boolean(o.delivery && o.delivery.method === "PICKUP");
  const pickupInfo = (pickupByOrderId && pickupByOrderId[o.id]) || null;
  const refinedActive = o.state === "ACTIVE" ? ui.orderStateText(o) : "";
  const displayState =
    o.state === "ACTIVE" ? refinedActive : ui.state(o.state);
  const isPendingPay =
    o.state === "PENDING_PAYMENT" ||
    o.state === "AWAITING_FREIGHT_QUOTE" ||
    o.state === "AWAITING_FREIGHT_CONFIRM";
  const isClearance = o.scene === "CLEARANCE";
  const payExpired = isOrderPaymentExpired(o);
  const canShowPickupCodeShortcut =
    o.state === "ACTIVE" &&
    isPickup &&
    refinedActive === "待自提" &&
    !hasAfterSalesHold;
  const primaryAction =
    o.state === "AWAITING_FREIGHT_CONFIRM"
      ? "确认运费"
      : o.state === "PENDING_PAYMENT"
        ? "去支付"
        : canShowPickupCodeShortcut
          ? "查看提货码"
          : o.state === "ACTIVE" && refinedActive === "待收货"
            ? "确认收货"
            : "查看详情";
  const isPrimaryHighlight =
    o.state === "AWAITING_FREIGHT_CONFIRM" ||
    o.state === "PENDING_PAYMENT" ||
    canShowPickupCodeShortcut ||
    (o.state === "ACTIVE" && refinedActive === "待收货");

  return {
    id: o.id || "",
    shortNo: "#" + ui.shortId(o.id),
    scene: o.scene || "",
    sceneText: o.scene ? ui.label("sceneShort", o.scene) : "",
    state: o.state || "",
    stateText:
      hasIssuedInvoice && o.state === "COMPLETED"
        ? "已完成 · 已开票"
        : displayState,
    subStatusText: refinedActive,
    primaryAction,
    isPrimaryHighlight,
    hasAfterSalesHold,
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
    previewLines,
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
    pickupCode: hasAfterSalesHold ? "" : pickupInfo ? pickupInfo.code : "",
    pickupCodeDisplay: hasAfterSalesHold
      ? ""
      : pickupInfo
        ? formatPickupCodeDisplay(pickupInfo.code)
        : "",
    pickupPointName: (o.delivery && o.delivery.pickupPointName) || "",
    canOpenInvoice:
      o.paymentState === "PAID" &&
      (o.state === "COMPLETED" || (o.state === "ACTIVE" && netCents > 0)),
    canOpenPartialClaim:
      o.state === "COMPLETED" &&
      isClearance &&
      heldRefundCents === 0 &&
      netCents > 0,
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
    loaded: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    userId: "",
    wholesaleEnabled: true,
    clearanceEnabled: true,
    healthChecked: false,
    tabs: ORDER_TABS,
    activeTab: "ALL",
    stateFilter: "",
    tabCounts: {},
    quoteBadge: 0,
    quoteTargetUrl: routes.ROUTES.QUOTES,
    aftersalesBadge: 0,
    items: [],
    cursor: "",
    nextCursor: "",
    hasMore: false,
    quotes: [],
    appointments: [],
    quotesEmpty: false,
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
    const api = ui.api;
    if (!api || typeof api.request !== "function") return Promise.resolve();
    let req;
    try {
      req = force
        ? api.request("/api/health", "GET", undefined, {}, { forceRefresh: true })
        : api.request("/api/health");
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
    const guard = ordersHub.createOrdersLoadGuard();
    this._guard = guard;
    pageGuards.set(this, guard);
    this._invoiceMap = Object.create(null);
    this._pickupMap = Object.create(null);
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
    const guard = this._guard || ensureGuard(this);
    this._guard = guard;
    const intent =
      typeof ui.consumeTabIntent === "function"
        ? ui.consumeTabIntent(routes.ROUTES.ORDERS)
        : null;
    const mappedTab = mapIntentToTabKey(intent);
    if (mappedTab && mappedTab !== this.data.activeTab) {
      const meta = ORDER_TABS.find((t) => t.key === mappedTab);
      this.setData({
        activeTab: mappedTab,
        stateFilter: meta ? meta.stateFilter : "",
      });
    }

    const s = ui.api.session();
    if (!s || !s.userId) {
      guard.invalidateAll("");
      if (typeof ui.refreshCartBadge === "function") ui.refreshCartBadge();
      this.setData(
        Object.assign(
          {
            loggedIn: false,
            loading: false,
            loaded: false,
            busy: false,
            userId: "",
            stateFilter: "",
            activeTab: "ALL",
            items: [],
            quotes: [],
            appointments: [],
            cursor: "",
            nextCursor: "",
            hasMore: false,
            error: "",
            errorRef: "",
            authState: "LOGIN_REQUIRED",
          },
          ordersHub.emptyOrdersHubPatch(),
        ),
      );
      return;
    }

    const uid = s.userId || "";
    const switchedAccount =
      guard.syncActor(uid) || Boolean(this.data.userId && this.data.userId !== uid);
    const patch = {
      loggedIn: true,
      userId: uid,
      error: "",
      errorRef: "",
      authState: "",
    };
    if (switchedAccount) {
      this._invoiceMap = Object.create(null);
      this._pickupMap = Object.create(null);
      Object.assign(
        patch,
        {
          stateFilter: "",
          activeTab: "ALL",
          items: [],
          quotes: [],
          appointments: [],
          cursor: "",
          nextCursor: "",
          hasMore: false,
          loaded: false,
          busy: false,
        },
        ordersHub.emptyOrdersHubPatch(),
      );
    }
    this.setData(patch);
    if (typeof ui.refreshCartBadge === "function") ui.refreshCartBadge();
    this.loadHubBadges();
    if (this.data.activeTab === "QUOTES") {
      this.loadQuotesAndAppointments();
    } else {
      this.load(false);
    }
  },

  onPullDownRefresh() {
    this.loadHubBadges();
    const task =
      this.data.activeTab === "QUOTES"
        ? this.loadQuotesAndAppointments()
        : this.load(false);
    return Promise.resolve(task).finally(() => {
      if (typeof wx !== "undefined" && typeof wx.stopPullDownRefresh === "function") {
        wx.stopPullDownRefresh();
      }
    });
  },

  onReachBottom() {
    if (this.data.activeTab === "QUOTES") return;
    if (!this.data.cursor && !this.data.nextCursor) return;
    this.load(true);
  },

  loadHubBadges() {
    const api = ui.api;
    const s = api && typeof api.session === "function" ? api.session() : null;
    const uid = (s && s.userId) || "";
    if (!uid || !api || typeof api.request !== "function") {
      return Promise.resolve();
    }
    const guard = this._guard || ensureGuard(this);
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

  pickTab(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    let tabMeta = null;
    if (ds.key) {
      tabMeta = ORDER_TABS.find((t) => t.key === ds.key) || ORDER_TABS[0];
    } else if (ds.code !== undefined) {
      const code = String(ds.code || "");
      tabMeta =
        ORDER_TABS.find((t) => t.code === code || t.stateFilter === code) ||
        ORDER_TABS[0];
    } else {
      tabMeta = ORDER_TABS[0];
    }
    const guard = this._guard || ensureGuard(this);
    this._guard = guard;
    guard.invalidateList();
    this.setData({
      activeTab: tabMeta.key,
      stateFilter: tabMeta.stateFilter,
      error: "",
      errorRef: "",
      cursor: "",
      nextCursor: "",
      hasMore: false,
      items: [],
    });
    if (tabMeta.key === "QUOTES") {
      return this.loadQuotesAndAppointments();
    }
    return this.load(false);
  },

  refresh() {
    return this.load(false);
  },

  more() {
    return this.load(true);
  },

  async load(more) {
    const api = ui.api;
    const s = api.session();
    if (!s || !s.userId) {
      this.setData({
        loggedIn: false,
        loading: false,
        busy: false,
        authState: "LOGIN_REQUIRED",
      });
      return;
    }
    const guard = this._guard || ensureGuard(this);
    this._guard = guard;
    const stateFilter =
      this.data.stateFilter !== undefined ? this.data.stateFilter : "";
    const curCursor = more ? this.data.cursor || this.data.nextCursor || "" : "";
    const token = guard.beginListLoad({
      userId: s.userId,
      stateFilter,
      more: Boolean(more),
      cursor: curCursor,
    });
    if (!token) return;

    this.setData(
      token.more
        ? { loadingMore: true, busy: true, error: "", errorRef: "" }
        : {
            loading: !this.data.items.length,
            busy: true,
            error: "",
            errorRef: "",
          },
    );

    try {
      let p;
      let rawList;
      if (!token.more && token.stateFilter === "PENDING_PAYMENT") {
        const [pendingRes, freightConfirmRes, freightQuoteRes] =
          await Promise.all([
            api.request(
              "/api/query?" +
                ui.query({
                  view: "orders",
                  scope: "buyer",
                  state: "PENDING_PAYMENT",
                }),
            ),
            api.request(
              "/api/query?" +
                ui.query({
                  view: "orders",
                  scope: "buyer",
                  state: "AWAITING_FREIGHT_CONFIRM",
                }),
            ),
            api.request(
              "/api/query?" +
                ui.query({
                  view: "orders",
                  scope: "buyer",
                  state: "AWAITING_FREIGHT_QUOTE",
                }),
            ),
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
        const params = {
          view: "orders",
          scope: "buyer",
        };
        if (token.stateFilter) params.state = token.stateFilter;
        if (token.cursor) params.cursor = token.cursor;
        p = await api.request("/api/query?" + ui.query(params));
        rawList = (p && Array.isArray(p.items) && p.items) || [];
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
      const decorated = rawList.map((row) =>
        decorateOrderRow(row, this._invoiceMap || {}, this._pickupMap || {}),
      );
      const nextCursor = (p && p.nextCursor) || "";
      /** @type {Record<string, any>} */
      const patch = {
        loading: false,
        loadingMore: false,
        busy: false,
        loaded: true,
        cursor: nextCursor,
        nextCursor,
        hasMore: Boolean(nextCursor),
      };
      if (token.more && this.data.items.length > 0) {
        const existingIds = new Set(this.data.items.map((x) => x && x.id));
        let nextIdx = this.data.items.length;
        for (const row of decorated) {
          if (row && row.id && !existingIds.has(row.id)) {
            existingIds.add(row.id);
            patch["items[" + nextIdx + "]"] = row;
            nextIdx += 1;
          }
        }
      } else {
        patch.items = decorated;
      }
      this.setData(patch);
      this.prefetchMediaForOrders(decorated, token);
    } catch (e) {
      if (!guard.isCurrentList(token)) return;
      const live = api.session();
      if (live && (live.userId || "") !== token.userId) return;
      guard.finishListLoad(token);
      const loginReq = Boolean(e && e.loginRequired);
      this.setData({
        loading: false,
        loadingMore: false,
        busy: false,
        loggedIn: !loginReq,
        error: loginReq
          ? ""
          : (e && (e.message || e.errMsg)) || "订单加载失败，请重试",
        errorRef: (e && e.ref) || "",
        authState: loginReq
          ? "LOGIN_REQUIRED"
          : e && e.forbidden
            ? "FORBIDDEN"
            : "",
      });
    }
  },

  async prefetchMediaForOrders(orders, token) {
    /** @type {Array<{orderId: string, evidenceId: string}>} */
    const entries = [];
    for (const o of orders || []) {
      for (const ln of o.previewLines || []) {
        if (ln.orderId && ln.evidenceId) {
          entries.push({ orderId: ln.orderId, evidenceId: ln.evidenceId });
        }
      }
    }
    if (!entries.length || typeof ui.prefetchOrderMedia !== "function") return;
    const resolved = await ui.prefetchOrderMedia(entries);
    if (!resolved || !Object.keys(resolved).length) return;
    const guard = this._guard || ensureGuard(this);
    const live = ui.api.session && ui.api.session();
    if (!live || (live.userId || "") !== token.userId) return;
    if (this.data.stateFilter !== token.stateFilter) return;
    /** @type {Record<string, string>} */
    const patch = {};
    let changed = false;
    const list = this.data.items || [];
    for (let i = 0; i < list.length; i += 1) {
      const o = list[i];
      if (!o) continue;
      const preview = o.previewLines || [];
      for (let j = 0; j < preview.length; j += 1) {
        const ln = preview[j];
        const key = ln.orderId + ":" + ln.evidenceId;
        if (resolved[key] && resolved[key] !== ln.thumb) {
          patch["items[" + i + "].previewLines[" + j + "].thumb"] = resolved[key];
          changed = true;
        }
      }
      const thumbs = o.thumbs || [];
      for (let k = 0; k < thumbs.length; k += 1) {
        const th = thumbs[k];
        const key = th.orderId + ":" + th.evidenceId;
        if (resolved[key] && resolved[key] !== th.thumb) {
          patch["items[" + i + "].thumbs[" + k + "].thumb"] = resolved[key];
          changed = true;
        }
      }
    }
    if (changed && guard.isCurrentList(token)) {
      this.setData(patch);
    }
  },

  async loadQuotesAndAppointments() {
    this.setData({ loading: true, error: "" });
    try {
      const [qRes, aRes] = await Promise.allSettled([
        ui.api.all("quotes", { enrich: "true" }),
        ui.api.all("appointments", { enrich: "true" }),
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
      await ui.api.command("quotation.accept", { quotationId: id });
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

  onOrderThumbError(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
    const orderId = ds.orderId || "";
    const idx = Number(ds.index);
    if (!orderId || Number.isNaN(idx) || idx < 0) return;
    const EMPTY_BOX = "/assets/icons/empty-box.png";
    /** @type {Record<string, any>} */
    const patch = {};
    let changed = false;
    const list = this.data.items || [];
    for (let i = 0; i < list.length; i += 1) {
      const o = list[i];
      if (!o || o.id !== orderId) continue;
      const thumbs = Array.isArray(o.thumbs) ? o.thumbs : [];
      const th = thumbs[idx];
      if (!th) continue;
      let nextThumb = "";
      if (!th._fallbackTried) {
        const resolved = ui.resolveFallbackProductImage(
          { title: th.title, scene: o.scene },
          o.scene,
        );
        nextThumb = resolved && resolved !== th.thumb ? resolved : EMPTY_BOX;
      } else if (th.thumb !== EMPTY_BOX) {
        nextThumb = EMPTY_BOX;
      } else {
        continue;
      }
      patch["items[" + i + "].thumbs[" + idx + "].thumb"] = nextThumb;
      patch["items[" + i + "].thumbs[" + idx + "]._fallbackTried"] = true;
      changed = true;
    }
    if (changed) {
      this.setData(patch);
    }
  },

  goLogin() {
    ui.go(routes.ROUTES.LOGIN + "?redirect=" + encodeURIComponent(routes.ROUTES.ORDERS));
  },

  goHome() {
    ui.go(routes.ROUTES.HOME);
  },

  goClearance() {
    ui.go(routes.ROUTES.CLEARANCE);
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
