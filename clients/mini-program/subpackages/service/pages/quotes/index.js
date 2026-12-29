const ui = require("../../../../utils/ui");
const validity = require("../../../../utils/clearanceValidity");
const brand = require("../../../../generated/brand");

function resolveQuoteItemValidity(item, nowMs) {
  const base = validity.resolveQuoteValidity(item, nowMs);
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
      stateText: ui.label("appointmentState", rawState) || ui.state(rawState),
      stateTone: "muted",
      canCancel: false,
      invalidHint: "",
    };
  }
  const serverEffective = String(a._effectiveState || "").trim().toUpperCase();
  const serverReason = String(a._invalidReason || "").trim().toUpperCase();
  const reqMs = validity.parseIsoTimestampMs(a.requestedAt);
  const timeExpired = reqMs !== null && reqMs <= nowMs;
  const lot = a._lot && typeof a._lot === "object" ? a._lot : null;
  const lotExpiresAtMs = validity.parseIsoTimestampMs(lot && lot.expiresAt);
  const lotTimeExpired = lotExpiresAtMs !== null && lotExpiresAtMs <= nowMs;
  const lotListingState = String((lot && lot.listingState) || "").trim().toUpperCase();
  const lotUnpublished = lotListingState.length > 0 && lotListingState !== "PUBLISHED";
  const lotSoldOut = Boolean(lot && typeof lot.available === "number" && lot.available <= 0);
  const lotExpiredBeforeArrival =
    lotTimeExpired &&
    (!timeExpired || (lotExpiresAtMs !== null && reqMs !== null && lotExpiresAtMs < reqMs));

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
      stateText:
        rawState === "ACCEPTED" || rawState === "CONFIRMED"
          ? "看货已过时"
          : lotExpired
            ? "批次已过期"
            : "预约已过期",
      stateTone: "muted",
      canCancel: false,
      invalidHint: lotExpired
        ? "所属清仓批次已超过截止时间，该看货预约已失效"
        : "预约到仓时间已过，如需看货请重新预约",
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
      stateText: outOfStock ? "批次已售罄失效" : "批次已下架失效",
      stateTone: "muted",
      canCancel: false,
      invalidHint: outOfStock
        ? "关联清仓批次已被抢订售罄，该看货预约已失效"
        : "关联清仓批次已下架，该看货预约已失效",
    };
  }
  const tone = rawState === "ACCEPTED" || rawState === "CONFIRMED" ? "done" : "active";
  return {
    stateText: ui.label("appointmentState", rawState) || ui.state(rawState) || "待确认",
    stateTone: tone,
    canCancel: true,
    invalidHint: "",
  };
}

function formatRemaining(iso, nowMs) {
  const ts = validity.parseIsoTimestampMs(iso);
  if (ts === null) return "";
  const diff = ts - nowMs;
  if (diff <= 0) return "已过期";
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days >= 1) return "剩 " + days + "天" + (hours % 24) + "小时";
  if (hours >= 1) return "剩 " + hours + "小时" + (mins % 60) + "分";
  return "剩 " + Math.max(1, mins) + "分钟";
}

function decorateQuote(q, nowMs) {
  const v = resolveQuoteItemValidity(q, nowMs);
  const rawTotal = Number(q.goodsTotalCents);
  const totalCents = Number.isFinite(rawTotal) && rawTotal > 0 ? rawTotal : 0;
  const hasValidTotal = totalCents > 0;
  const listPriceCents = Number(
    (q._lot && q._lot.listPriceCents) || q.listPriceCents || 0,
  );
  const savingsCents =
    hasValidTotal && listPriceCents > totalCents ? listPriceCents - totalCents : 0;
  const targetPriceCents = Number(q.targetPriceCents || 0);
  const expiresText = q.expiresAt ? ui.timeText(q.expiresAt) : "";
  const countdownText =
    v.effectiveState === "ISSUED" || v.effectiveState === "ACCEPTED"
      ? formatRemaining(q.expiresAt, nowMs)
      : "";
  const enrichedTitle = q._lotTitle ? String(q._lotTitle).trim() : "";
  return Object.assign({}, q, {
    shortNo: "#" + ui.shortId(q.id),
    lotShortNo: "#" + ui.shortId(q.lotId),
    lotTitle:
      enrichedTitle ||
      (q._lot && q._lot.title) ||
      q.lotTitle ||
      ("清仓批次 #" + ui.shortId(q.lotId)),
    saleModeText: ui.label("saleMode", q.saleMode) || "整批买断",
    hasValidTotal,
    savingsText: savingsCents > 0 ? ui.money(savingsCents) : "",
    totalText: ui.money(totalCents),
    listPriceText: listPriceCents > 0 ? ui.money(listPriceCents) : "",
    targetPriceText: targetPriceCents > 0 ? ui.money(targetPriceCents) : "",
    createdText: ui.timeText(q.createdAt),
    expiresText,
    countdownText,
    stateText: v.stateText,
    stateTone: v.stateTone,
    invalidHint: v.invalidHint,
    canAcceptAndBuy: v.canAcceptAndBuy,
    showDisabledAccept:
      (q.state === "ISSUED" || q.state === "QUOTED") && !v.canAcceptAndBuy,
    canBuy: v.canBuy,
    canWithdraw: v.canWithdraw,
    effectiveState: v.effectiveState,
    actionable: v.actionable,
    invalidReason: v.invalidReason,
  });
}

function decorateAppointment(a, nowMs) {
  const v = resolveAppointmentItemValidity(a, nowMs);
  const enrichedTitle = a._lotTitle ? String(a._lotTitle).trim() : "";
  const contactPhone = String(a.contactPhone || "").trim() || brand.supportPhone;
  return Object.assign({}, a, {
    shortNo: "#" + ui.shortId(a.id),
    passCode: "JF-" + ui.shortId(a.id).toUpperCase(),
    lotTitle:
      enrichedTitle ||
      (a._lot && a._lot.title) ||
      a.lotTitle ||
      ("清仓批次 #" + ui.shortId(a.lotId)),
    warehouseText:
      (a._lot && a._lot.warehouseName) ||
      a.warehouseName ||
      a.merchantName ||
      "平台指定清仓仓点",
    requestedText: ui.timeText(a.requestedAt),
    stateText: v.stateText,
    stateTone: v.stateTone,
    canCancel: v.canCancel,
    invalidHint: v.invalidHint,
    contactPhone,
  });
}

Page({
  data: {
    activeTab: "quotes",
    loading: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",

    items: [],
    quotes: [],
    appointments: [],
  },

  /** @type {number | null} */
  _expiryTimer: null,

  onLoad(options) {
    if (options && options.tab === "appointments") {
      this.setData({ activeTab: "appointments" });
    }
  },

  onShow() {
    if (!ui.api.session()) {
      ui.api.requireLogin(ui.routes.ROUTES.QUOTES);
      return;
    }
    this.load();
  },

  onHide() {
    this.clearExpiryTimer();
  },

  onUnload() {
    this.clearExpiryTimer();
  },

  clearExpiryTimer() {
    if (this._expiryTimer !== null) {
      clearTimeout(this._expiryTimer);
      this._expiryTimer = null;
    }
  },

  refreshExpiryView(nowMs) {
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    const rawQuotes = this.data.quotes || this.data.items || [];
    const rawAppts = this.data.appointments || [];
    const nextQuotes = rawQuotes.map((q) => decorateQuote(q, now));
    const nextAppts = rawAppts.map((a) => decorateAppointment(a, now));
    this.setData({
      items: nextQuotes,
      quotes: nextQuotes,
      appointments: nextAppts,
    });
    this.scheduleExpiryRefresh(now);
  },

  scheduleExpiryRefresh(nowOrQuotes) {
    this.clearExpiryTimer();
    const now = typeof nowOrQuotes === "number" ? nowOrQuotes : Date.now();
    const rawQuotes = Array.isArray(nowOrQuotes)
      ? nowOrQuotes
      : this.data.quotes || this.data.items || [];
    const rawAppts = this.data.appointments || [];
    const timestamps = [];
    for (const q of rawQuotes) {
      if (q && q.expiresAt) timestamps.push(q.expiresAt);
      if (q && q._lot && q._lot.expiresAt) timestamps.push(q._lot.expiresAt);
    }
    for (const a of rawAppts) {
      if (a && a.requestedAt) timestamps.push(a.requestedAt);
      if (a && a._lot && a._lot.expiresAt) timestamps.push(a._lot.expiresAt);
    }
    const delay = validity.nextExpiryDelayMs(timestamps, now);
    if (delay !== null && delay > 0) {
      this._expiryTimer = setTimeout(() => {
        this._expiryTimer = null;
        this.refreshExpiryView(Date.now());
      }, delay);
    }
  },

  async onPullDownRefresh() {
    try {
      await this.load();
    } finally {
      if (typeof wx.stopPullDownRefresh === "function") {
        wx.stopPullDownRefresh();
      }
    }
  },

  async load() {
    this.setData({ loading: true, error: "" });
    try {
      const [qRes, aRes] = await Promise.allSettled([
        ui.api.all("quotes", { enrich: "true" }),
        ui.api.all("appointments", { enrich: "true" }),
      ]);
      const nowMs = Date.now();
      const rawQuotes = qRes.status === "fulfilled" && Array.isArray(qRes.value) ? qRes.value : [];
      const rawAppts = aRes.status === "fulfilled" && Array.isArray(aRes.value) ? aRes.value : [];
      const quotes = rawQuotes.map((q) => decorateQuote(q, nowMs));
      const appointments = rawAppts.map((a) => decorateAppointment(a, nowMs));
      this.setData({
        items: quotes,
        quotes,
        appointments,
      });
      this.scheduleExpiryRefresh(nowMs);
      if (qRes.status === "rejected" && aRes.status === "rejected") {
        this.setData({ error: "议价与看货记录加载失败，请稍后重试" });
      }
    } finally {
      this.setData({ loading: false });
    }
  },

  onSwitchTab(e) {
    const tab = (e && e.currentTarget && e.currentTarget.dataset.tab) || "quotes";
    this.setData({ activeTab: tab });
  },

  async onAcceptQuote(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    const q = this.data.quotes.find((x) => x.id === id);
    if (!q) return;
    await ui.run(this, async () => {
      if (q.canAcceptAndBuy) {
        await ui.api.command("quotation.accept", { quotationId: id });
        wx.showToast({ title: "已接受报价，前往结算", icon: "success" });
      }
      ui.go(
        ui.routes.ROUTES.CHECKOUT +
          "?quoteId=" +
          encodeURIComponent(id) +
          (q.lotId ? "&lotId=" + encodeURIComponent(q.lotId) : ""),
      );
    });
  },

  onWithdrawQuote(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    if (!id) return;
    wx.showModal({
      title: "撤回清仓议价",
      content: "确定撤回该笔议价单吗？撤回后无法恢复。",
      confirmText: "确认撤回",
      success: async (res) => {
        if (!res || !res.confirm) return;
        await ui.run(this, async () => {
          await ui.api.command("quotation.withdraw", { quotationId: id });
          wx.showToast({ title: "议价已撤回", icon: "none" });
          await this.load();
        });
      },
    });
  },

  onCancelAppointment(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    if (!id) return;
    wx.showModal({
      title: "取消看货预约",
      content: "确定取消本次到仓看货预约吗？",
      confirmText: "确认取消",
      success: async (res) => {
        if (!res || !res.confirm) return;
        await ui.run(this, async () => {
          await ui.api.command("appointment.cancel", { appointmentId: id });
          wx.showToast({ title: "预约已取消", icon: "none" });
          await this.load();
        });
      },
    });
  },

  onCallWarehouse(e) {
    const phone = e && e.currentTarget && e.currentTarget.dataset.phone;
    if (!phone) return;
    wx.makePhoneCall({ phoneNumber: String(phone) });
  },

  onOpenOrder(e) {
    const orderId = e && e.currentTarget && e.currentTarget.dataset.orderId;
    if (!orderId) return;
    ui.go(ui.routes.ROUTES.ORDER + "?id=" + encodeURIComponent(orderId));
  },

  onGoClearance() {
    ui.go(ui.routes.ROUTES.CLEARANCE);
  },
});
