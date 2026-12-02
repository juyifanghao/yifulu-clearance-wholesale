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

Page({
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
    if (!api.session()) {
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
        api.all("appointments"),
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
                  const unitText =
                    detail.scene === "CLEARANCE"
                      ? detail.saleMode === "TAKE_ALL"
                        ? "整批"
                        : "件"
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
          const validity = clearanceValidity.resolveQuoteValidity(x, nowMs);
          const shortNo = "#" + ui.shortId(x.id);
          const fallbackUnit =
            x.saleMode === "TAKE_ALL"
              ? "整批"
              : x.saleMode === "PIECE"
                ? "件"
                : "批";
          return Object.assign({}, x, {
            shortNo,
            lotTitle: (meta && meta.title) || x._lotTitle || "清仓议价商品",
            merchantName: (meta && meta.merchantName) || "",
            thumb: (meta && meta.thumb) || "",
            unitText: (meta && meta.unitText) || x._lotUnit || fallbackUnit,
            goodsText: money(x.goodsTotalCents),
            hasQuotePrice: Number(x.goodsTotalCents) > 0,
            effectiveState: validity.effectiveState,
            invalidReason: validity.invalidReason,
            invalidHint: validity.invalidHint,
            stateText: validity.stateText || state(x.state),
            stateTone: validity.stateTone,
            expiresText: ui.timeText(x.expiresAt),
            canWithdraw: validity.canWithdraw,
            canAcceptAndBuy: validity.canAcceptAndBuy,
            canBuy: validity.canBuy,
          });
        }),
        appointments: rawAppointments.map((a) => {
          const meta = (a.lotId && metaMap[a.lotId]) || null;
          return Object.assign({}, a, {
            shortNo: "#" + ui.shortId(a.id),
            lotTitle: (meta && meta.title) || "清仓看货商品",
            merchantName: (meta && meta.merchantName) || "",
            thumb: (meta && meta.thumb) || "",
            requestedText: ui.timeText(a.requestedAt),
            stateText: ui.label("appointmentState", a.state) || state(a.state),
            canCancel: a.state === "REQUESTED" || a.state === "ACCEPTED",
            stateTone:
              a.state === "ACCEPTED"
                ? "done"
                : a.state === "DECLINED" || a.state === "CANCELLED"
                  ? "muted"
                  : "active",
          });
        }),
      });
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
    const validity = clearanceValidity.resolveQuoteValidity(q, Date.now());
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
    const validity = clearanceValidity.resolveQuoteValidity(q, Date.now());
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
