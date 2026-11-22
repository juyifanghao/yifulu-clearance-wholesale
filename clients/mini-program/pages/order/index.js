const { api, run, money, state } = require("../../utils/ui");
Page({
  data: {
    id: "",
    order: null,
    payment: null,
    shipments: [],
    refunds: [],
    busy: false,
    error: "",
    bank: false,
    wechat: false,
    simulator: false,
    pickup: "",
  },
  onLoad(o) {
    this.setData({ id: o.id });
  },
  onShow() {
    if (api.requireLogin()) this.load();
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
      this.setData({
        order: Object.assign(o, {
          stateText: state(o.state),
          totalText: money(o.totalCents),
          lines: o.lines.map((x) =>
            Object.assign(x, { goodsText: money(x.goodsCents) }),
          ),
        }),
        shipments: sh.filter((x) => x.orderId === o.id),
        payment: pa.find((x) => x.orderId === o.id) || null,
        refunds: af
          .filter((x) => x.orderId === o.id)
          .map((x) => Object.assign(x, { stateText: state(x.state) })),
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
      this.setData({ payment: p });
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
      this.setData({ payment: p });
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
      this.setData({ payment: p });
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
      this.setData({
        historyView: {
          title: line.title,
          text: JSON.stringify(
            snap.disclosure || { description: snap.description },
            null,
            2,
          ),
          images: snap.disclosure ? snap.disclosure.images : snap.images,
        },
      });
    } catch (error) {
      this.setData({ error: "无法读取成交快照，请联系平台核对订单" });
    }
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
    wx.navigateTo({ url: "/pages/aftersales/index?orderId=" + this.data.id });
  },
  openAf(e) {
    wx.navigateTo({
      url: "/pages/aftersales/index?id=" + e.currentTarget.dataset.id,
    });
  },
});
