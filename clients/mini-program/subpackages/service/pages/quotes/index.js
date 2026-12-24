const ui = require("../../../../utils/ui");
const api = require("../../../../utils/api");
const validity = require("../../../../utils/clearanceValidity");
const brand = require("../../../../generated/brand");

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
  const v = validity.resolveQuoteValidity(q, nowMs);
  const totalCents = Number(q.goodsTotalCents || 0);
  const qty = Math.max(1, Number(q.quantity || 1));
  const listPriceCents = Number(
    (q._lot && q._lot.listPriceCents) || q.listPriceCents || 0,
  );
  const targetPriceCents = Number(q.targetPriceCents || 0);
  const expiresText = q.expiresAt ? ui.timeText(q.expiresAt) : "";
  const countdownText =
    v.effectiveState === "ISSUED" || v.effectiveState === "ACCEPTED"
      ? formatRemaining(q.expiresAt, nowMs)
      : "";
  return Object.assign({}, q, {
    shortNo: "#" + ui.shortId(q.id),
    lotShortNo: "#" + ui.shortId(q.lotId),
    lotTitle: (q._lot && q._lot.title) || q.lotTitle || ("清仓批次 #" + ui.shortId(q.lotId)),
    saleModeText: ui.label("saleMode", q.saleMode) || "整批买断",
    totalText: ui.money(totalCents),
    unitApproxText: totalCents > 0 ? ui.money(Math.round(totalCents / qty)) : "0.00",
    listPriceText: listPriceCents > 0 ? ui.money(listPriceCents) : "",
    targetPriceText: targetPriceCents > 0 ? ui.money(targetPriceCents) : "",
    createdText: ui.timeText(q.createdAt),
    expiresText,
    countdownText,
    stateText: v.stateText,
    stateTone: v.stateTone,
    invalidHint: v.invalidHint,
    canAcceptAndBuy: v.canAcceptAndBuy,
    canBuy: v.canBuy,
    canWithdraw: v.canWithdraw,
    effectiveState: v.effectiveState,
  });
}

function decorateAppointment(a) {
  const st = String(a.state || "").toUpperCase();
  const tone = st === "ACCEPTED" ? "done" : st === "CANCELLED" || st === "DECLINED" ? "muted" : "active";
  const canCancel = st === "REQUESTED" || st === "ACCEPTED";
  const contactPhone = String(a.contactPhone || "").trim() || brand.supportPhone;
  return Object.assign({}, a, {
    shortNo: "#" + ui.shortId(a.id),
    passCode: "JF-" + ui.shortId(a.id).toUpperCase(),
    lotTitle: (a._lot && a._lot.title) || a.lotTitle || ("清仓批次 #" + ui.shortId(a.lotId)),
    warehouseText:
      (a._lot && a._lot.warehouseName) ||
      a.warehouseName ||
      a.merchantName ||
      "平台指定清仓仓点",
    requestedText: ui.timeText(a.requestedAt),
    stateText: ui.label("appointmentState", st) || ui.state(st) || "待确认",
    stateTone: tone,
    canCancel,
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
    if (!api.session()) {
      api.requireLogin(ui.routes.ROUTES.QUOTES);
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

  scheduleExpiryRefresh(rawQuotes) {
    this.clearExpiryTimer();
    const timestamps = [];
    for (const q of rawQuotes || []) {
      if (q && q.expiresAt) timestamps.push(q.expiresAt);
      if (q && q._lot && q._lot.expiresAt) timestamps.push(q._lot.expiresAt);
    }
    const delay = validity.nextExpiryDelayMs(timestamps, Date.now());
    if (delay !== null && delay > 0) {
      this._expiryTimer = setTimeout(() => {
        this._expiryTimer = null;
        this.load();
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
        api.all("quotes", { enrich: "true" }),
        api.all("appointments", { enrich: "true" }),
      ]);
      const nowMs = Date.now();
      const rawQuotes = qRes.status === "fulfilled" && Array.isArray(qRes.value) ? qRes.value : [];
      const rawAppts = aRes.status === "fulfilled" && Array.isArray(aRes.value) ? aRes.value : [];
      this.setData({
        quotes: rawQuotes.map((q) => decorateQuote(q, nowMs)),
        appointments: rawAppts.map(decorateAppointment),
      });
      this.scheduleExpiryRefresh(rawQuotes);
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
        await api.command("quotation.accept", { quotationId: id });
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
          await api.command("quotation.withdraw", { quotationId: id });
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
          await api.command("appointment.cancel", { appointmentId: id });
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
