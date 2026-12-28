const brand = require("../../../../generated/brand");
const ui = require("../../../../utils/ui");
const api = require("../../../../utils/api");
const invoiceUtil = require("../../../../utils/invoice");
const { calcOrderRefundedCents } = require("../../../../utils/orderView");

function buildSheetProfiles(profiles, requestOrder) {
  return (profiles || []).map((p) => {
    const supported = requestOrder
      ? p.invoiceType === "SPECIAL"
        ? Boolean(requestOrder.supportsSpecial)
        : Boolean(requestOrder.supportsNormal)
      : true;
    return Object.assign({}, p, {
      supported,
      compatible: supported,
      incompatibleLabel: supported ? "" : "卖家不支持",
    });
  });
}

function resolveNextRequestSelection(
  sheetProfiles,
  currentId,
  requestOrder,
  currentForm,
  manualInlineSelected,
) {
  const currentMatch = (sheetProfiles || []).find((p) => p && p.id === currentId);
  const firstSupported = (sheetProfiles || []).find((p) => p && p.supported);
  const nextProfileId =
    (currentId === "__INLINE__" && manualInlineSelected) ||
    (currentMatch && currentMatch.supported)
      ? currentId
      : firstSupported
        ? firstSupported.id
        : "__INLINE__";
  const nextForm = Object.assign({}, currentForm || invoiceUtil.emptyInvoiceForm());
  if (requestOrder) {
    if (nextForm.invoiceType === "SPECIAL" && !requestOrder.supportsSpecial && requestOrder.supportsNormal) {
      nextForm.invoiceType = "NORMAL";
    } else if (nextForm.invoiceType === "NORMAL" && !requestOrder.supportsNormal && requestOrder.supportsSpecial) {
      nextForm.invoiceType = "SPECIAL";
      nextForm.buyerKind = "ENTERPRISE";
    }
  }
  return { nextProfileId, nextForm };
}

function buildVatPreview(inv, order) {
  const netCents = Math.max(0, Number((inv && inv.amountCents) || 0));
  const exTaxCents = Math.round((netCents * 100) / 113);
  const taxCents = netCents - exTaxCents;
  const refundedCents = order ? calcOrderRefundedCents(order) : 0;
  const isSpecial = inv && inv.invoiceType === "SPECIAL";
  return {
    id: inv.id,
    evidenceId: inv.evidenceId || "",
    invoiceNo: inv.invoiceNo || ("待核发 #" + ui.shortId(inv.id)),
    issuedDate: ui.timeText(inv.issuedAt || inv.updatedAt || inv.createdAt),
    title: inv.title || "",
    taxId: inv.taxId || "",
    sellerName: brand.legalEntityName,
    invoiceTitle: isSpecial ? "电子发票（增值税专用发票）" : "电子发票（增值税普通发票）",
    orderShortNo: "#" + ui.shortId(inv.orderId),
    refundedCents,
    refundedText: refundedCents > 0 ? ui.money(refundedCents) : "",
    netCents,
    netText: ui.money(netCents),
    exTaxCents,
    exTaxText: ui.money(exTaxCents),
    taxCents,
    taxText: ui.money(taxCents),
    email: inv.email || "",
  };
}

Page({
  data: {
    activeTab: "invoices",
    orderId: "",
    order: null,
    eligibility: null,
    legalEntityName: brand.legalEntityName,

    loading: false,
    loaded: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",

    invoices: [],
    nextCursor: "",
    loadingMore: false,

    profiles: [],
    sheetProfiles: [],
    eligibleOrders: [],
    selectedProfileId: "__INLINE__",
    requestOrder: null,
    sheetError: "",
    sheetErrorRef: "",

    previewOpen: false,
    preview: null,

    profileSheetOpen: false,
    formOpen: false,
    editingProfileId: "",
    editingId: "",
    form: invoiceUtil.emptyInvoiceForm(),
    formError: "",

    requestSheetOpen: false,
    requestProfileId: "",
    manualInlineSelected: false,
    autoOpenedForOrderId: "",
    requestForm: invoiceUtil.emptyInvoiceForm(),
    requestError: "",
  },

  onLoad(options) {
    const orderId = options && options.orderId ? String(options.orderId).trim() : "";
    const tab = options && options.tab === "profiles" ? "profiles" : "invoices";
    this.setData({
      orderId,
      activeTab: tab,
      manualInlineSelected: false,
      autoOpenedForOrderId: "",
    });
  },

  onShow() {
    if (!api.session()) {
      api.requireLogin(
        ui.routes.ROUTES.INVOICES +
          (this.data.orderId ? "?orderId=" + encodeURIComponent(this.data.orderId) : ""),
      );
      return;
    }
    this.loadAll();
  },

  async onPullDownRefresh() {
    try {
      await this.loadAll();
    } finally {
      if (typeof wx.stopPullDownRefresh === "function") {
        wx.stopPullDownRefresh();
      }
    }
  },

  async load() {
    const apiRef = ui.api;
    this.setData({ loading: true, error: "", errorRef: "" });
    try {
      const [orders, invoices, profiles] = await Promise.all([
        apiRef.all("orders"),
        apiRef.all("invoices"),
        apiRef.all("invoiceProfiles"),
      ]);
      const invArr = Array.isArray(invoices) ? invoices : [];
      const profArr = (Array.isArray(profiles) ? profiles : []).map(invoiceUtil.decorateProfile);
      const ordArr = Array.isArray(orders) ? orders : [];
      const invByOrder = Object.create(null);
      for (const inv of invArr) {
        if (inv && inv.orderId && inv.state !== "REJECTED") {
          invByOrder[inv.orderId] = inv;
        }
      }
      const eligibleOrders = [];
      for (const o of ordArr) {
        if (!o || o.paymentState !== "PAID" || (o.state !== "COMPLETED" && o.state !== "ACTIVE")) {
          continue;
        }
        if (invByOrder[o.id]) continue;
        const snap = o.taxPolicySnapshot || null;
        const types = snap && Array.isArray(snap.supportedInvoiceTypes)
          ? snap.supportedInvoiceTypes
          : o.sellerType === "SELF_OPERATED"
            ? ["NORMAL", "SPECIAL"]
            : ["NORMAL"];
        const supportsNormal = types.includes("NORMAL");
        const supportsSpecial = types.includes("SPECIAL");
        const rb = o.refundBudget || {};
        const total = Math.max(0, Number(o.totalCents || 0));
        const refunded = Math.max(0, Number(rb.refunded || 0));
        const freight = Math.max(0, Number(o.freightCents || 0));
        const freightRefunded = Math.max(0, Number(rb.freightPaid || 0));
        const excludedFreight = snap && snap.freightInvoicable === false
          ? Math.max(0, freight - freightRefunded)
          : 0;
        const netPaidCents = Math.max(0, total - refunded - excludedFreight);
        if (netPaidCents <= 0) continue;
        eligibleOrders.push(
          Object.assign({}, o, {
            netPaidCents,
            netPaidText: ui.money(netPaidCents),
            excludedFreightCents: excludedFreight,
            excludedFreightText: excludedFreight > 0 ? ui.money(excludedFreight) : "",
            supportsNormal,
            supportsSpecial,
          }),
        );
      }
      let requestOrder = null;
      if (this.data.orderId) {
        requestOrder = eligibleOrders.find((o) => o && o.id === this.data.orderId) || null;
      }
      const sheetProfiles = buildSheetProfiles(profArr, requestOrder);
      this.setData({
        invoices: invArr.map(invoiceUtil.decorateInvoiceRecord),
        profiles: profArr,
        sheetProfiles,
        eligibleOrders,
        requestOrder,
        loaded: true,
        error: "",
        errorRef: "",
      });
    } catch (e) {
      this.setData({
        loaded: false,
        error: (e && (e.message || e.errMsg)) || "发票信息加载失败",
        errorRef: (e && e.ref) || "",
        authState: e && e.loginRequired ? "LOGIN_REQUIRED" : "",
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadAll() {
    this.setData({ loading: true, error: "" });
    try {
      const tasks = [this.loadInvoices(true), this.loadProfiles()];
      if (this.data.orderId) {
        tasks.push(this.loadOrderContext(this.data.orderId));
      }
      await Promise.allSettled(tasks);
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadInvoices(reset) {
    const cursor = reset ? "" : this.data.nextCursor;
    if (!reset && (!cursor || this.data.loadingMore)) return;
    if (!reset) this.setData({ loadingMore: true });
    try {
      const page = await api.queryPage("/api/query?scope=buyer&view=invoices", cursor);
      const raw = page && Array.isArray(page.items) ? page.items : [];
      const decorated = raw.map(invoiceUtil.decorateInvoiceRecord);
      this.setData({
        invoices: reset ? decorated : this.data.invoices.concat(decorated),
        nextCursor: (page && page.nextCursor) || "",
      });
    } catch (e) {
      this.setData({ error: (e && e.message) || "发票列表加载失败" });
    } finally {
      this.setData({ loadingMore: false });
    }
  },

  onLoadMoreInvoices() {
    if (this.data.nextCursor) {
      this.loadInvoices(false);
    }
  },

  async loadProfiles() {
    try {
      const list = await api.all("invoiceProfiles");
      const decorated = (list || []).map(invoiceUtil.decorateProfile);
      const sheetProfiles = buildSheetProfiles(decorated, this.data.requestOrder);
      const selection = resolveNextRequestSelection(
        sheetProfiles,
        this.data.requestProfileId,
        this.data.requestOrder,
        this.data.requestForm,
        this.data.manualInlineSelected,
      );
      this.setData({
        profiles: decorated,
        sheetProfiles,
        selectedProfileId: selection.nextProfileId,
        requestProfileId: selection.nextProfileId,
        requestForm: selection.nextForm,
      });
    } catch (e) {
      this.setData({ error: (e && e.message) || "开票抬头加载失败" });
    }
  },

  async loadOrderContext(orderId) {
    try {
      const order = await api.request("/api/resources/orders/" + encodeURIComponent(orderId));
      if (!order) return;
      let existing = null;
      try {
        const invPage = await api.queryPage(
          "/api/query?scope=buyer&view=invoices&orderId=" + encodeURIComponent(orderId),
        );
        existing = (invPage && Array.isArray(invPage.items) && invPage.items[0]) || null;
      } catch (ignored) {}
      const eligibility = invoiceUtil.resolveOrderInvoiceEligibility(order, null, existing);
      const requestOrder =
        eligibility && eligibility.eligible
          ? Object.assign({}, order, {
              netPaidCents: eligibility.netInvoiceableCents,
              netPaidText: ui.money(eligibility.netInvoiceableCents),
              excludedFreightCents: eligibility.excludedFreightCents,
              excludedFreightText:
                eligibility.excludedFreightCents > 0
                  ? ui.money(eligibility.excludedFreightCents)
                  : "",
              supportsNormal: Boolean(eligibility.supportsNormal),
              supportsSpecial: Boolean(eligibility.supportsSpecial),
            })
          : null;
      const sheetProfiles = buildSheetProfiles(this.data.profiles, requestOrder);
      const selection = resolveNextRequestSelection(
        sheetProfiles,
        this.data.requestProfileId,
        requestOrder,
        this.data.requestForm,
        this.data.manualInlineSelected,
      );
      const eligible = Boolean(eligibility && eligibility.eligible);
      const patch = {
        order,
        eligibility,
        requestOrder,
        sheetProfiles,
        selectedProfileId: selection.nextProfileId,
        requestProfileId: selection.nextProfileId,
        requestForm: selection.nextForm,
      };
      if (!eligible) {
        patch.requestSheetOpen = false;
      } else if (
        !this.data.profileSheetOpen &&
        this.data.autoOpenedForOrderId !== orderId
      ) {
        patch.requestSheetOpen = true;
        patch.autoOpenedForOrderId = orderId;
      }
      this.setData(patch);
    } catch (ignored) {}
  },

  onSwitchTab(e) {
    const tab = (e && e.currentTarget && e.currentTarget.dataset.tab) || "invoices";
    this.setData({ activeTab: tab });
  },

  async onOpenPreview(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    const inv = this.data.invoices.find((x) => x.id === id);
    if (!inv) return;
    let order = null;
    if (inv.orderId) {
      try {
        order = await api.request("/api/resources/orders/" + encodeURIComponent(inv.orderId));
      } catch (ignored) {}
    }
    this.setData({
      previewOpen: true,
      preview: buildVatPreview(inv, order),
    });
  },

  onClosePreview() {
    this.setData({ previewOpen: false });
  },

  onPreviewVisibleChange(e) {
    if (!e || !e.detail || !e.detail.visible) {
      this.setData({ previewOpen: false });
    }
  },

  async onDownloadPdf(e) {
    const evidenceId =
      (e && e.currentTarget && e.currentTarget.dataset.evidenceId) ||
      (this.data.preview && this.data.preview.evidenceId) ||
      "";
    if (!evidenceId) {
      wx.showToast({ title: "电子发票 PDF 尚未生成", icon: "none" });
      return;
    }
    await ui.run(this, async () => {
      await api.openEvidencePdf(evidenceId);
    });
  },

  onOpenNewProfile() {
    this.setData({
      profileSheetOpen: true,
      editingProfileId: "",
      form: invoiceUtil.emptyInvoiceForm(),
      formError: "",
    });
  },

  onEditProfile(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    const target = this.data.profiles.find((p) => p.id === id);
    if (!target) return;
    this.setData({
      profileSheetOpen: true,
      editingProfileId: target.id,
      form: {
        invoiceType: target.invoiceType || "NORMAL",
        buyerKind: target.buyerKind || "ENTERPRISE",
        title: target.title || "",
        taxId: target.taxId || "",
        email: target.email || "",
        bankName: target.bankName || "",
        bankAccount: target.bankAccount || "",
        registerAddress: target.registerAddress || "",
        registerPhone: target.registerPhone || "",
      },
      formError: "",
    });
  },

  onCloseProfileSheet() {
    this.setData({ profileSheetOpen: false });
  },

  onProfileSheetVisibleChange(e) {
    if (!e || !e.detail || !e.detail.visible) {
      this.setData({ profileSheetOpen: false });
    }
  },

  onImportWechatTitle() {
    if (typeof wx.chooseInvoiceTitle !== "function") {
      wx.showToast({ title: "当前微信版本暂不支持导入抬头", icon: "none" });
      return;
    }
    wx.chooseInvoiceTitle({
      success: (res) => {
        if (!res) return;
        const isPersonal = String(res.type) === "1";
        this.setData({
          profileSheetOpen: true,
          editingProfileId: "",
          formError: "",
          form: Object.assign(invoiceUtil.emptyInvoiceForm(), {
            buyerKind: isPersonal ? "PERSONAL" : "ENTERPRISE",
            invoiceType: "NORMAL",
            title: res.title || "",
            taxId: res.taxNumber || "",
            bankName: res.bankName || "",
            bankAccount: res.bankAccount || "",
            registerAddress: res.companyAddress || "",
            registerPhone: res.telephone || "",
          }),
        });
      },
      fail: () => {},
    });
  },

  pickInvoiceType(e) {
    const val = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.val) ||
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.value) ||
      "NORMAL";
    const next = Object.assign({}, this.data.form, {
      invoiceType: val,
      buyerKind: val === "SPECIAL" ? "ENTERPRISE" : this.data.form.buyerKind,
    });
    if (val === "NORMAL") {
      next.bankName = "";
      next.bankAccount = "";
      next.registerAddress = "";
      next.registerPhone = "";
    }
    this.setData({ form: next, error: "", formError: "", requestError: "" });
  },

  onFormTypeTap(e) {
    return this.pickInvoiceType(e);
  },

  onFormKindTap(e) {
    const val = (e && e.currentTarget && e.currentTarget.dataset.val) || "ENTERPRISE";
    if (this.data.form.invoiceType === "SPECIAL" && val !== "ENTERPRISE") {
      wx.showToast({ title: "专票仅支持企业抬头", icon: "none" });
      return;
    }
    this.setData({ form: Object.assign({}, this.data.form, { buyerKind: val }) });
  },

  onFormFieldInput(e) {
    const field = e && e.currentTarget && e.currentTarget.dataset.field;
    const val = String((e && e.detail && e.detail.value) || "");
    this.setData({ form: Object.assign({}, this.data.form, { [field]: val }) });
  },

  async onSaveProfile() {
    const err = invoiceUtil.validateInvoiceHeader(this.data.form);
    if (err) {
      this.setData({ formError: err });
      return;
    }
    this.setData({ formError: "" });
    await ui.run(this, async () => {
      const f = this.data.form;
      await api.command("invoice.profileSave", {
        profileId: this.data.editingProfileId || "",
        invoiceType: f.invoiceType,
        buyerKind: f.buyerKind,
        title: String(f.title || "").trim(),
        taxId: String(f.taxId || "").trim(),
        email: String(f.email || "").trim(),
        bankName: String(f.bankName || "").trim(),
        bankAccount: String(f.bankAccount || "").trim(),
        registerAddress: String(f.registerAddress || "").trim(),
        registerPhone: String(f.registerPhone || "").trim(),
      });
      this.setData({ profileSheetOpen: false });
      wx.showToast({ title: "开票抬头已保存", icon: "success" });
      await this.loadProfiles();
    });
  },

  deleteProfile(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    if (!id) return Promise.resolve();
    const doDelete = async () => {
      await ui.run(this, async () => {
        await ui.api.command("invoice.profileDelete", { profileId: id });
        const patch = {};
        if (this.data.editingProfileId === id || this.data.editingId === id) {
          patch.editingProfileId = "";
          patch.editingId = "";
          patch.form = invoiceUtil.emptyInvoiceForm();
          patch.profileSheetOpen = false;
          patch.formOpen = false;
        }
        if (this.data.selectedProfileId === id) {
          patch.selectedProfileId = "__INLINE__";
        }
        if (this.data.requestProfileId === id) {
          patch.requestProfileId = "__INLINE__";
        }
        this.setData(patch);
        if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
          wx.showToast({ title: "已删除", icon: "none" });
        }
        await this.loadProfiles();
      });
    };
    if (typeof wx !== "undefined" && typeof wx.showModal === "function") {
      return new Promise((resolve) => {
        wx.showModal({
          title: "删除开票抬头",
          content: "确定删除该常用开票抬头吗？",
          confirmText: "删除",
          confirmColor: "#DC2626",
          success: async (res) => {
            if (res && res.confirm) await doDelete();
            resolve(undefined);
          },
          fail: () => resolve(undefined),
        });
      });
    }
    return doDelete();
  },

  onDeleteProfile(e) {
    return this.deleteProfile(e);
  },

  openOrderInvoiceSheet(e) {
    const orderId =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.orderId) ||
      this.data.orderId ||
      "";
    const order = (this.data.eligibleOrders || []).find((o) => o && o.id === orderId) || null;
    if (!order) return;
    const sheetProfiles = (this.data.profiles || []).map((p) => {
      const supported =
        p.invoiceType === "SPECIAL" ? order.supportsSpecial : order.supportsNormal;
      return Object.assign({}, p, {
        supported,
        compatible: supported,
        incompatibleLabel: supported ? "" : "卖家不支持",
      });
    });
    const firstSupported = sheetProfiles.find((p) => p.supported);
    const selectedProfileId = firstSupported ? firstSupported.id : "__INLINE__";
    this.setData({
      orderId,
      requestOrder: order,
      sheetProfiles,
      selectedProfileId,
      requestProfileId: selectedProfileId,
      manualInlineSelected: false,
      requestSheetOpen: true,
      requestForm: invoiceUtil.emptyInvoiceForm(),
      sheetError: "",
      sheetErrorRef: "",
      requestError: "",
    });
  },

  pickRequestProfile(e) {
    const id =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) ||
      "__INLINE__";
    if (id !== "__INLINE__") {
      const prof = (this.data.sheetProfiles || []).find((p) => p && p.id === id);
      if (prof && prof.supported === false) {
        this.setData({
          sheetError: "卖家不支持该发票类型，请选择其他抬头或临时填写",
          sheetErrorRef: "",
        });
        return;
      }
    }
    this.setData({
      selectedProfileId: id,
      requestProfileId: id,
      manualInlineSelected: id === "__INLINE__",
      sheetError: "",
      sheetErrorRef: "",
      requestError: "",
    });
  },

  onRequestField(e) {
    return this.onRequestFieldInput(e);
  },

  async submitOrderInvoiceRequest() {
    const order = this.data.requestOrder;
    const orderId = (order && order.id) || this.data.orderId;
    if (!orderId) return;
    const selected = this.data.selectedProfileId || this.data.requestProfileId || "__INLINE__";
    let payload;
    if (selected !== "__INLINE__") {
      const prof = (this.data.sheetProfiles || []).find((p) => p && p.id === selected);
      if (prof && prof.supported === false) {
        this.setData({
          sheetError: "卖家不支持该发票类型，请选择其他抬头",
          sheetErrorRef: "",
        });
        return;
      }
      payload = { orderId, profileId: selected };
    } else {
      const err = invoiceUtil.validateInvoiceHeader(this.data.requestForm);
      if (err) {
        this.setData({ sheetError: err, sheetErrorRef: "", requestError: err });
        return;
      }
      const f = this.data.requestForm;
      payload = {
        orderId,
        profileId: "",
        invoiceType: f.invoiceType,
        buyerKind: f.buyerKind,
        title: String(f.title || "").trim(),
        taxId: String(f.taxId || "").trim(),
        email: String(f.email || "").trim(),
        bankName: String(f.bankName || "").trim(),
        bankAccount: String(f.bankAccount || "").trim(),
        registerAddress: String(f.registerAddress || "").trim(),
        registerPhone: String(f.registerPhone || "").trim(),
      };
    }
    this.setData({ busy: true, sheetError: "", sheetErrorRef: "", requestError: "" });
    try {
      await ui.api.command("invoice.request", payload);
      this.setData({
        requestSheetOpen: false,
        activeTab: "invoices",
        eligibility: null,
        requestOrder: null,
      });
      const refreshTasks = [this.load()];
      if (orderId) {
        refreshTasks.push(this.loadOrderContext(orderId));
      }
      await Promise.allSettled(refreshTasks);
    } catch (e) {
      const msg = (e && (e.message || e.errMsg)) || "开票申请失败";
      this.setData({
        sheetError: msg,
        sheetErrorRef: (e && e.ref) || "",
        requestError: msg,
      });
    } finally {
      this.setData({ busy: false });
    }
  },

  onOpenRequestSheet() {
    if (
      !this.data.orderId ||
      (!this.data.requestOrder &&
        !(this.data.eligibility && this.data.eligibility.eligible)) ||
      (this.data.eligibility && !this.data.eligibility.eligible)
    ) {
      return;
    }
    const sheetProfiles = buildSheetProfiles(this.data.profiles, this.data.requestOrder);
    const selection = resolveNextRequestSelection(
      sheetProfiles,
      this.data.requestProfileId,
      this.data.requestOrder,
      this.data.requestForm,
      this.data.manualInlineSelected,
    );
    this.setData({
      sheetProfiles,
      selectedProfileId: selection.nextProfileId,
      requestProfileId: selection.nextProfileId,
      requestForm: selection.nextForm,
      requestSheetOpen: true,
      autoOpenedForOrderId: this.data.orderId,
      sheetError: "",
      requestError: "",
    });
  },

  onCloseRequestSheet() {
    this.setData({ requestSheetOpen: false });
  },

  onRequestSheetVisibleChange(e) {
    if (!e || !e.detail || !e.detail.visible) {
      this.setData({ requestSheetOpen: false });
    }
  },

  onSelectRequestProfile(e) {
    const id = (e && e.currentTarget && e.currentTarget.dataset.id) || "__INLINE__";
    if (id !== "__INLINE__") {
      const prof = (this.data.sheetProfiles || []).find((p) => p && p.id === id);
      if (prof && prof.supported === false) {
        const msg = "卖家不支持该发票类型，请选择其他抬头或临时填写";
        this.setData({ sheetError: msg, requestError: msg });
        return;
      }
    }
    this.setData({
      selectedProfileId: id,
      requestProfileId: id,
      manualInlineSelected: id === "__INLINE__",
      sheetError: "",
      requestError: "",
    });
  },

  onRequestFieldInput(e) {
    const field = e && e.currentTarget && e.currentTarget.dataset.field;
    const val = String((e && e.detail && e.detail.value) || "");
    this.setData({
      requestForm: Object.assign({}, this.data.requestForm, { [field]: val }),
    });
  },

  onRequestTypeTap(e) {
    const val = (e && e.currentTarget && e.currentTarget.dataset.val) || "NORMAL";
    this.setData({
      requestForm: Object.assign({}, this.data.requestForm, {
        invoiceType: val,
        buyerKind: val === "SPECIAL" ? "ENTERPRISE" : this.data.requestForm.buyerKind,
      }),
      sheetError: "",
      requestError: "",
    });
  },

  async onSubmitInvoiceRequest() {
    const orderId = this.data.orderId;
    if (!orderId || this.data.busy) return;
    const selected = this.data.requestProfileId || "__INLINE__";
    let payload;
    if (selected !== "__INLINE__") {
      const prof = (this.data.sheetProfiles || []).find((p) => p && p.id === selected);
      if (prof && prof.supported === false) {
        const msg = "卖家不支持该发票类型，请选择其他抬头";
        this.setData({ sheetError: msg, sheetErrorRef: "", requestError: msg });
        return;
      }
      payload = { orderId, profileId: selected };
    } else {
      const err = invoiceUtil.validateInvoiceHeader(this.data.requestForm);
      if (err) {
        this.setData({ sheetError: "", sheetErrorRef: "", requestError: err });
        return;
      }
      const f = this.data.requestForm;
      payload = {
        orderId,
        profileId: "",
        invoiceType: f.invoiceType,
        buyerKind: f.buyerKind,
        title: String(f.title || "").trim(),
        taxId: String(f.taxId || "").trim(),
        email: String(f.email || "").trim(),
        bankName: f.invoiceType === "SPECIAL" ? String(f.bankName || "").trim() : "",
        bankAccount: f.invoiceType === "SPECIAL" ? String(f.bankAccount || "").trim() : "",
        registerAddress: f.invoiceType === "SPECIAL" ? String(f.registerAddress || "").trim() : "",
        registerPhone: f.invoiceType === "SPECIAL" ? String(f.registerPhone || "").trim() : "",
      };
    }
    this.setData({
      busy: true,
      error: "",
      errorRef: "",
      authState: "",
      sheetError: "",
      sheetErrorRef: "",
      requestError: "",
    });
    try {
      await api.command("invoice.request", payload);
      this.setData({
        requestSheetOpen: false,
        activeTab: "invoices",
        eligibility: null,
        requestOrder: null,
      });
      if (typeof wx !== "undefined" && typeof wx.showToast === "function") {
        wx.showToast({ title: "开票申请已提交", icon: "success" });
      }
      await Promise.allSettled([
        this.loadInvoices(true),
        this.loadOrderContext(orderId),
      ]);
    } catch (e) {
      const msg = (e && (e.message || e.errMsg)) || "开票申请失败";
      this.setData({
        sheetError: msg,
        sheetErrorRef: (e && e.ref) || "",
        requestError: msg,
        authState:
          e && e.loginRequired
            ? "LOGIN_REQUIRED"
            : e && e.forbidden
              ? "FORBIDDEN"
              : "",
      });
    } finally {
      this.setData({ busy: false });
    }
  },

  onGoOrderDetail(e) {
    const orderId = e && e.currentTarget && e.currentTarget.dataset.orderId;
    if (!orderId) return;
    ui.go(ui.routes.ROUTES.ORDER + "?id=" + encodeURIComponent(orderId));
  },

  onStopProp() {},
});
