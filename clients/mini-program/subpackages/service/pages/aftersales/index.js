const ui = require("../../../../utils/ui");
const api = require("../../../../utils/api");
const { isInternalIdentifier } = require("../../../../utils/format");
const afterSalesView = require("../../../../utils/afterSalesView");
const subscribeNotify = require("../../../../utils/subscribeNotify");
const { calcOrderRefundedCents } = require("../../../../utils/orderView");

function computeTaxConservation(order, requestedCents) {
  const o = order || null;
  const paidCents = o
    ? Math.max(0, Number(o.totalCents || 0) || (Number(o.goodsCents || 0) + Number(o.freightCents || 0)))
    : 0;
  return {
    paidCents,
    paidText: ui.money(paidCents),
    refundedCents: o ? calcOrderRefundedCents(o) : 0,
    requestedCents: Math.max(0, Math.floor(Number(requestedCents || 0))),
  };
}

function caseHasUnresolvedInternalClaim(c) {
  if (!c || !Array.isArray(c.assetClaims) || !c.assetClaims.length) return false;
  return c.assetClaims.some((claim) => {
    if (!claim || typeof claim !== "object") return false;
    const hasReadableName = [claim.assetName, claim.name, claim.title].some(
      (v) => String(v || "").trim() && !isInternalIdentifier(v),
    );
    if (hasReadableName) return false;
    const ref = String(claim.assetRef || "").trim();
    return Boolean(ref && isInternalIdentifier(ref));
  });
}

function decorateCaseRow(c, orderAssetCache) {
  const assetMap =
    c && c.orderId && orderAssetCache ? orderAssetCache[c.orderId] : undefined;
  const dec = afterSalesView.decorateCase(c, assetMap);
  const rawCounter = String(dec.counterAmountText || "");
  return Object.assign({}, dec, {
    counterShortText: rawCounter.endsWith(".00")
      ? rawCounter.slice(0, -3)
      : rawCounter,
  });
}

function buildAssetChecklist(order, clearanceAssets) {
  const allocMap = Object.create(null);
  if (order && Array.isArray(order.lines)) {
    for (const line of order.lines) {
      const raw = line && line.disclosureSnapshot;
      if (typeof raw !== "string" || !raw.trim()) continue;
      try {
        const snap = JSON.parse(raw);
        if (snap && Array.isArray(snap.assets)) {
          for (const a of snap.assets) {
            if (a && a.assetRef) {
              const cents = Number(a.allocatedPriceCents || a.unitAllocatedPriceCents || 0);
              if (cents > 0) allocMap[String(a.assetRef).trim()] = cents;
            }
          }
        }
      } catch (ignored) {}
    }
  }
  return (clearanceAssets || []).map((a, idx) => {
    const allocCents = allocMap[a.assetRef] || 0;
    return Object.assign({}, a, {
      index: idx,
      allocatedPriceCents: allocCents,
      allocatedPriceText: allocCents > 0 ? ui.money(allocCents) : "",
      selected: false,
      damagedQty: "1",
      amountYuan: "",
    });
  });
}

function syncAssetClaimsFromChecklist(checklist) {
  const selected = (checklist || []).filter((x) => x.selected);
  return selected.map((x, idx) => ({
    id: "claim_" + (idx + 1),
    lineId: x.lineId,
    assetRef: x.assetRef,
    assetIndex: x.index,
    assetLabel: x.label,
    maxQty: x.quantity,
    damagedQty: x.damagedQty || "1",
    issueNote: x.issueNote || "",
    amountYuan: x.amountYuan || "",
  }));
}

function computeRequestedCents(data) {
  if (data.resolutionMode === "PARTIAL_ASSET_RETURN") {
    let total = 0;
    for (const c of data.assetClaims || []) {
      const cents = afterSalesView.parseYuanInputToCents(c.amountYuan);
      if (cents !== null && cents > 0) total += cents;
    }
    return total;
  }
  if (data.resolutionMode === "NEGOTIATED_COMPENSATION") {
    let total = 0;
    for (const r of data.rows || []) {
      const cents = afterSalesView.parseYuanInputToCents(r.claimYuan);
      if (cents !== null && cents > 0) total += cents;
    }
    return total;
  }
  // QUANTITY_REFUND estimate in integer cents
  let total = 0;
  const lineMap = Object.create(null);
  if (data.order && Array.isArray(data.order.lines)) {
    for (const line of data.order.lines) lineMap[line.lineId] = line;
  }
  for (const r of data.rows || []) {
    const qty = Math.max(0, Math.floor(Number(r.quantity || 0)));
    if (qty <= 0) continue;
    const line = lineMap[r.id];
    if (line && Number(line.quantity || 0) > 0 && Number(line.goodsCents || 0) > 0) {
      total += Math.round((Number(line.goodsCents) * qty) / Number(line.quantity));
    }
  }
  if (data.canRefundFreight && data.includeFreight && data.order) {
    const freightCents = Math.max(0, Number(data.order.freightCents || 0));
    const freightPaid = Math.max(
      0,
      Number((data.order.refundBudget && data.order.refundBudget.freightPaid) || 0),
    );
    total += Math.max(0, freightCents - freightPaid);
  }
  return total;
}

Page({
  /** @type {Record<string, Record<string, string>> | null} */
  _orderAssetNameCache: null,
  _casesSeq: 0,
  _unloaded: false,

  data: {
    activeTab: "list",
    orderId: "",
    order: null,
    pools: null,
    shipmentsById: {},
    loaded: false,
    loading: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",

    reasonPills: afterSalesView.REASON_PILLS,
    carrierPills: afterSalesView.CARRIER_PILLS,

    resolutionMode: "QUANTITY_REFUND",
    type: "REFUND_ONLY",
    refundTargets: [],
    refundTargetIndex: 0,
    hasShippedAny: false,
    canReturnRefund: false,
    canNegotiatedCompensation: false,
    isTakeAllClearance: false,
    canPartialAssetReturn: false,
    clearanceAssets: [],
    assetChecklist: [],
    assetClaims: [],
    clearanceRemainingCents: 0,
    clearanceRemainingMoneyText: "0.00",
    partialClaimsTotalText: "0.00",
    claimSeq: 2,
    canRefundFreight: false,
    includeFreight: false,
    rows: [],
    reason: "",

    evidenceIds: [],
    evidencePreviews: [],
    remoteEvidenceThumbs: {},
    id: "",
    item: null,
    taxCalc: computeTaxConservation(null, 0),

    cases: [],
    expandedCaseId: "",

    returnModalOpen: false,
    returnCaseId: "",
    returnCarrier: "顺丰速运",
    returnTrackingNo: "",

    disputeModalOpen: false,
    disputeCaseId: "",
    disputeReason: "",

    counterModalOpen: false,
    counterCaseId: "",
    counterAmountText: "",
    counterNote: "",
  },

  onLoad(options) {
    this._unloaded = false;
    this._orderAssetNameCache = this._orderAssetNameCache || Object.create(null);
    const orderId = (options && options.orderId) ? String(options.orderId).trim() : "";
    this.setData({
      orderId,
      activeTab: orderId ? "apply" : "list",
    });
    subscribeNotify.prefetchSubscribeHealth(this, ui.api);
  },

  onUnload() {
    this._unloaded = true;
  },

  onShow() {
    if (!api.session()) {
      api.requireLogin(
        ui.routes.ROUTES.AFTERSALES +
          (this.data.orderId ? "?orderId=" + encodeURIComponent(this.data.orderId) : ""),
      );
      return;
    }
    this.load();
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
    const apiRef = ui.api;
    this.setData({ loading: true, error: "" });
    try {
      const tasks = [this.loadCases()];
      if (this.data.orderId) {
        tasks.push(this.loadOrderForApply(this.data.orderId));
      }
      await Promise.allSettled(tasks);
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadCases() {
    const apiRef = ui.api;
    this._casesSeq = (this._casesSeq || 0) + 1;
    const seq = this._casesSeq;
    const cache =
      this._orderAssetNameCache || (this._orderAssetNameCache = Object.create(null));
    try {
      const list = await apiRef.all("aftersales");
      if (seq !== this._casesSeq || this._unloaded) return;
      const rawCases = Array.isArray(list) ? list : [];
      if (
        this.data.order &&
        this.data.order.id &&
        !Object.prototype.hasOwnProperty.call(cache, this.data.order.id)
      ) {
        cache[this.data.order.id] = afterSalesView.buildAssetNameMapFromOrders([
          this.data.order,
        ]);
      }
      this.setData({
        cases: rawCases.map((c) => decorateCaseRow(c, cache)),
      });

      const needOrderIds = Array.from(
        new Set(
          rawCases
            .filter(
              (c) =>
                c &&
                c.orderId &&
                !Object.prototype.hasOwnProperty.call(cache, String(c.orderId)) &&
                caseHasUnresolvedInternalClaim(c),
            )
            .map((c) => String(c.orderId)),
        ),
      ).slice(0, 5);
      if (needOrderIds.length > 0) {
        this.backfillCaseAssetNames(rawCases, needOrderIds, seq);
      }
    } catch (e) {
      if (seq === this._casesSeq && !this._unloaded) {
        this.setData({ error: (e && e.message) || "售后记录加载失败" });
      }
    }
  },

  async backfillCaseAssetNames(rawCases, orderIds, seq) {
    const apiRef = ui.api;
    const cache =
      this._orderAssetNameCache || (this._orderAssetNameCache = Object.create(null));
    let cursor = 0;
    let updatedAny = false;
    const worker = async () => {
      while (!this._unloaded && seq === this._casesSeq) {
        const idx = cursor;
        cursor += 1;
        if (idx >= orderIds.length) return;
        const oid = orderIds[idx];
        try {
          const order = await apiRef.request(
            "/api/resources/orders/" + encodeURIComponent(oid),
          );
          if (order) {
            cache[oid] = afterSalesView.buildAssetNameMapFromOrders([order]);
            updatedAny = true;
          }
        } catch (ignored) {}
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(2, orderIds.length) }, () => worker()),
    );
    if (updatedAny && seq === this._casesSeq && !this._unloaded) {
      this.setData({
        cases: rawCases.map((c) => decorateCaseRow(c, cache)),
      });
    }
  },

  async loadOrderForApply(orderId) {
    const apiRef = ui.api;
    try {
      const order = await apiRef.request("/api/resources/orders/" + encodeURIComponent(orderId));
      if (!order) return;
      const cache =
        this._orderAssetNameCache || (this._orderAssetNameCache = Object.create(null));
      if (order.id) {
        cache[order.id] = afterSalesView.buildAssetNameMapFromOrders([order]);
      }
      const [poolsRes, shipsRes] = await Promise.allSettled([
        apiRef.request("/api/orders/" + encodeURIComponent(orderId) + "/aftersales-pools"),
        apiRef.all("shipments", { orderId }),
      ]);
      const pools = poolsRes.status === "fulfilled" ? poolsRes.value : null;
      const shipments =
        shipsRes.status === "fulfilled" && Array.isArray(shipsRes.value)
          ? shipsRes.value
          : [];
      const formState = afterSalesView.buildOrderAfterSalesFormState(
        order,
        shipments,
        pools,
        this.data.type,
        this.data.includeFreight,
      );
      const assetChecklist = buildAssetChecklist(order, formState.clearanceAssets);
      // Pre-select first sub-asset when available for convenience in partial asset mode
      if (assetChecklist.length > 0) {
        assetChecklist[0].selected = true;
      }
      const nextPatch = Object.assign({}, formState, {
        assetChecklist,
        assetClaims:
          formState.canPartialAssetReturn && assetChecklist.length > 0
            ? syncAssetClaimsFromChecklist(assetChecklist)
            : formState.assetClaims,
      });
      nextPatch.partialClaimsTotalText = afterSalesView.computePartialClaimsTotalText(
        nextPatch.assetClaims,
      );
      nextPatch.taxCalc = computeTaxConservation(order, computeRequestedCents(nextPatch));
      this.setData(nextPatch);

      if (typeof ui.prefetchOrderMedia === "function") {
        const mediaEntries = (this.data.rows || [])
          .filter((row) => row && row.evidenceId)
          .map((row) => ({ orderId: order.id, evidenceId: row.evidenceId }));
        if (mediaEntries.length) {
          ui.prefetchOrderMedia(mediaEntries).then((resolved) => {
            if (!resolved) return;
            const refreshedRows = (this.data.rows || []).map((row) => {
              const hit = row.evidenceId ? resolved[order.id + ":" + row.evidenceId] : "";
              return hit ? Object.assign({}, row, { thumb: hit }) : row;
            });
            this.setData({ rows: refreshedRows });
          });
        }
      }
    } catch (e) {
      this.setData({ error: (e && e.message) || "订单信息加载失败" });
    }
  },

  refreshTaxCalc(extra) {
    const merged = Object.assign({}, this.data, extra || {});
    this.setData(
      Object.assign({}, extra || {}, {
        partialClaimsTotalText: afterSalesView.computePartialClaimsTotalText(
          merged.assetClaims || [],
        ),
        taxCalc: computeTaxConservation(merged.order, computeRequestedCents(merged)),
      }),
    );
  },

  onSwitchTab(e) {
    const tab = (e && e.currentTarget && e.currentTarget.dataset.tab) || "list";
    this.setData({ activeTab: tab });
  },

  onSelectResolutionMode(e) {
    const mode = (e && e.currentTarget && e.currentTarget.dataset.mode) || "QUANTITY_REFUND";
    const patch = { resolutionMode: mode };
    if (mode === "PARTIAL_ASSET_RETURN") {
      patch.type = "RETURN_REFUND";
      if (this.data.assetChecklist.length > 0) {
        patch.assetClaims = syncAssetClaimsFromChecklist(this.data.assetChecklist);
      }
    } else if (mode === "NEGOTIATED_COMPENSATION") {
      patch.type = "REFUND_ONLY";
    }
    this.refreshTaxCalc(patch);
  },

  onSelectType(e) {
    const nextType = (e && e.currentTarget && e.currentTarget.dataset.type) || "REFUND_ONLY";
    if (nextType === "RETURN_REFUND" && !this.data.canReturnRefund) {
      wx.showToast({ title: "当前暂无已签收可退货商品", icon: "none" });
      return;
    }
    const targetValue = afterSalesView.resolveTargetValue(
      this.data.refundTargets,
      this.data.refundTargetIndex,
    );
    const nextRows = afterSalesView.decorateRowsForTarget(
      this.data.rows,
      nextType,
      targetValue,
      this.data.pools,
      this.data.shipmentsById,
    );
    const canRefundFreight = afterSalesView.computeCanRefundFreight(this.data.order, nextRows);
    this.refreshTaxCalc({
      type: nextType,
      rows: nextRows,
      canRefundFreight,
      includeFreight: canRefundFreight ? this.data.includeFreight : false,
    });
  },

  onToggleFreight() {
    if (!this.data.canRefundFreight) return;
    this.refreshTaxCalc({ includeFreight: !this.data.includeFreight });
  },

  onQtyStep(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    const delta = Number((e && e.currentTarget && e.currentTarget.dataset.delta) || 0);
    if (!id || !delta) return;
    const nextRows = this.data.rows.map((r) => {
      if (r.id !== id) return r;
      const max = Number(r.currentMax !== undefined ? r.currentMax : r.maximum || 0);
      const nextQty = Math.max(0, Math.min(max, Number(r.quantity || 0) + delta));
      return Object.assign({}, r, {
        quantity: nextQty,
        canMinus: nextQty > 0,
        canPlus: nextQty < max,
      });
    });
    const canRefundFreight = afterSalesView.computeCanRefundFreight(this.data.order, nextRows);
    this.refreshTaxCalc({
      rows: nextRows,
      canRefundFreight,
      includeFreight: canRefundFreight ? this.data.includeFreight : false,
    });
  },

  onRowClaimInput(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    const value = String((e && e.detail && e.detail.value) || "");
    const nextRows = this.data.rows.map((r) =>
      r.id === id ? Object.assign({}, r, { claimYuan: value }) : r,
    );
    this.refreshTaxCalc({ rows: nextRows });
  },

  onToggleAsset(e) {
    const idx = Number(e && e.currentTarget && e.currentTarget.dataset.index);
    const checklist = this.data.assetChecklist.map((a, i) =>
      i === idx ? Object.assign({}, a, { selected: !a.selected }) : a,
    );
    this.refreshTaxCalc({
      assetChecklist: checklist,
      assetClaims: syncAssetClaimsFromChecklist(checklist),
    });
  },

  onAssetQtyInput(e) {
    const idx = Number(e && e.currentTarget && e.currentTarget.dataset.index);
    const val = String((e && e.detail && e.detail.value) || "").replace(/\D/g, "");
    const checklist = this.data.assetChecklist.map((a, i) =>
      i === idx ? Object.assign({}, a, { damagedQty: val }) : a,
    );
    this.refreshTaxCalc({
      assetChecklist: checklist,
      assetClaims: syncAssetClaimsFromChecklist(checklist),
    });
  },

  onAssetAmountInput(e) {
    const idx = Number(e && e.currentTarget && e.currentTarget.dataset.index);
    const val = String((e && e.detail && e.detail.value) || "");
    const checklist = this.data.assetChecklist.map((a, i) =>
      i === idx ? Object.assign({}, a, { amountYuan: val }) : a,
    );
    this.refreshTaxCalc({
      assetChecklist: checklist,
      assetClaims: syncAssetClaimsFromChecklist(checklist),
    });
  },

  onReasonPillTap(e) {
    const pill = (e && e.currentTarget && e.currentTarget.dataset.reason) || "";
    if (!pill) return;
    this.setData({ reason: pill });
  },

  onFormInput(e) {
    this.setData(ui.form(e));
  },

  upload() {
    return this.onUploadEvidence();
  },

  async onUploadEvidence() {
    if (this.data.evidenceIds.length >= 6) {
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "最多上传 6 张凭证图片", icon: "none" });
      }
      return;
    }
    try {
      const uploaded = await ui.api.upload("AFTERSALES");
      if (!uploaded) return;
      const id = (uploaded && uploaded.id) || (typeof uploaded === "string" ? uploaded : "");
      if (!id) throw new Error("凭证上传未返回有效编号");
      const url = (uploaded && (uploaded.publicUrl || uploaded.tempFilePath)) || "";
      this.setData({
        evidenceIds: this.data.evidenceIds.concat(id),
        evidencePreviews: this.data.evidencePreviews.concat({ id, url }),
      });
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "凭证已上传", icon: "success" });
      }
    } catch (err) {
      const msg = String((err && (err.errMsg || err.message)) || "");
      if (msg.includes("cancel")) return;
      this.setData({ error: (err && err.message) || "上传失败，请重试" });
    }
  },

  async hydrateRemoteEvidence(evidenceIds) {
    const ids = Array.isArray(evidenceIds) ? evidenceIds.filter(Boolean) : [];
    const nextThumbs = Object.assign({}, this.data.remoteEvidenceThumbs || {});
    if (!ids.length) {
      this.setData({ remoteEvidenceThumbs: nextThumbs });
      return;
    }
    const CONCURRENCY = 3;
    let cursor = 0;
    let aborted = false;
    let abortError = "";
    const abortForLogin = (message) => {
      if (aborted) return;
      aborted = true;
      abortError = message || "登录已失效，请重新登录";
    };
    const worker = async () => {
      while (!aborted) {
        const idx = cursor;
        cursor += 1;
        if (idx >= ids.length) return;
        const id = ids[idx];
        try {
          const tempPath = await ui.api.downloadOrderMedia(this.data.orderId || "ord", id);
          if (aborted) return;
          if (tempPath) nextThumbs[id] = tempPath;
        } catch (err) {
          if (err && err.loginRequired) {
            abortForLogin(err.message);
            return;
          }
        }
        if (typeof ui.api.session === "function" && !ui.api.session()) {
          abortForLogin("登录已失效，请重新登录");
          return;
        }
      }
    };
    const poolSize = Math.min(CONCURRENCY, ids.length);
    await Promise.all(Array.from({ length: poolSize }, () => worker()));
    if (aborted) {
      this.setData({
        authState: "LOGIN_REQUIRED",
        error: abortError,
      });
      return;
    }
    this.setData({ remoteEvidenceThumbs: nextThumbs });
  },

  async previewRemoteEvidence(e) {
    const id =
      (e && e.currentTarget && e.currentTarget.dataset && (e.currentTarget.dataset.id || e.currentTarget.dataset.evidenceId)) ||
      "";
    if (!id) return;
    try {
      const tempPath = await ui.api.downloadOrderMedia(this.data.orderId || "ord", id);
      if (typeof ui.api.session === "function" && !ui.api.session()) {
        this.setData({
          authState: "LOGIN_REQUIRED",
          error: "登录已失效，请重新登录",
        });
        return;
      }
      if (tempPath && typeof wx !== "undefined" && typeof wx.previewImage === "function") {
        wx.previewImage({ current: tempPath, urls: [tempPath] });
      }
    } catch (err) {
      if (err && err.loginRequired) {
        this.setData({
          authState: "LOGIN_REQUIRED",
          error: err.message || "登录已失效，请重新登录",
        });
      }
    }
  },

  onRowThumbError(e) {
    const idx = Number(
      e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index,
    );
    if (Number.isNaN(idx) || idx < 0) return;
    const rows = Array.isArray(this.data.rows) ? this.data.rows : [];
    const row = rows[idx];
    const fallback = "/assets/icons/empty-box.png";
    if (!row || row.thumb === fallback) return;
    const nextRows = rows.slice();
    nextRows[idx] = Object.assign({}, row, { thumb: fallback });
    this.setData({ rows: nextRows });
  },

  onEvidenceImgError(e) {
    const id =
      e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id;
    if (!id) return;
    const list = Array.isArray(this.data.evidencePreviews)
      ? this.data.evidencePreviews
      : [];
    const target = list.find((x) => x.id === id);
    const fallback = "/assets/icons/empty-box.png";
    if (!target || target.url === fallback) return;
    this.setData({
      evidencePreviews: list.map((x) =>
        x.id === id ? Object.assign({}, x, { url: fallback }) : x,
      ),
    });
  },

  onRemoveEvidence(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    this.setData({
      evidenceIds: this.data.evidenceIds.filter((x) => x !== id),
      evidencePreviews: this.data.evidencePreviews.filter((x) => x.id !== id),
    });
  },

  onPreviewEvidence(e) {
    const url = e && e.currentTarget && e.currentTarget.dataset.url;
    if (!url) return;
    wx.previewImage({
      urls: this.data.evidencePreviews.map((x) => x.url),
      current: url,
    });
  },

  submit() {
    return this.onSubmitOpen();
  },

  async onSubmitOpen() {
    const built = afterSalesView.validateAndBuildOpenPayload(this.data);
    if (!built.ok) {
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: built.error || "请检查售后表单", icon: "none" });
      }
      this.setData({ error: built.error || "" });
      return;
    }
    subscribeNotify.requestSubscribeFromTap(this, ui.api, [
      "AFTERSALES_RESULT",
    ]);
    await ui.run(this, async () => {
      await ui.api.command("aftersales.open", built.payload);
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "售后申请已提交", icon: "success" });
      }
      this.setData({
        activeTab: "list",
        reason: "",
        evidenceIds: [],
        evidencePreviews: [],
      });
      await this.load();
    });
  },

  onToggleCaseTimeline(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    this.setData({
      expandedCaseId: this.data.expandedCaseId === id ? "" : id,
    });
  },

  onOpenReturnModal(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    this.setData({
      returnModalOpen: true,
      returnCaseId: id,
      returnCarrier: "顺丰速运",
      returnTrackingNo: "",
    });
  },

  onCloseReturnModal() {
    this.setData({ returnModalOpen: false });
  },

  onReturnPopupVisibleChange(e) {
    if ((!e || !e.detail || !e.detail.visible) && this.data.returnModalOpen) {
      this.onCloseReturnModal();
    }
  },

  onSelectCarrier(e) {
    const carrier = (e && e.currentTarget && e.currentTarget.dataset.carrier) || "";
    this.setData({ returnCarrier: carrier });
  },

  async onSubmitReturn() {
    const carrier = String(this.data.returnCarrier || "").trim();
    const trackingNo = String(this.data.returnTrackingNo || "").trim();
    if (!carrier || !trackingNo) {
      wx.showToast({ title: "请填写物流公司与回寄单号", icon: "none" });
      return;
    }
    await ui.run(this, async () => {
      await api.command("aftersales.return", {
        afterSalesId: this.data.returnCaseId,
        carrier,
        trackingNo,
      });
      this.setData({ returnModalOpen: false });
      wx.showToast({ title: "回寄单号已提交", icon: "success" });
      await this.loadCases();
    });
  },

  withdraw(e) {
    const id =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) ||
      this.data.id ||
      "";
    if (!id) return Promise.resolve();
    const doWithdraw = async () => {
      await ui.run(this, async () => {
        await ui.api.command("aftersales.withdraw", { afterSalesId: id });
        this.setData({
          reason: "",
          carrier: "",
          trackingNo: "",
          disputeReason: "",
          returnCarrier: "",
          returnTrackingNo: "",
          returnModalOpen: false,
          disputeModalOpen: false,
        });
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "已撤回", icon: "none" });
        }
        await this.load();
      });
    };
    if (typeof wx !== "undefined" && typeof wx.showModal === "function") {
      return new Promise((resolve) => {
        wx.showModal({
          title: "撤回售后申请",
          content: "撤回后本单将关闭，如仍有问题可重新申请（在剩余可退额度内）。",
          confirmText: "确认撤回",
          success: async (res) => {
            if (res && res.confirm) await doWithdraw();
            resolve(undefined);
          },
          fail: () => resolve(undefined),
        });
      });
    }
    return doWithdraw();
  },

  onWithdrawCase(e) {
    return this.withdraw(e);
  },

  acceptCounter(e) {
    const id =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) ||
      this.data.counterCaseId ||
      this.data.id ||
      "";
    if (!id) return Promise.resolve();
    const amountText =
      this.data.counterAmountText ||
      (this.data.item && this.data.item.counterAmountText) ||
      "0.00";
    const doAccept = () =>
      ui.run(this, async () => {
        await ui.api.command("aftersales.confirmCounter", {
          caseId: id,
          accept: true,
          note: String(this.data.counterNote || "").trim() || "买家确认接受商家协商赔偿方案",
        });
        this.setData({ counterModalOpen: false, counterNote: "" });
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "已接受协商方案", icon: "success" });
        }
        await this.load();
      });
    if (typeof wx !== "undefined" && typeof wx.showModal === "function") {
      return new Promise((resolve) => {
        wx.showModal({
          title: "接受商家协商方案？",
          content: "确认接受商家协商赔付 ¥" + amountText + " 吗？",
          confirmText: "确认接受",
          success: async (res) => {
            if (res && res.confirm) await doAccept();
            resolve(undefined);
          },
          fail: () => resolve(undefined),
        });
      });
    }
    return doAccept();
  },

  rejectCounter(e) {
    const id =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) ||
      this.data.counterCaseId ||
      this.data.id ||
      "";
    if (!id) return Promise.resolve();
    const amountText =
      this.data.counterAmountText ||
      (this.data.item && this.data.item.counterAmountText) ||
      "0.00";
    const doReject = () =>
      ui.run(this, async () => {
        await ui.api.command("aftersales.confirmCounter", {
          caseId: id,
          accept: false,
          note: String(this.data.counterNote || "").trim() || "买家拒绝商家协商方案",
        });
        this.setData({ counterModalOpen: false, counterNote: "" });
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "已拒绝协商方案", icon: "success" });
        }
        await this.load();
      });
    if (typeof wx !== "undefined" && typeof wx.showModal === "function") {
      return new Promise((resolve) => {
        wx.showModal({
          title: "拒绝商家协商方案？",
          content: "确认拒绝商家当前反报价 ¥" + amountText + " 吗？",
          confirmText: "确认拒绝",
          success: async (res) => {
            if (res && res.confirm) await doReject();
            resolve(undefined);
          },
          fail: () => resolve(undefined),
        });
      });
    }
    return doReject();
  },

  onQuickAcceptCounter(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    const target = this.data.cases.find((c) => c.id === id);
    if (!target) return Promise.resolve();
    this.setData({
      counterCaseId: id,
      counterAmountText: target.counterAmountText || "",
      counterNote: "",
    });
    return this.acceptCounter({ currentTarget: { dataset: { id } } });
  },

  onOpenDisputeFromCounter() {
    const id = this.data.counterCaseId;
    this.setData({
      counterModalOpen: false,
      disputeModalOpen: Boolean(id),
      disputeCaseId: id || "",
      disputeReason: "",
    });
  },

  onOpenCounterModal(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    const target = this.data.cases.find((c) => c.id === id);
    if (!target) return;
    this.setData({
      counterModalOpen: true,
      counterCaseId: id,
      counterAmountText: target.counterAmountText || "",
      counterNote: "",
    });
  },

  onCloseCounterModal() {
    this.setData({ counterModalOpen: false });
  },

  onCounterPopupVisibleChange(e) {
    if ((!e || !e.detail || !e.detail.visible) && this.data.counterModalOpen) {
      this.onCloseCounterModal();
    }
  },

  onConfirmCounter(e) {
    const accept = (e && e.currentTarget && e.currentTarget.dataset.accept) === "1";
    return accept ? this.acceptCounter(e) : this.rejectCounter(e);
  },

  onOpenDisputeModal(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    this.setData({
      disputeModalOpen: true,
      disputeCaseId: id,
      disputeReason: "",
    });
  },

  onCloseDisputeModal() {
    this.setData({ disputeModalOpen: false });
  },

  onDisputePopupVisibleChange(e) {
    if ((!e || !e.detail || !e.detail.visible) && this.data.disputeModalOpen) {
      this.onCloseDisputeModal();
    }
  },

  async onSubmitDispute() {
    const reason = String(this.data.disputeReason || "").trim();
    if (!reason) {
      wx.showToast({ title: "请填写客服复核说明", icon: "none" });
      return;
    }
    await ui.run(this, async () => {
      await api.command("aftersales.dispute", {
        afterSalesId: this.data.disputeCaseId,
        reason,
      });
      this.setData({ disputeModalOpen: false });
      wx.showToast({ title: "已提交客服复核", icon: "success" });
      await this.loadCases();
    });
  },

  onOpenOrder(e) {
    const orderId = e && e.currentTarget && e.currentTarget.dataset.orderId;
    if (!orderId) return;
    ui.go(ui.routes.ROUTES.ORDER + "?id=" + encodeURIComponent(orderId));
  },

  onGoOrders() {
    ui.go(ui.routes.ROUTES.ORDERS);
  },

  onStopProp() {},
});
