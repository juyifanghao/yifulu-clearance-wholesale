const ui = require("../../utils/ui");
const { api, run, money, state } = ui;

function decoratePayment(p) {
  if (!p) return null;
  const channelText =
    p.channel === "WECHAT"
      ? "微信支付"
      : p.channel === "BANK"
        ? "对公银行转账"
        : p.channel === "TEST"
          ? "测试核销通道"
          : p.channel || "";
  const stateText =
    p.state === "SUCCEEDED"
      ? "已到账确认"
      : p.state === "PENDING"
        ? "待渠道/财务确认"
        : p.state === "FAILED"
          ? "支付未成功"
          : state(p.state);
  return Object.assign({}, p, { channelText, stateText });
}

function decorateShipment(s) {
  const isPickup = s.method === "PICKUP";
  const methodText = isPickup
    ? "门店自提"
    : ui.label("delivery", s.method) || s.method || "";
  const stateText =
    s.state === "READY"
      ? "已备妥待自提"
      : s.state === "SHIPPED"
        ? "已发货待收货"
        : s.state === "RECEIVED"
          ? isPickup
            ? "已核销提货"
            : "已确认收货"
          : state(s.state);
  return Object.assign({}, s, {
    isPickup,
    methodText,
    stateText,
    pickupExpiresText: ui.timeText(s.pickupExpiresAt),
  });
}

function decorateOrderDetail(o) {
  const d = o.delivery || {};
  const isPickup = d.method === "PICKUP";
  const deliveryBadge = isPickup
    ? "门店自提"
    : d.method === "SHIP"
      ? "快递物流"
      : "";
  const lines = (o.lines || []).map((x) =>
    Object.assign({}, x, { goodsText: money(x.goodsCents) }),
  );
  const goodsCents =
    o.goodsCents !== undefined && o.goodsCents !== null
      ? o.goodsCents
      : o.totalCents;
  const freightCents = o.freightCents || 0;
  return Object.assign({}, o, {
    stateText: state(o.state),
    paymentStateText: state(o.paymentState),
    sceneText: o.scene ? ui.label("sceneShort", o.scene) : "",
    goodsCents,
    freightCents,
    goodsText: money(goodsCents),
    freightText: money(freightCents),
    totalText: money(o.totalCents),
    createdText: ui.timeText(o.createdAt),
    payDeadlineText: ui.timeText(o.payDeadline),
    isPickup,
    deliveryBadge,
    pickupPointName: isPickup ? d.pickupPointName || "" : "",
    pickupAddress: d.address || "",
    pickupPointPhone: isPickup ? d.pickupPointPhone || "" : "",
    pickupPointHours: isPickup ? d.pickupPointHours || "" : "",
    lines,
  });
}

Page({
  data: {
    id: "",
    order: null,
    payment: null,
    shipments: [],
    refunds: [],
    historyView: null,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
    bank: false,
    wechat: false,
    simulator: false,
    pickup: "",
  },
  onLoad(o) {
    this.setData({ id: (o && o.id) || "" });
  },
  onShow() {
    if (api.requireLogin()) this.load();
  },
  onPullDownRefresh() {
    if (!api.session || !api.session()) {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
      return;
    }
    this.load().then(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  load() {
    return run(this, async () => {
      const [o, h, sh, pa, af] = await Promise.all([
        api.request("/api/resources/orders/" + this.data.id),
        api.request("/api/health"),
        api.all("shipments"),
        api.all("payments"),
        api.all("aftersales"),
      ]);
      const simulator = Boolean(
        h.wechatPaySimulator || h.wechatPayMode === "SIMULATOR",
      );
      const rawPayment = pa.find((x) => x.orderId === o.id) || null;
      this.setData({
        order: decorateOrderDetail(o),
        shipments: sh.filter((x) => x.orderId === o.id).map(decorateShipment),
        payment: decoratePayment(rawPayment),
        refunds: af
          .filter((x) => x.orderId === o.id)
          .map((x) =>
            Object.assign({}, x, {
              stateText: state(x.state),
              typeText: x.type ? ui.label("aftersalesType", x.type) : "",
            }),
          ),
        bank: Boolean(h.bankTransfer),
        // 演示模拟通道独立展示，绝不触发 wx.requestPayment，也不冒充真实微信收银台。
        simulator,
        wechat: Boolean(h.wechatPayments) && !simulator,
      });
    });
  },
  simulatePay() {
    return run(this, async () => {
      if (!this.data.simulator) throw new Error("模拟微信支付未启用");
      const p =
        this.data.payment ||
        (await api.command("payment.create", {
          orderId: this.data.id,
          channel: "WECHAT",
        }));
      this.setData({ payment: decoratePayment(p) });
      if (p.channel !== "WECHAT")
        throw new Error("已有其他支付渠道，不能重复开不同渠道");
      if (p.state !== "SUCCEEDED") {
        await api.request("/api/wechat/prepay", "POST", { paymentId: p.id });
      }
      await api.request("/api/wechat/simulator/pay", "POST", {
        paymentId: p.id,
        outcome: "SUCCESS",
      });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  pay() {
    return run(this, async () => {
      const p =
        this.data.payment ||
        (await api.command("payment.create", {
          orderId: this.data.id,
          channel: "WECHAT",
        }));
      this.setData({ payment: decoratePayment(p) });
      if (p.channel !== "WECHAT")
        throw new Error("已有其他支付渠道，不能重复开不同渠道");
      const pre = await api.request("/api/wechat/prepay", "POST", {
        paymentId: p.id,
      });
      try {
        await new Promise((resolve, reject) =>
          wx.requestPayment({
            timeStamp: pre.timeStamp,
            nonceStr: pre.nonceStr,
            package: pre.packageValue,
            signType: pre.signType,
            paySign: pre.paySign,
            success: resolve,
            fail: reject,
          }),
        );
      } finally {
        await api.request("/api/wechat/query", "POST", { paymentId: p.id });
      }
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  queryPay() {
    return run(this, async () => {
      if (this.data.payment && this.data.payment.channel === "WECHAT")
        await api.request("/api/wechat/query", "POST", {
          paymentId: this.data.payment.id,
        });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  voucher() {
    return run(this, async () => {
      const p =
        this.data.payment ||
        (await api.command("payment.create", {
          orderId: this.data.id,
          channel: "BANK",
        }));
      this.setData({ payment: decoratePayment(p) });
      if (p.channel !== "BANK")
        throw new Error("已有其他支付渠道，不能上传银行水单");
      const e = await api.upload("PAYMENT");
      await api.command("payment.voucher", {
        paymentId: p.id,
        evidenceIds: [e.id],
        payerNote: "买家提交，请独立核验真实银行流水",
      });
      wx.showToast({ title: "凭证已提交，尚未到账确认", icon: "none" });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  cancel() {
    return run(this, async () => {
      await api.command("order.cancel", { orderId: this.data.id });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  receive(e) {
    const shipment = this.data.shipments.find(
      (x) => x.id === e.currentTarget.dataset.id,
    );
    return run(this, async () => {
      const confirm = await new Promise((resolve) =>
        wx.showModal({
          title: "确认已收到该批全部货物？",
          content: "有少货时不要确认全量，可先申请售后。",
          success: resolve,
        }),
      );
      if (!confirm.confirm) return;
      await api.command("shipment.receive", {
        shipmentId: shipment.id,
        cumulative: shipment.quantities,
      });
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  code(e) {
    return run(this, async () => {
      const value = await api.request(
        "/api/pickup-code/" + e.currentTarget.dataset.id,
      );
      this.setData({ pickup: value.code });
    });
  },
  history(e) {
    const line = this.data.order.lines.find(
      (x) => x.lineId === e.currentTarget.dataset.id,
    );
    try {
      const snap = JSON.parse(line.disclosureSnapshot);
      const disc = snap.disclosure || null;
      const rows = [];
      if (disc) {
        if (disc.condition) rows.push("成色等级：" + ui.label("condition", disc.condition));
        if (disc.defects) rows.push("瑕疵说明：" + disc.defects);
        if (disc.publicLocation) rows.push("货物所在地：" + disc.publicLocation);
        if (disc.handoverTerms) rows.push("交接条款：" + disc.handoverTerms);
        if (disc.afterSalesTerms) rows.push("售后约定：" + disc.afterSalesTerms);
      } else if (snap.description) {
        rows.push("商品说明：" + snap.description);
      }
      this.setData({
        historyView: {
          title: line.title,
          text: rows.length ? rows.join("\n") : "无额外说明",
          images: disc ? disc.images : snap.images,
        },
      });
    } catch (error) {
      this.setData({ error: "暂无法查看商品留档，请联系客服处理" });
    }
  },
  closeHistory() {
    this.setData({ historyView: null });
  },
  historyImage(e) {
    return run(this, async () => {
      const imageId = e.currentTarget.dataset.id;
      const session = api.session();
      const result = await new Promise((resolve, reject) =>
        wx.downloadFile({
          url: api.url("/api/order-media/" + this.data.id + "/" + imageId),
          header: { Authorization: "Bearer " + session.token },
          success: resolve,
          fail: reject,
        }),
      );
      if (result.statusCode !== 200)
        throw new Error("历史成交图片读取被拒绝：" + result.statusCode);
      wx.previewImage({
        urls: [result.tempFilePath],
        current: result.tempFilePath,
      });
    });
  },
  aftersales() {
    ui.go("/pages/aftersales/index?orderId=" + encodeURIComponent(this.data.id));
  },
  openAf(e) {
    ui.go(
      "/pages/aftersales/index?id=" +
        encodeURIComponent(e.currentTarget.dataset.id),
    );
  },
});
