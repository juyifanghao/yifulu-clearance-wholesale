const ui = require("../../utils/ui");
const clearanceValidity = require("../../utils/clearanceValidity");
const { api, run, money, state } = ui;

function isAppointmentRecord(x) {
  if (!x || typeof x !== "object") return false;
  if (x.goodsTotalCents !== undefined) return false;
  return (
    x.requestedAt !== undefined ||
    x.reply !== undefined ||
    String(x.id || "").startsWith("apt")
  );
}

function resolveQuoteItemValidity(item, nowMs) {
  const base = clearanceValidity.resolveQuoteValidity(item, nowMs);
  const q = item || {};
  const rawState = String(q.state || "").trim().toUpperCase();
  const rawReason = String(q._invalidReason || "").trim().toUpperCase();
  if (rawState !== "CONSUMED" && rawState !== "WITHDRAWN") {
    if (rawReason === "OUT_OF_STOCK") {
      return Object.assign({}, base, {
        effectiveState: "INVALIDATED",
        invalidReason: "OUT_OF_STOCK",
        actionable: false,
        canOrder: false,
        canWithdraw: false,
        countsAsPendingInquiry: false,
        canAcceptAndBuy: false,
        canBuy: false,
        stateText: "已售罄失效",
        stateTone: "muted",
        invalidHint: "当前清仓批次已被抢订售罄或剩余可售库存不足，暂无法接受报价下单",
      });
    }
    if (
      q._actionable === false &&
      base.effectiveState !== "EXPIRED" &&
      base.effectiveState !== "INVALIDATED"
    ) {
      return Object.assign({}, base, {
        effectiveState: "INVALIDATED",
        actionable: false,
        canOrder: false,
        canWithdraw: false,
        countsAsPendingInquiry: false,
        canAcceptAndBuy: false,
        canBuy: false,
        stateText: "批次暂不可售",
        stateTone: "muted",
        invalidHint:
          base.invalidHint || "当前清仓批次库存不足或暂不可售，原议价单暂不可下单",
      });
    }
  }
  return base;
}

function resolveAppointmentItemValidity(item, nowMs) {
  const a = item || {};
  const rawState = String(a.state || "REQUESTED").trim().toUpperCase();
  if (rawState === "DECLINED" || rawState === "CANCELLED") {
    return {
      stateText: ui.label("appointmentState", rawState) || state(rawState),
      stateTone: "muted",
      canCancel: false,
      invalidHint: "",
    };
  }

  const serverEffective = String(a._effectiveState || "").trim().toUpperCase();
  const serverReason = String(a._invalidReason || "").trim().toUpperCase();
  const reqMs = clearanceValidity.parseIsoTimestampMs(a.requestedAt);
  const timeExpired = reqMs !== null && reqMs <= nowMs;

  const lot = a._lot && typeof a._lot === "object" ? a._lot : null;
  const lotExpiresAtMs = clearanceValidity.parseIsoTimestampMs(lot && lot.expiresAt);
  const lotTimeExpired = lotExpiresAtMs !== null && lotExpiresAtMs <= nowMs;
  const lotListingState = String((lot && lot.listingState) || "").trim().toUpperCase();
  const lotUnpublished = lotListingState.length > 0 && lotListingState !== "PUBLISHED";
  const lotSoldOut = Boolean(lot && typeof lot.available === "number" && lot.available <= 0);
  const lotExpiredBeforeArrival =
    lotTimeExpired &&
    (!timeExpired ||
      (lotExpiresAtMs !== null && reqMs !== null && lotExpiresAtMs < reqMs));

  if (rawState === "ACCEPTED" || rawState === "CONFIRMED") {
    if (
      serverEffective === "EXPIRED" ||
      a._expired === true ||
      serverReason === "EXPIRED" ||
      serverReason === "LOT_EXPIRED" ||
      timeExpired ||
      lotTimeExpired
    ) {
      return {
        stateText: "看货已过时",
        stateTone: "muted",
        canCancel: false,
        invalidHint: "",
      };
    }
    if (
      serverEffective === "INVALIDATED" ||
      serverReason === "LOT_UNAVAILABLE" ||
      serverReason === "OUT_OF_STOCK" ||
      lotSoldOut ||
      lotUnpublished
    ) {
      const outOfStock =
        serverReason === "OUT_OF_STOCK" ||
        (serverReason !== "LOT_UNAVAILABLE" && lotSoldOut);
      return {
        stateText: outOfStock ? "批次已售罄" : "批次已下架",
        stateTone: "muted",
        canCancel: false,
        invalidHint: outOfStock
          ? "关联清仓批次已被抢订售罄，该看货预约已失效"
          : "关联清仓批次已下架，该看货预约已失效",
      };
    }
    return {
      stateText: ui.label("appointmentState", "ACCEPTED") || state("ACCEPTED"),
      stateTone: "done",
      canCancel: true,
      invalidHint: "",
    };
  }

  if (
    serverEffective === "EXPIRED" ||
    a._expired === true ||
    serverReason === "EXPIRED" ||
    serverReason === "LOT_EXPIRED" ||
    timeExpired ||
    lotTimeExpired
  ) {
    const lotExpired =
      serverReason === "LOT_EXPIRED" ||
      (serverReason !== "EXPIRED" && lotExpiredBeforeArrival);
    return {
      stateText: lotExpired ? "批次已过期" : "预约已过期",
      stateTone: "muted",
      canCancel: false,
      invalidHint: lotExpired
        ? "所属清仓批次已超过截止时间，该预约已自动失效"
        : "已超过预约到场时间，如需看货请重新发起预约",
    };
  }

  if (
    serverEffective === "INVALIDATED" ||
    serverReason === "LOT_UNAVAILABLE" ||
    serverReason === "OUT_OF_STOCK" ||
    lotSoldOut ||
    lotUnpublished ||
    a._actionable === false
  ) {
    const outOfStock =
      serverReason === "OUT_OF_STOCK" ||
      (serverReason !== "LOT_UNAVAILABLE" && lotSoldOut);
    return {
      stateText: outOfStock ? "批次已售罄" : "批次已下架失效",
      stateTone: "muted",
      canCancel: false,
      invalidHint: outOfStock
        ? "关联清仓批次已被抢订售罄，该看货预约已自动失效"
        : "关联清仓批次当前已下架或暂不可售，该看货预约已自动失效",
    };
  }

  return {
    stateText: ui.label("appointmentState", rawState) || state(rawState),
    stateTone: "active",
    canCancel: true,
    invalidHint: "",
  };
}

function applyQuoteValidityFields(x, nowMs) {
  const validity = resolveQuoteItemValidity(x, nowMs);
  const rawQuoteState = String((x && x.state) || "").trim().toUpperCase();
  return Object.assign({}, x, {
    effectiveState: validity.effectiveState,
    invalidReason: validity.invalidReason,
    invalidHint: validity.invalidHint,
    stateText: validity.stateText || state(x.state),
    stateTone: validity.stateTone,
    canWithdraw: validity.canWithdraw,
    canAcceptAndBuy: validity.canAcceptAndBuy,
    canBuy: validity.canBuy,
    showDisabledAccept:
      !validity.canOrder &&
      !validity.expired &&
      (rawQuoteState === "ISSUED" || rawQuoteState === "ACCEPTED") &&
      (validity.invalidReason === "OUT_OF_STOCK" || x._actionable === false),
  });
}

function applyAppointmentValidityFields(a, nowMs) {
  const aptValidity = resolveAppointmentItemValidity(a, nowMs);
  return Object.assign({}, a, {
    stateText: aptValidity.stateText,
    invalidHint: aptValidity.invalidHint,
    canCancel: aptValidity.canCancel,
    stateTone: aptValidity.stateTone,
  });
}

Page({
  /** @type {number | null} */
  _expiryTimer: null,
  _hidden: false,
  _unloaded: false,
  data: {
    tab: "quotes",
    items: [],
    appointments: [],
    quotesError: "",
    appointmentsError: "",
    loaded: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad(options) {
    if (options && options.tab === "appointments") {
      this.setData({ tab: "appointments" });
    }
  },
  onShow() {
    this._hidden = false;
    this._unloaded = false;
    if (!api.session()) {
      this.clearExpiryTimer();
      this.setData({
        items: [],
        appointments: [],
        quotesError: "",
        appointmentsError: "",
        loaded: false,
        authState: "LOGIN_REQUIRED",
        error: "",
        errorRef: "",
      });
      return;
    }
    this.load();
  },
  onHide() {
    this._hidden = true;
    this.clearExpiryTimer();
  },
  onUnload() {
    this._unloaded = true;
    this._hidden = true;
    this.clearExpiryTimer();
  },
  clearExpiryTimer() {
    if (this._expiryTimer !== null) {
      clearTimeout(this._expiryTimer);
      this._expiryTimer = null;
    }
  },
  collectExpiryTimestamps() {
    /** @type {Array<string | null | undefined>} */
    const list = [];
    for (const q of this.data.items || []) {
      if (!q) continue;
      if (
        q.effectiveState !== "CONSUMED" &&
        q.effectiveState !== "WITHDRAWN" &&
        q.effectiveState !== "EXPIRED" &&
        q.effectiveState !== "INVALIDATED"
      ) {
        if (q.expiresAt) list.push(q.expiresAt);
        if (q._lot && q._lot.expiresAt) list.push(q._lot.expiresAt);
      }
    }
    for (const a of this.data.appointments || []) {
      if (!a) continue;
      const rawState = String(a.state || "REQUESTED").trim().toUpperCase();
      if (rawState !== "DECLINED" && rawState !== "CANCELLED") {
        if (a.requestedAt) list.push(a.requestedAt);
        if (a._lot && a._lot.expiresAt) list.push(a._lot.expiresAt);
      }
    }
    return list;
  },
  scheduleExpiryRefresh(nowMs) {
    this.clearExpiryTimer();
    if (this._hidden || this._unloaded) return;
    const delay = clearanceValidity.nextExpiryDelayMs(
      this.collectExpiryTimestamps(),
      nowMs,
    );
    if (delay === null) return;
    this._expiryTimer = setTimeout(() => {
      this._expiryTimer = null;
      if (this._hidden || this._unloaded) return;
      this.refreshExpiryView(Date.now());
    }, delay);
  },
  refreshExpiryView(nowMs) {
    const currentMs = typeof nowMs === "number" ? nowMs : Date.now();
    let changed = false;
    const nextItems = (this.data.items || []).map((x) => {
      const next = applyQuoteValidityFields(x, currentMs);
      if (
        next.effectiveState !== x.effectiveState ||
        next.stateText !== x.stateText ||
        next.invalidHint !== x.invalidHint ||
        next.canAcceptAndBuy !== x.canAcceptAndBuy ||
        next.canBuy !== x.canBuy ||
        next.canWithdraw !== x.canWithdraw
      ) {
        changed = true;
      }
      return next;
    });
    const nextAppointments = (this.data.appointments || []).map((a) => {
      const next = applyAppointmentValidityFields(a, currentMs);
      if (
        next.stateText !== a.stateText ||
        next.invalidHint !== a.invalidHint ||
        next.canCancel !== a.canCancel ||
        next.stateTone !== a.stateTone
      ) {
        changed = true;
      }
      return next;
    });
    if (changed) {
      this.setData({ items: nextItems, appointments: nextAppointments });
    }
    this.scheduleExpiryRefresh(currentMs);
  },
  onPullDownRefresh() {
    if (!api.session()) {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
      return;
    }
    this.load().then(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab || "quotes";
    this.setData({ tab, error: "", errorRef: "" });
  },
  load() {
    return run(this, async () => {
      const [quoRes, aptRes] = await Promise.allSettled([
        api.all("quotes", { enrich: "true" }),
        api.all("appointments", { enrich: "true" }),
      ]);
      if (
        quoRes.status === "rejected" &&
        quoRes.reason &&
        (quoRes.reason.loginRequired || quoRes.reason.forbidden)
      ) {
        throw quoRes.reason;
      }
      if (
        aptRes.status === "rejected" &&
        aptRes.reason &&
        (aptRes.reason.loginRequired || aptRes.reason.forbidden)
      ) {
        throw aptRes.reason;
      }

      const items =
        quoRes.status === "fulfilled" && Array.isArray(quoRes.value)
          ? quoRes.value
          : [];
      const quotesError =
        quoRes.status === "rejected"
          ? (quoRes.reason && quoRes.reason.message) ||
            "议价单加载失败，请重试"
          : "";

      const rawAppointments =
        aptRes.status === "fulfilled" && Array.isArray(aptRes.value)
          ? aptRes.value.filter(isAppointmentRecord)
          : [];
      const appointmentsError =
        aptRes.status === "rejected"
          ? (aptRes.reason && aptRes.reason.message) ||
            "看货预约加载失败，请重试"
          : "";

      const metaMap = {};
      if (api && typeof api.request === "function") {
        const lotIds = [];
        for (const q of items) {
          if (q && q.lotId && !lotIds.includes(q.lotId)) lotIds.push(q.lotId);
        }
        for (const a of rawAppointments) {
          if (a && a.lotId && !lotIds.includes(a.lotId)) lotIds.push(a.lotId);
        }
        await Promise.all(
          lotIds.map((lotId) =>
            api
              .request("/api/catalog/" + encodeURIComponent(lotId))
              .then((detail) => {
                if (detail) {
                  const imgs = ui.images(detail);
                  const assetUnit =
                    detail.assets &&
                    detail.assets[0] &&
                    detail.assets[0].unit &&
                    String(detail.assets[0].unit).trim();
                  const unitText =
                    detail.scene === "CLEARANCE"
                      ? detail.saleMode === "TAKE_ALL"
                        ? "整批"
                        : detail.unit || assetUnit || "件"
                      : detail.unit || "件";
                  metaMap[lotId] = {
                    title: detail.title,
                    merchantName: detail.merchantName,
                    thumb: imgs[0] || "",
                    unitText,
                  };
                }
              })
              .catch(() => null),
          ),
        );
      }

      const nowMs = Date.now();
      this.setData({
        loaded: true,
        quotesError,
        appointmentsError,
        items: items.map((x) => {
          const meta = (x.lotId && metaMap[x.lotId]) || null;
          const shortNo = "#" + ui.shortId(x.id);
          const fallbackUnit =
            x.saleMode === "TAKE_ALL"
              ? "整批"
              : x.saleMode === "PIECE"
                ? "件"
                : "批";
          const enrichedTitle = x._lotTitle ? String(x._lotTitle).trim() : "";
          return applyQuoteValidityFields(
            Object.assign({}, x, {
              shortNo,
              lotTitle: enrichedTitle || (meta && meta.title) || "清仓议价商品",
              merchantName: (meta && meta.merchantName) || "",
              thumb: (meta && meta.thumb) || "",
              unitText: x._lotUnit || (meta && meta.unitText) || fallbackUnit,
              goodsText: money(x.goodsTotalCents),
              hasQuotePrice: Number(x.goodsTotalCents) > 0,
              expiresText: ui.timeText(x.expiresAt),
            }),
            nowMs,
          );
        }),
        appointments: rawAppointments.map((a) => {
          const meta = (a.lotId && metaMap[a.lotId]) || null;
          const enrichedTitle = a._lotTitle ? String(a._lotTitle).trim() : "";
          return applyAppointmentValidityFields(
            Object.assign({}, a, {
              shortNo: "#" + ui.shortId(a.id),
              lotTitle: enrichedTitle || (meta && meta.title) || "清仓看货商品",
              merchantName: (meta && meta.merchantName) || "",
              thumb: (meta && meta.thumb) || "",
              requestedText: ui.timeText(a.requestedAt),
            }),
            nowMs,
          );
        }),
      });
      this.scheduleExpiryRefresh(nowMs);
    });
  },
  accept(e) {
    return run(this, async () => {
      await api.command("quotation.accept", {
        quotationId: e.currentTarget.dataset.id,
      });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  withdraw(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return Promise.resolve();
    return run(this, async () => {
      if (typeof wx.showModal === "function") {
        const confirm = await new Promise((resolve) =>
          wx.showModal({
            title: "确认撤回议价？",
            content: "撤回后可随时重新议价。",
            success: resolve,
          }),
        );
        if (!confirm.confirm) return;
      }
      await api.command("quotation.withdraw", { quotationId: id });
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "已撤回", icon: "none" });
      }
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  cancelAppointment(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return Promise.resolve();
    return run(this, async () => {
      if (typeof wx.showModal === "function") {
        const confirm = await new Promise((resolve) =>
          wx.showModal({
            title: "确认取消预约？",
            content: "取消后可重新发起看货预约。",
            success: resolve,
          }),
        );
        if (!confirm.confirm) return;
      }
      await api.command("appointment.cancel", { appointmentId: id });
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "已取消", icon: "none" });
      }
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  acceptAndBuy(e) {
    const id = e.currentTarget.dataset.id;
    const q = this.data.items.find((x) => x.id === id);
    if (!q) return Promise.resolve();
    const validity = resolveQuoteItemValidity(q, Date.now());
    if (!validity.canAcceptAndBuy) {
      this.setData({ error: validity.invalidHint || "该议价单已失效，请重新发起议价" });
      return this.load();
    }
    return run(this, async () => {
      await api.command("quotation.accept", { quotationId: id });
      wx.setStorageSync("market.checkout.fromCart", false);
      wx.setStorageSync("market.checkout.selections", [
        { listingId: q.lotId, quantity: q.quantity, quotationId: q.id },
      ]);
      ui.go("/pages/checkout/index");
    });
  },
  buy(e) {
    const q = this.data.items.find((x) => x.id === e.currentTarget.dataset.id);
    if (!q) return;
    const validity = resolveQuoteItemValidity(q, Date.now());
    if (!validity.canBuy) {
      this.setData({ error: validity.invalidHint || "该议价单已失效，请重新发起议价" });
      this.load();
      return;
    }
    wx.setStorageSync("market.checkout.fromCart", false);
    wx.setStorageSync("market.checkout.selections", [
      { listingId: q.lotId, quantity: q.quantity, quotationId: q.id },
    ]);
    ui.go("/pages/checkout/index");
  },
  openOrder(e) {
    const orderId = e.currentTarget.dataset.orderId;
    if (!orderId) return;
    ui.go("/pages/order/index?id=" + encodeURIComponent(orderId));
  },
  openDetail(e) {
    const lotId = e.currentTarget.dataset.lotId;
    if (!lotId) return;
    ui.go("/pages/detail/index?id=" + encodeURIComponent(lotId));
  },
});
