const ui = require("../../utils/ui");
const afterSalesView = require("../../utils/afterSalesView");
const {
  requestSubscribeFromTap,
  prefetchSubscribeHealth,
} = require("../../utils/subscribeNotify");
const { api, run, form } = ui;

/** @param {any} item */
function buildCaseBannerMeta(item) {
  const s = (item && item.state) || "";
  if (s === "COUNTER_OFFERED") {
    return {
      bannerClass: "status-banner-orange",
      bannerTitle: "商家已还价 · 请确认协商方案",
      bannerSub: item.counterAmountText
        ? "商家提出定额协商赔偿 ¥" + item.counterAmountText + "，确认接受后将按协商金额原路退款"
        : "商家已提出协商赔偿方案，请核对后选择接受或拒绝",
    };
  }
  if (s === "REJECTED") {
    return {
      bannerClass: "status-banner-crimson",
      bannerTitle: "商家已驳回售后申请",
      bannerSub: "如对处理结果有异议，可补充争议说明并申请平台客服介入仲裁",
    };
  }
  if (s === "DISPUTED") {
    return {
      bannerClass: "status-banner-crimson",
      bannerTitle: "平台客服介入处理中",
      bannerSub: "平台正在核实双方举证与交易流水，请留意服务单进度更新",
    };
  }
  if (s === "RETURN_REQUIRED") {
    return {
      bannerClass: "status-banner-orange",
      bannerTitle: "待寄回退货商品",
      bannerSub: "商家已同意退货，请尽快寄出退货包裹并在下方回填物流单号",
    };
  }
  if (s === "RETURN_IN_TRANSIT") {
    return {
      bannerClass: "status-banner-orange",
      bannerTitle: "退货包裹寄回途中",
      bannerSub: "待商家签收并验货无误后，系统将原路退回对应款项",
    };
  }
  if (s === "APPROVED" || s === "REFUNDING") {
    return {
      bannerClass: "status-banner-orange",
      bannerTitle: "退款处理中",
      bannerSub: "审核已通过，款项正在按原支付渠道退回，请注意查收",
    };
  }
  if (s === "REFUNDED") {
    return {
      bannerClass: "status-banner-orange",
      bannerTitle: "退款已原路退回",
      bannerSub: "本次售后退款已完成，资金已退回至原付款账户",
    };
  }
  if (s === "APPLIED") {
    return {
      bannerClass: "status-banner-orange",
      bannerTitle: "售后申请已提交 · 待商家审核",
      bannerSub: "商家将在规定时效内响应，您可随时在此查看处理进度",
    };
  }
  return {
    bannerClass: "status-banner-orange",
    bannerTitle: (item && item.stateText) || "售后服务单",
    bannerSub: "当前服务单已结束归档，可随时查阅历史进度记录",
  };
}

Page({
  /** @type {Record<string, any> | null} */
  _subscribeHealth: null,
  _requestingSubscribe: false,
  _evSeq: 0,
  _rowThumbSeq: 0,
  data: {
    id: "",
    orderId: "",
    cases: [],
    order: null,
    item: null,
    types: ["REFUND_ONLY", "RETURN_REFUND"],
    resolutionMode: "QUANTITY_REFUND",
    canNegotiatedCompensation: false,
    isTakeAllClearance: false,
    canPartialAssetReturn: false,
    clearanceAssets: /** @type {any[]} */ ([]),
    clearanceRemainingCents: 0,
    clearanceRemainingMoneyText: "0.00",
    assetClaims: /** @type {any[]} */ ([]),
    claimSeq: 1,
    partialClaimsTotalText: "0.00",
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
    remoteEvidenceThumbs: /** @type {Record<string, string>} */ ({}),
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
    prefetchSubscribeHealth(this, api);
    this.setData({
      id: (o && o.id) || "",
      orderId: (o && o.orderId) || "",
    });
  },
  onShow() {
    prefetchSubscribeHealth(this, api);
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
        const decorated = Object.assign(
          {},
          afterSalesView.decorateCase(x),
        );
        Object.assign(decorated, buildCaseBannerMeta(decorated));
        this.setData({
          item: decorated,
          orderId: x.orderId,
          remoteEvidenceThumbs: {},
          loaded: true,
        });
        this.hydrateRemoteEvidence(decorated.evidenceList || []);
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
        const formState = afterSalesView.buildOrderAfterSalesFormState(
          o,
          allShipments,
          pools,
          this.data.type,
          this.data.includeFreight,
        );
        this.setData(formState);
        this.prefetchOrderRowThumbs(o.id, formState.rows || []);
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
    if (next === "PARTIAL_ASSET_RETURN" && !this.data.canPartialAssetReturn) {
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "整批清仓签收后方可发起部分子资产退赔", icon: "none" });
      }
      return;
    }
    let nextClaims = this.data.assetClaims || [];
    let nextSeq = Number(this.data.claimSeq || 1);
    if (next === "PARTIAL_ASSET_RETURN" && !nextClaims.length) {
      const ctx = this.data.order
        ? afterSalesView.extractClearanceTakeAllContext(this.data.order)
        : { assets: this.data.clearanceAssets || [], eligibleLineIds: [] };
      nextClaims = [afterSalesView.createDefaultPartialAssetClaim(ctx, nextSeq)];
      nextSeq += 1;
    }
    this.setData({
      resolutionMode: next,
      type:
        next === "NEGOTIATED_COMPENSATION"
          ? "REFUND_ONLY"
          : next === "PARTIAL_ASSET_RETURN"
            ? "RETURN_REFUND"
            : this.data.type,
      includeFreight: next === "QUANTITY_REFUND" ? this.data.includeFreight : false,
      assetClaims: nextClaims,
      claimSeq: nextSeq,
      partialClaimsTotalText: afterSalesView.computePartialClaimsTotalText(nextClaims),
      error: "",
      errorRef: "",
    });
  },
  addAssetClaim() {
    const current = this.data.assetClaims || [];
    if (current.length >= 50) {
      this.setData({ error: "单次最多提交 50 条受损子资产明细", errorRef: "" });
      return;
    }
    const nextSeq = Number(this.data.claimSeq || current.length + 1);
    const ctx = this.data.order
      ? afterSalesView.extractClearanceTakeAllContext(this.data.order)
      : { assets: this.data.clearanceAssets || [], eligibleLineIds: [] };
    const nextClaims = current.concat(
      afterSalesView.createDefaultPartialAssetClaim(ctx, nextSeq),
    );
    this.setData({
      assetClaims: nextClaims,
      claimSeq: nextSeq + 1,
      partialClaimsTotalText: afterSalesView.computePartialClaimsTotalText(nextClaims),
      error: "",
      errorRef: "",
    });
  },
  removeAssetClaim(e) {
    const targetId = e.currentTarget.dataset.id;
    const current = this.data.assetClaims || [];
    if (current.length <= 1) return;
    const nextClaims = current.filter((item) => item.id !== targetId);
    this.setData({
      assetClaims: nextClaims,
      partialClaimsTotalText: afterSalesView.computePartialClaimsTotalText(nextClaims),
      error: "",
      errorRef: "",
    });
  },
  pickClaimAsset(e) {
    const targetId = e.currentTarget.dataset.id;
    const idx = Number(e.detail.value);
    const assets = this.data.clearanceAssets || [];
    const chosen = assets[idx];
    if (!chosen) return;
    const nextClaims = (this.data.assetClaims || []).map((item) =>
      item.id === targetId
        ? Object.assign({}, item, {
            assetIndex: idx,
            assetRef: chosen.assetRef,
            assetLabel: chosen.label,
            lineId: chosen.lineId,
            maxQty: chosen.quantity,
          })
        : item,
    );
    this.setData({ assetClaims: nextClaims, error: "", errorRef: "" });
  },
  inputClaimField(e) {
    const targetId = e.currentTarget.dataset.id;
    const field = e.currentTarget.dataset.field;
    if (!targetId || !field) return;
    const raw = String((e.detail && e.detail.value) || "");
    const nextClaims = (this.data.assetClaims || []).map((item) =>
      item.id === targetId ? Object.assign({}, item, { [field]: raw }) : item,
    );
    this.setData({
      assetClaims: nextClaims,
      partialClaimsTotalText: afterSalesView.computePartialClaimsTotalText(nextClaims),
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
      let x;
      try {
        x = await api.upload("AFTERSALES");
      } catch (err) {
        if (/cancel/i.test(String((err && (err.errMsg || err.message)) || ""))) {
          return;
        }
        throw err;
      }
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
  hydrateRemoteEvidence(evidenceList) {
    if (
      !Array.isArray(evidenceList) ||
      !evidenceList.length ||
      typeof wx === "undefined" ||
      typeof wx.downloadFile !== "function"
    ) {
      return Promise.resolve();
    }
    const s = api.session && api.session();
    if (!s || !s.token) return Promise.resolve();
    const seq = (this._evSeq || 0) + 1;
    this._evSeq = seq;
    const targets = evidenceList.slice(0, 8);
    /** @type {any} */
    let authExpiredError = null;
    return Promise.allSettled(
      targets.map((evId) =>
        api
          .downloadAuthenticatedFile("/api/evidence/" + encodeURIComponent(evId), {
            failureMessage: "图片加载失败，请重试",
          })
          .then((res) => ({ evId, path: (res && res.tempFilePath) || "" }))
          .catch((err) => {
            if (err && err.loginRequired && !authExpiredError) {
              authExpiredError = err;
            }
            return { evId, path: "" };
          }),
      ),
    ).then((results) => {
      if (this._evSeq !== seq) return;
      if (authExpiredError) {
        this.setData({
          authState: "LOGIN_REQUIRED",
          error: authExpiredError.message || "登录已失效，请重新登录",
          errorRef: authExpiredError.ref || "",
        });
        return;
      }
      /** @type {Record<string, string>} */
      const nextMap = Object.assign({}, this.data.remoteEvidenceThumbs);
      let changed = false;
      for (const r of results) {
        if (r.status === "fulfilled" && r.value && r.value.path) {
          nextMap[r.value.evId] = r.value.path;
          changed = true;
        }
      }
      if (changed) {
        this.setData({ remoteEvidenceThumbs: nextMap });
      }
    });
  },
  previewRemoteEvidence(e) {
    const evidenceId = e.currentTarget.dataset.id;
    if (!evidenceId || typeof wx.previewImage !== "function") {
      return Promise.resolve();
    }
    const cachedMap = this.data.remoteEvidenceThumbs || {};
    if (cachedMap[evidenceId]) {
      const list = (this.data.item && this.data.item.evidenceList) || [];
      const urls = list.map((id) => cachedMap[id]).filter(Boolean);
      wx.previewImage({
        urls: urls.length ? urls : [cachedMap[evidenceId]],
        current: cachedMap[evidenceId],
      });
      return Promise.resolve();
    }
    if (typeof wx.downloadFile !== "function") {
      return Promise.resolve();
    }
    return run(this, async () => {
      const downloaded = await api.downloadAuthenticatedFile(
        "/api/evidence/" + encodeURIComponent(evidenceId),
        { failureMessage: "图片加载失败，请重试" },
      );
      const nextMap = Object.assign({}, this.data.remoteEvidenceThumbs, {
        [evidenceId]: downloaded.tempFilePath,
      });
      this.setData({ remoteEvidenceThumbs: nextMap });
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
    if (this.data.busy || this._requestingSubscribe) {
      return Promise.resolve();
    }
    const built = afterSalesView.validateAndBuildOpenPayload(this.data);
    if (!built.ok) {
      this.setData({ error: built.error, errorRef: "" });
      return Promise.resolve();
    }
    this._requestingSubscribe = true;
    const subscribePromise = requestSubscribeFromTap(this, api, [
      "AFTERSALES_RESULT",
    ]);
    return this.runAndReload(async () => {
      try {
        await subscribePromise;
      } finally {
        this._requestingSubscribe = false;
      }
      const result = await api.command("aftersales.open", built.payload);
      this.setData({
        id: result.id,
        reason: "",
        evidenceIds: [],
        evidenceItems: [],
        assetClaims: [],
        partialClaimsTotalText: "0.00",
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
    const amountText = (this.data.item && this.data.item.counterAmountText) || "";
    return this.runAndReload(async () => {
      if (typeof wx.showModal === "function") {
        const confirm = await new Promise((resolve) =>
          wx.showModal({
            title: "确认接受协商赔偿金额？",
            content: amountText
              ? "确认接受商家协商赔偿 ¥" +
                amountText +
                "？确认后不可撤销，系统将按该金额原路退款。"
              : "确认接受商家协商赔偿方案？确认后不可撤销，系统将按协商金额原路退款。",
            success: resolve,
          }),
        );
        if (!confirm || !confirm.confirm) return;
      }
      await api.command("aftersales.confirmCounter", {
        caseId: this.data.id,
        accept: true,
        note: "买家确认接受商家协商赔偿方案",
      });
    });
  },
  rejectCounter() {
    const amountText = (this.data.item && this.data.item.counterAmountText) || "";
    return this.runAndReload(async () => {
      if (typeof wx.showModal === "function") {
        const confirm = await new Promise((resolve) =>
          wx.showModal({
            title: "确认拒绝商家协商金额？",
            content: amountText
              ? "确认拒绝商家协商赔偿 ¥" +
                amountText +
                "？拒绝后不可撤销，工单将进入驳回状态，您可继续申请平台客服介入。"
              : "确认拒绝商家协商赔偿方案？拒绝后不可撤销，工单将进入驳回状态，您可继续申请平台客服介入。",
            success: resolve,
          }),
        );
        if (!confirm || !confirm.confirm) return;
      }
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
      this.setData({ reason: "", carrier: "", trackingNo: "" });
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
      this.setData({ carrier: "", trackingNo: "" });
    });
  },
  prefetchOrderRowThumbs(orderId, rows) {
    if (!orderId || !Array.isArray(rows) || !rows.length) {
      return Promise.resolve();
    }
    const entries = rows
      .filter((r) => r && r.evidenceId && !r.thumb)
      .map((r) => ({ orderId, evidenceId: r.evidenceId }));
    if (!entries.length) return Promise.resolve();
    const seq = (this._rowThumbSeq || 0) + 1;
    this._rowThumbSeq = seq;
    return ui.prefetchOrderMedia(entries).then((resolved) => {
      if (
        this._rowThumbSeq !== seq ||
        !resolved ||
        !Object.keys(resolved).length ||
        !this.data.order ||
        this.data.order.id !== orderId
      ) {
        return;
      }
      let changed = false;
      const nextRows = (this.data.rows || []).map((r) => {
        if (!r || r.thumb || !r.evidenceId) return r;
        const hit = resolved[orderId + ":" + r.evidenceId];
        if (!hit) return r;
        changed = true;
        return Object.assign({}, r, { thumb: hit });
      });
      if (changed) {
        this.setData({ rows: nextRows });
      }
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
