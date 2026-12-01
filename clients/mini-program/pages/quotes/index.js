const ui = require("../../utils/ui");
const { api, run, runQuery, money, state } = ui;

function isAppointmentRecord(x) {
  if (!x || typeof x !== "object") return false;
  if (x.goodsTotalCents !== undefined) return false;
  return (
    x.requestedAt !== undefined ||
    x.reply !== undefined ||
    String(x.id || "").startsWith("apt")
  );
}

function fetchBuyerPage(view, cursor) {
  if (typeof api.page === "function") {
    return api.page(view, cursor ? { cursor } : {});
  }
  return Promise.resolve(api.all(view)).then((items) => ({
    items: Array.isArray(items) ? items : [],
    nextCursor: "",
  }));
}

function decorateQuote(x, metaMap) {
  const meta = (x.lotId && metaMap[x.lotId]) || null;
  const shortNo = "#" + ui.shortId(x.id);
  const fallbackUnit =
    x.saleMode === "TAKE_ALL"
      ? "整批"
      : x.saleMode === "PIECE"
        ? "件"
        : "批";
  return Object.assign({}, x, {
    shortNo,
    lotTitle: (meta && meta.title) || "清仓议价商品",
    merchantName: (meta && meta.merchantName) || "",
    thumb: (meta && meta.thumb) || "",
    unitText: (meta && meta.unitText) || fallbackUnit,
    goodsText: money(x.goodsTotalCents),
    hasQuotePrice: Number(x.goodsTotalCents) > 0,
    stateText: state(x.state),
    expiresText: ui.timeText(x.expiresAt),
    canWithdraw:
      x.state === "REQUESTED" ||
      x.state === "ISSUED" ||
      x.state === "QUOTED",
  });
}

function decorateAppointment(a, metaMap) {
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
}

async function fetchLotMetaMap(lotIds) {
  const metaMap = {};
  if (!api || typeof api.request !== "function" || !lotIds.length) {
    return metaMap;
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
  return metaMap;
}

Page({
  data: {
    tab: "quotes",
    items: [],
    appointments: [],
    quotesCursor: "",
    appointmentsCursor: "",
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
  onReachBottom() {
    if (!api.session()) return;
    if (this.data.tab === "appointments") {
      if (this.data.appointmentsCursor) this.moreAppointments();
    } else if (this.data.quotesCursor) {
      this.moreQuotes();
    }
  },
  load() {
    return runQuery(
      this,
      async ({ isCurrent }) => {
        const [quoRes, aptRes] = await Promise.allSettled([
          fetchBuyerPage("quotes", ""),
          fetchBuyerPage("appointments", ""),
        ]);
        if (!isCurrent()) return;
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
          quoRes.status === "fulfilled" && Array.isArray(quoRes.value.items)
            ? quoRes.value.items
            : [];
        const quotesCursor =
          quoRes.status === "fulfilled" ? quoRes.value.nextCursor || "" : "";
        const quotesError =
          quoRes.status === "rejected"
            ? (quoRes.reason && quoRes.reason.message) ||
              "议价单加载失败，请重试"
            : "";

        const rawAppointments =
          aptRes.status === "fulfilled" && Array.isArray(aptRes.value.items)
            ? aptRes.value.items.filter(isAppointmentRecord)
            : [];
        const appointmentsCursor =
          aptRes.status === "fulfilled" ? aptRes.value.nextCursor || "" : "";
        const appointmentsError =
          aptRes.status === "rejected"
            ? (aptRes.reason && aptRes.reason.message) ||
              "看货预约加载失败，请重试"
            : "";

        const lotIds = [];
        for (const q of items) {
          if (q && q.lotId && !lotIds.includes(q.lotId)) lotIds.push(q.lotId);
        }
        for (const a of rawAppointments) {
          if (a && a.lotId && !lotIds.includes(a.lotId)) lotIds.push(a.lotId);
        }
        const metaMap = await fetchLotMetaMap(lotIds);
        if (!isCurrent()) return;

        this.setData({
          loaded: true,
          quotesError,
          appointmentsError,
          quotesCursor,
          appointmentsCursor,
          items: items.map((x) => decorateQuote(x, metaMap)),
          appointments: rawAppointments.map((a) =>
            decorateAppointment(a, metaMap),
          ),
        });
      },
      { mode: "replace", channel: "quotes" },
    );
  },
  moreQuotes() {
    const cursor = this.data.quotesCursor;
    if (!cursor) return Promise.resolve();
    return runQuery(
      this,
      async ({ isCurrent }) => {
        const res = await fetchBuyerPage("quotes", cursor);
        if (!isCurrent()) return;
        const batch = Array.isArray(res.items) ? res.items : [];
        const lotIds = [];
        for (const q of batch) {
          if (q && q.lotId && !lotIds.includes(q.lotId)) lotIds.push(q.lotId);
        }
        const metaMap = await fetchLotMetaMap(lotIds);
        if (!isCurrent()) return;
        const seen = new Set((this.data.items || []).map((x) => x.id));
        const appended = batch
          .filter((x) => !seen.has(x.id))
          .map((x) => decorateQuote(x, metaMap));
        this.setData({
          items: (this.data.items || []).concat(appended),
          quotesCursor: res.nextCursor || "",
        });
      },
      { mode: "append", channel: "quotes" },
    );
  },
  moreAppointments() {
    const cursor = this.data.appointmentsCursor;
    if (!cursor) return Promise.resolve();
    return runQuery(
      this,
      async ({ isCurrent }) => {
        const res = await fetchBuyerPage("appointments", cursor);
        if (!isCurrent()) return;
        const batch = Array.isArray(res.items)
          ? res.items.filter(isAppointmentRecord)
          : [];
        const lotIds = [];
        for (const a of batch) {
          if (a && a.lotId && !lotIds.includes(a.lotId)) lotIds.push(a.lotId);
        }
        const metaMap = await fetchLotMetaMap(lotIds);
        if (!isCurrent()) return;
        const seen = new Set((this.data.appointments || []).map((x) => x.id));
        const appended = batch
          .filter((x) => !seen.has(x.id))
          .map((a) => decorateAppointment(a, metaMap));
        this.setData({
          appointments: (this.data.appointments || []).concat(appended),
          appointmentsCursor: res.nextCursor || "",
        });
      },
      { mode: "append", channel: "quotes" },
    );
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
