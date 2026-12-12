const ui = require("../../utils/ui");
const afterSalesView = require("../../utils/afterSalesView");
const { api, run, form } = ui;

Page({
  data: {
    id: "",
    orderId: "",
    cases: [],
    order: null,
    item: null,
    types: ["REFUND_ONLY", "RETURN_REFUND"],
    resolutionMode: "QUANTITY_REFUND",
    canNegotiatedCompensation: false,
    type: "REFUND_ONLY",
    canReturnRefund: false,
    canRefundFreight: false,
    refundTargets: /** @type {Array<{label: string, value: string}>} */ ([]),
    refundTargetIndex: 0,
    pools: /** @type {any} */ (null),
    shipmentsById: /** @type {Record<string, any>} */ ({}),
    rows: [],
    reasonPills: afterSalesView.REASON_PILLS,
    carrierPills: afterSalesView.CARRIER_PILLS,
    reason: "",
    evidenceIds: [],
    evidenceItems: [],
    includeFreight: false,
    carrier: "",
    trackingNo: "",
    loaded: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad(o) {
    this.setData({
      id: (o && o.id) || "",
      orderId: (o && o.orderId) || "",
    });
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
      if (this.data.id) {
        const x = await api.request(
          "/api/resources/aftersales/" + encodeURIComponent(this.data.id),
        );
        this.setData({
          item: afterSalesView.decorateCase(x),
          orderId: x.orderId,
          loaded: true,
        });
      } else if (this.data.orderId) {
        const o = await api.request(
          "/api/resources/orders/" + encodeURIComponent(this.data.orderId),
        );
        const shippedMap = o.shipped || {};
        const needsShipments =
          o.delivery &&
          o.delivery.method === "SHIP" &&
          Object.keys(shippedMap).length > 0;
        const [allShipments, pools] = await Promise.all([
          needsShipments
            ? api.all("shipments", { orderId: o.id })
            : Promise.resolve([]),
          o.paymentState === "PAID"
            ? api.request(
                "/api/orders/" + encodeURIComponent(o.id) + "/aftersales-pools",
              )
            : Promise.resolve(null),
        ]);
        this.setData(
          afterSalesView.buildOrderAfterSalesFormState(
            o,
            allShipments,
            pools,
            this.data.type,
            this.data.includeFreight,
          ),
        );
      } else {
        const list = (await api.all("aftersales")) || [];
        this.setData({
          cases: list.map(afterSalesView.decorateCase),
          loaded: true,
        });
      }
    });
  },
  openCase(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    ui.go("/pages/aftersales/index?id=" + encodeURIComponent(id));
  },
  openOrder(e) {
    const orderId =
      (e &&
        e.currentTarget &&
        e.currentTarget.dataset &&
        e.currentTarget.dataset.orderId) ||
      this.data.orderId;
    if (!orderId) return;
    ui.go("/pages/order/index?id=" + encodeURIComponent(orderId));
  },
  copyCaseNo() {
    if (this.data.item && this.data.item.id) {
      ui.copyText(this.data.item.id, "服务单号已复制");
    }
  },
  input(e) {
    this.setData(form(e));
  },
  pickReason(e) {
    const val = e.currentTarget.dataset.reason || "";
    if (!val) return;
    this.setData({ reason: val, error: "", errorRef: "" });
  },
  pickCarrier(e) {
    const val = e.currentTarget.dataset.carrier || "";
    if (!val) return;
    this.setData({ carrier: val, error: "", errorRef: "" });
  },
  stepRowQty(e) {
    const id = e.currentTarget.dataset.id;
    const delta = Number(e.currentTarget.dataset.delta || 0);
    const nextRows = this.data.rows.map((r) => {
      if (r.id !== id) return r;
      const cap = r.currentMax !== undefined ? r.currentMax : r.maximum;
      const next = Math.max(0, Math.min(cap, Number(r.quantity || 0) + delta));
      return Object.assign({}, r, {
        quantity: next,
        canMinus: next > 0,
        canPlus: next < cap,
      });
    });
    const nextCanRefundFreight = afterSalesView.computeCanRefundFreight(
      this.data.order,
      nextRows,
    );
    this.setData({
      rows: nextRows,
      canRefundFreight: nextCanRefundFreight,
      includeFreight: nextCanRefundFreight ? this.data.includeFreight : false,
    });
  },
  qty(e) {
    const id = e.currentTarget.dataset.id;
    const raw = Math.max(0, Math.floor(Number(e.detail.value) || 0));
    const nextRows = this.data.rows.map((x) => {
      if (x.id !== id) return x;
      const cap = x.currentMax !== undefined ? x.currentMax : x.maximum;
      const clamped = cap !== undefined ? Math.min(cap, raw) : raw;
      return Object.assign({}, x, {
        quantity: clamped,
        canMinus: clamped > 0,
        canPlus: cap !== undefined ? clamped < cap : true,
      });
    });
    const nextCanRefundFreight = afterSalesView.computeCanRefundFreight(
      this.data.order,
      nextRows,
    );
    this.setData({
      rows: nextRows,
      canRefundFreight: nextCanRefundFreight,
      includeFreight: nextCanRefundFreight ? this.data.includeFreight : false,
    });
  },
  pickResolutionMode(e) {
    const next = e.currentTarget.dataset.mode;
    if (!next) return;
    if (next === "NEGOTIATED_COMPENSATION" && !this.data.canNegotiatedCompensation) {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "发货后方可发起定额协商赔偿", icon: "none" });
      }
      return;
    }
    this.setData({
      resolutionMode: next,
      type: next === "NEGOTIATED_COMPENSATION" ? "REFUND_ONLY" : this.data.type,
      includeFreight:
        next === "NEGOTIATED_COMPENSATION" ? false : this.data.includeFreight,
      error: "",
      errorRef: "",
    });
  },
  claimAmount(e) {
    const id = e.currentTarget.dataset.id;
    const raw = String((e.detail && e.detail.value) || "");
    const nextRows = (this.data.rows || []).map((x) =>
      x.id === id ? Object.assign({}, x, { claimYuan: raw }) : x,
    );
    this.setData({ rows: nextRows, error: "", errorRef: "" });
  },
  pickType(e) {
    const next = e.currentTarget.dataset.type;
    if (!next) return;
    if (next === "RETURN_REFUND" && !this.data.canReturnRefund) {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "收货后可申请退货退款", icon: "none" });
      }
      return;
    }
    const targetValue = afterSalesView.resolveTargetValue(
      this.data.refundTargets,
      this.data.refundTargetIndex,
    );
    const nextRows = afterSalesView.decorateRowsForTarget(
      this.data.rows,
      next,
      next === "RETURN_REFUND" ? "" : targetValue,
      this.data.pools,
      this.data.shipmentsById,
    );
    const nextCanRefundFreight = afterSalesView.computeCanRefundFreight(
      this.data.order,
      nextRows,
    );
    this.setData({
      type: next,
      rows: nextRows,
      canRefundFreight: nextCanRefundFreight,
      includeFreight: nextCanRefundFreight ? this.data.includeFreight : false,
      error: "",
      errorRef: "",
    });
  },
  type(e) {
    const next = this.data.types[Number(e.detail.value)];
    if (next) this.pickType({ currentTarget: { dataset: { type: next } } });
  },
  freight(e) {
    this.setData({
      includeFreight: Boolean(this.data.canRefundFreight && e.detail.value),
    });
  },
  pickRefundTarget(e) {
    const idx = Number(e.detail.value);
    const targetValue = afterSalesView.resolveTargetValue(
      this.data.refundTargets,
      idx,
    );
    const nextRows = afterSalesView.decorateRowsForTarget(
      this.data.rows,
      this.data.type,
      targetValue,
      this.data.pools,
      this.data.shipmentsById,
    );
    const nextCanRefundFreight = afterSalesView.computeCanRefundFreight(
      this.data.order,
      nextRows,
    );
    this.setData({
      refundTargetIndex: idx,
      rows: nextRows,
      canRefundFreight: nextCanRefundFreight,
      includeFreight: nextCanRefundFreight ? this.data.includeFreight : false,
      error: "",
      errorRef: "",
    });
  },
  upload() {
    if ((this.data.evidenceIds || []).length >= 8) {
      this.setData({ error: "最多上传 8 张照片", errorRef: "" });
      return Promise.resolve();
    }
    return run(this, async () => {
      const x = await api.upload("AFTERSALES");
      this.setData({
        evidenceIds: this.data.evidenceIds.concat(x.id),
        evidenceItems: (this.data.evidenceItems || []).concat({
          id: x.id,
          url: x.publicUrl || x.tempFilePath || "",
        }),
      });
    });
  },
  removeEvidence(e) {
    const targetId = e.currentTarget.dataset.id;
    this.setData({
      evidenceIds: (this.data.evidenceIds || []).filter((id) => id !== targetId),
      evidenceItems: (this.data.evidenceItems || []).filter(
        (it) => it.id !== targetId,
      ),
    });
  },
  previewLocalEvidence(e) {
    const current = e.currentTarget.dataset.url;
    if (!current || typeof wx.previewImage !== "function") return;
    const urls = (this.data.evidenceItems || [])
      .map((it) => it.url)
      .filter(Boolean);
    wx.previewImage({ urls: urls.length ? urls : [current], current });
  },
  previewRemoteEvidence(e) {
    const evidenceId = e.currentTarget.dataset.id;
    if (
      !evidenceId ||
      typeof wx.downloadFile !== "function" ||
      typeof wx.previewImage !== "function"
    ) {
      return Promise.resolve();
    }
    return run(this, async () => {
      const s = api.session();
      if (!s) return;
      const downloaded = await new Promise((resolve, reject) =>
        wx.downloadFile({
          url: api.url("/api/evidence/" + encodeURIComponent(evidenceId)),
          header: { Authorization: "Bearer " + s.token },
          success: resolve,
          fail: reject,
        }),
      );
      if (downloaded.statusCode !== 200) {
        throw new Error("图片加载失败，请重试");
      }
      wx.previewImage({
        urls: [downloaded.tempFilePath],
        current: downloaded.tempFilePath,
      });
    });
  },
  runAndReload(work) {
    return run(this, work).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  submit() {
    const built = afterSalesView.validateAndBuildOpenPayload(this.data);
    if (!built.ok) {
      this.setData({ error: built.error, errorRef: "" });
      return Promise.resolve();
    }
    return this.runAndReload(async () => {
      const result = await api.command("aftersales.open", built.payload);
      this.setData({
        id: result.id,
        reason: "",
        evidenceIds: [],
        evidenceItems: [],
      });
    });
  },
  refundTargetFields() {
    return afterSalesView.buildRefundTargetFields(
      this.data.refundTargets,
      this.data.refundTargetIndex,
      this.data.type,
    );
  },
  dispute() {
    const trimmedReason = String(this.data.reason || "").trim();
    if (!trimmedReason) {
      this.setData({ error: "请填写争议说明", errorRef: "" });
      return Promise.resolve();
    }
    if (trimmedReason.length > 1000) {
      this.setData({ error: "争议说明最多 1000 个字符", errorRef: "" });
      return Promise.resolve();
    }
    return this.runAndReload(async () => {
      await api.command("aftersales.dispute", {
        afterSalesId: this.data.id,
        reason: trimmedReason,
      });
      this.setData({ reason: "" });
    });
  },
  acceptCounter() {
    return this.runAndReload(async () => {
      await api.command("aftersales.confirmCounter", {
        caseId: this.data.id,
        accept: true,
        note: "买家确认接受商家协商赔偿方案",
      });
    });
  },
  rejectCounter() {
    return this.runAndReload(async () => {
      await api.command("aftersales.confirmCounter", {
        caseId: this.data.id,
        accept: false,
        note: "买家拒绝商家协商方案",
      });
    });
  },
  withdraw() {
    return this.runAndReload(async () => {
      if (typeof wx.showModal === "function") {
        const confirm = await new Promise((resolve) =>
          wx.showModal({
            title: "确认撤回售后申请？",
            content: "撤回后可按剩余可退金额重新申请。",
            success: resolve,
          }),
        );
        if (!confirm.confirm) return;
      }
      await api.command("aftersales.withdraw", { afterSalesId: this.data.id });
    });
  },
  sendBack() {
    const carrier = String(this.data.carrier || "").trim();
    const trackingNo = String(this.data.trackingNo || "").trim();
    if (!carrier) {
      this.setData({ error: "请填写快递公司", errorRef: "" });
      return Promise.resolve();
    }
    if (carrier.length > 80) {
      this.setData({ error: "快递公司名称最多 80 个字符", errorRef: "" });
      return Promise.resolve();
    }
    if (!trackingNo) {
      this.setData({ error: "请填写退货运单号", errorRef: "" });
      return Promise.resolve();
    }
    if (trackingNo.length > 100) {
      this.setData({ error: "退货运单号最多 100 个字符", errorRef: "" });
      return Promise.resolve();
    }
    return this.runAndReload(async () => {
      await api.command("aftersales.return", {
        afterSalesId: this.data.id,
        carrier,
        trackingNo,
      });
    });
  },
  onThumbError(e) {
    return ui.fallbackOrderThumb(e, (_orderId, _evId, tempPath, lineId) => {
      this.setData({
        rows: (this.data.rows || []).map((r) =>
          r.id === lineId && !r._thumbRetried
            ? Object.assign({}, r, { thumb: tempPath, _thumbRetried: true })
            : r,
        ),
      });
    });
  },
});
