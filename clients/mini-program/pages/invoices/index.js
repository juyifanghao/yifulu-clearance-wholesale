const ui = require("../../utils/ui");
const { api, run } = ui;
const {
  emptyInvoiceForm,
  decorateInvoiceRecord,
  decorateProfile,
  validateInvoiceHeader,
  supportsOnlineInvoicing,
  summarizeTaxPolicy,
} = require("../../utils/invoice");
const { calcOrderRefundedCents, calcOrderHeldRefundCents } = require("../../utils/orderView");

Page({
  data: {
    tab: "records",
    records: [],
    profiles: [],
    eligibleOrders: [],
    requestSheetOpen: false,
    requestOrder: null,
    selectedProfileId: "__INLINE__",
    requestForm: emptyInvoiceForm(),
    formOpen: false,
    canChooseInvoiceTitle: typeof wx.chooseInvoiceTitle === "function",
    editingId: "",
    form: emptyInvoiceForm(),
    loaded: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad(options) {
    const init = {
      canChooseInvoiceTitle: typeof wx.chooseInvoiceTitle === "function",
    };
    if (options && (options.tab === "profiles" || options.tab === "apply")) {
      init.tab = options.tab;
    }
    this.setData(init);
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
  noop() {},
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab || "records";
    this.setData({ tab, error: "", errorRef: "" });
  },
  load() {
    return run(this, async () => {
      const [invoices, profiles, orders] = await Promise.all([
        api.all("invoices"),
        api.all("invoiceProfiles"),
        api.all("orders").catch(() => []),
      ]);
      const invoiceList = invoices || [];
      const invoiceByOrder = new Map();
      for (const inv of invoiceList) {
        if (inv && inv.orderId) invoiceByOrder.set(inv.orderId, inv);
      }
      const paidCandidates = (orders || []).filter((o) => {
        if (!o || o.paymentState !== "PAID") return false;
        if (o.state === "CANCELLED" || o.state === "PAYMENT_EXCEPTION") return false;
        const refunded = calcOrderRefundedCents(o);
        const held = calcOrderHeldRefundCents(o);
        const netPaid = Math.max(0, Number(o.totalCents || 0) - refunded);
        if (netPaid <= 0 || held > 0) return false;
        const existing = invoiceByOrder.get(o.id);
        if (!existing) return true;
        if (existing.state === "REJECTED") return true;
        return existing.state === "RED_FLUSHED" && !existing.redAmountVerificationRequired;
      });
      const merchantIds = Array.from(
        new Set(paidCandidates.map((o) => o.merchantId).filter(Boolean)),
      );
      const shopMap = new Map();
      await Promise.all(
        merchantIds.map(async (mid) => {
          try {
            const shop = await api.request("/api/shops/" + encodeURIComponent(mid));
            if (shop) shopMap.set(mid, shop);
          } catch (ignored) {
            // fallback to order.sellerType when storefront lookup fails
          }
        }),
      );
      const eligibleOrders = [];
      for (const o of paidCandidates) {
        const shop = shopMap.get(o.merchantId) || null;
        const sellerType = o.sellerType || (shop && shop.sellerType) || "";
        const taxPolicy = (shop && shop.taxPolicy) || null;
        if (!supportsOnlineInvoicing(taxPolicy, sellerType)) continue;
        const refunded = calcOrderRefundedCents(o);
        const netPaid = Math.max(0, Number(o.totalCents || 0) - refunded);
        const supportedTypes =
          taxPolicy && Array.isArray(taxPolicy.supportedInvoiceTypes) && taxPolicy.supportedInvoiceTypes.length
            ? taxPolicy.supportedInvoiceTypes
            : ["NORMAL", "SPECIAL"];
        eligibleOrders.push({
          orderId: o.id,
          shortNo: "#" + ui.shortId(o.id),
          shopName: (shop && shop.shopName) || (sellerType === "SELF_OPERATED" ? "易富路自营" : "入驻商家"),
          sellerType,
          issuerModeText: sellerType === "SELF_OPERATED" ? "平台自营开票" : "商家直开",
          netPaidCents: netPaid,
          netPaidText: ui.money(netPaid),
          supportedInvoiceTypes: supportedTypes,
          supportsSpecial: supportedTypes.indexOf("SPECIAL") >= 0,
          taxPolicySummary: summarizeTaxPolicy(taxPolicy, sellerType),
        });
      }
      this.setData({
        records: invoiceList.map(decorateInvoiceRecord),
        profiles: (profiles || [])
          .filter((x) => x.state === "ACTIVE")
          .map(decorateProfile),
        eligibleOrders,
        loaded: true,
      });
    });
  },
  openOrderInvoiceSheet(e) {
    const orderId = e.currentTarget.dataset.orderId;
    const target = (this.data.eligibleOrders || []).find((x) => x.orderId === orderId);
    if (!target) return;
    const compatibleProfiles = (this.data.profiles || []).filter(
      (p) => target.supportedInvoiceTypes.indexOf(p.invoiceType) >= 0,
    );
    const defaultType = target.supportedInvoiceTypes[0] || "NORMAL";
    this.setData({
      requestSheetOpen: true,
      requestOrder: target,
      selectedProfileId: compatibleProfiles.length ? compatibleProfiles[0].id : "__INLINE__",
      requestForm: Object.assign(emptyInvoiceForm(), {
        invoiceType: defaultType,
        buyerKind: defaultType === "SPECIAL" ? "ENTERPRISE" : "ENTERPRISE",
      }),
      error: "",
      errorRef: "",
    });
  },
  closeOrderInvoiceSheet() {
    this.setData({
      requestSheetOpen: false,
      requestOrder: null,
      error: "",
      errorRef: "",
    });
  },
  pickRequestProfile(e) {
    this.setData({
      selectedProfileId: e.currentTarget.dataset.id || "__INLINE__",
      error: "",
      errorRef: "",
    });
  },
  pickRequestInvoiceType(e) {
    const invoiceType = e.currentTarget.dataset.value || "NORMAL";
    const order = this.data.requestOrder;
    if (order && order.supportedInvoiceTypes.indexOf(invoiceType) < 0) return;
    const isSpecial = invoiceType === "SPECIAL";
    this.setData({
      requestForm: Object.assign({}, this.data.requestForm, {
        invoiceType,
        buyerKind: isSpecial ? "ENTERPRISE" : this.data.requestForm.buyerKind,
      }),
      error: "",
      errorRef: "",
    });
  },
  pickRequestBuyerKind(e) {
    const buyerKind = e.currentTarget.dataset.value || "ENTERPRISE";
    if (this.data.requestForm.invoiceType === "SPECIAL" && buyerKind !== "ENTERPRISE") {
      return;
    }
    this.setData({
      requestForm: Object.assign({}, this.data.requestForm, { buyerKind }),
      error: "",
      errorRef: "",
    });
  },
  onRequestField(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({
      requestForm: Object.assign({}, this.data.requestForm, {
        [field]: e.detail.value,
      }),
      error: "",
      errorRef: "",
    });
  },
  submitOrderInvoiceRequest() {
    const order = this.data.requestOrder;
    if (!order) return Promise.resolve();
    const selected = this.data.selectedProfileId || "__INLINE__";
    let payload;
    if (selected !== "__INLINE__") {
      payload = { orderId: order.orderId, profileId: selected };
    } else {
      const f = this.data.requestForm;
      const hint = validateInvoiceHeader(f);
      if (hint) {
        this.setData({ error: hint, errorRef: "" });
        return Promise.resolve();
      }
      payload = {
        orderId: order.orderId,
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
    return run(this, async () => {
      await api.command("invoice.request", payload, "inv.req." + order.orderId);
      this.setData({ requestSheetOpen: false, requestOrder: null, tab: "records" });
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "开票申请已提交", icon: "none" });
      }
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  openCreate() {
    this.setData({
      tab: "profiles",
      formOpen: true,
      canChooseInvoiceTitle: typeof wx.chooseInvoiceTitle === "function",
      editingId: "",
      form: emptyInvoiceForm(),
      error: "",
      errorRef: "",
    });
  },
  importWechatInvoice() {
    if (typeof wx.chooseInvoiceTitle !== "function") return;
    wx.chooseInvoiceTitle({
      success: (res) => {
        const isEnterprise =
          String(res.type) === "0" || Boolean(res.taxNumber);
        const curForm = this.data.formOpen ? this.data.form : emptyInvoiceForm();
        const hasSpecial = Boolean(
          res.bankName &&
            res.bankAccount &&
            res.companyAddress &&
            res.telephone,
        );
        const invoiceType =
          curForm.invoiceType === "SPECIAL" && isEnterprise
            ? "SPECIAL"
            : hasSpecial && isEnterprise && !this.data.formOpen
              ? "SPECIAL"
              : "NORMAL";
        this.setData({
          tab: "profiles",
          formOpen: true,
          form: Object.assign({}, curForm, {
            invoiceType,
            buyerKind: isEnterprise ? "ENTERPRISE" : "PERSONAL",
            title: res.title || "",
            taxId: res.taxNumber || "",
            bankName: invoiceType === "SPECIAL" ? res.bankName || "" : "",
            bankAccount: invoiceType === "SPECIAL" ? res.bankAccount || "" : "",
            registerAddress:
              invoiceType === "SPECIAL" ? res.companyAddress || "" : "",
            registerPhone:
              invoiceType === "SPECIAL" ? res.telephone || "" : "",
          }),
          error: "",
          errorRef: "",
        });
      },
    });
  },
  openEdit(e) {
    const id = e.currentTarget.dataset.id;
    const target = this.data.profiles.find((x) => x.id === id);
    if (!target) return;
    this.setData({
      tab: "profiles",
      formOpen: true,
      editingId: target.id,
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
      error: "",
      errorRef: "",
    });
  },
  cancelForm() {
    this.setData({
      formOpen: false,
      editingId: "",
      form: emptyInvoiceForm(),
      error: "",
      errorRef: "",
    });
  },
  pickInvoiceType(e) {
    const invoiceType = e.currentTarget.dataset.value || "NORMAL";
    const isSpecial = invoiceType === "SPECIAL";
    const form = Object.assign({}, this.data.form, {
      invoiceType,
      buyerKind: isSpecial ? "ENTERPRISE" : this.data.form.buyerKind,
      bankName: isSpecial ? this.data.form.bankName : "",
      bankAccount: isSpecial ? this.data.form.bankAccount : "",
      registerAddress: isSpecial ? this.data.form.registerAddress : "",
      registerPhone: isSpecial ? this.data.form.registerPhone : "",
    });
    this.setData({ form, error: "", errorRef: "" });
  },
  pickBuyerKind(e) {
    const buyerKind = e.currentTarget.dataset.value || "ENTERPRISE";
    if (this.data.form.invoiceType === "SPECIAL" && buyerKind !== "ENTERPRISE") {
      return;
    }
    const isSpecial = this.data.form.invoiceType === "SPECIAL";
    const form = Object.assign({}, this.data.form, {
      buyerKind,
      bankName: isSpecial ? this.data.form.bankName : "",
      bankAccount: isSpecial ? this.data.form.bankAccount : "",
      registerAddress: isSpecial ? this.data.form.registerAddress : "",
      registerPhone: isSpecial ? this.data.form.registerPhone : "",
    });
    this.setData({ form, error: "", errorRef: "" });
  },
  onField(e) {
    const field = e.currentTarget.dataset.field;
    const form = Object.assign({}, this.data.form, {
      [field]: e.detail.value,
    });
    this.setData({ form, error: "", errorRef: "" });
  },
  saveProfile() {
    const f = this.data.form;
    const isSpecial = f.invoiceType === "SPECIAL";
    const sanitizedForm = Object.assign({}, f, {
      buyerKind: isSpecial ? "ENTERPRISE" : f.buyerKind,
      bankName: isSpecial ? f.bankName : "",
      bankAccount: isSpecial ? f.bankAccount : "",
      registerAddress: isSpecial ? f.registerAddress : "",
      registerPhone: isSpecial ? f.registerPhone : "",
    });
    const hint = validateInvoiceHeader(sanitizedForm);
    if (hint) {
      this.setData({ error: hint, errorRef: "" });
      return Promise.resolve();
    }
    const editingId = this.data.editingId || "";
    return run(this, async () => {
      await api.command(
        "invoice.profileSave",
        {
          profileId: editingId,
          invoiceType: sanitizedForm.invoiceType,
          buyerKind: sanitizedForm.buyerKind,
          title: String(sanitizedForm.title || "").trim(),
          taxId: String(sanitizedForm.taxId || "").trim(),
          email: String(sanitizedForm.email || "").trim(),
          bankName: String(sanitizedForm.bankName || "").trim(),
          bankAccount: String(sanitizedForm.bankAccount || "").trim(),
          registerAddress: String(sanitizedForm.registerAddress || "").trim(),
          registerPhone: String(sanitizedForm.registerPhone || "").trim(),
        },
        "invp.save." + (editingId || "new"),
      );
      this.setData({ formOpen: false, editingId: "", form: emptyInvoiceForm() });
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title: editingId ? "抬头已更新" : "抬头已保存",
          icon: "none",
        });
      }
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  deleteProfile(e) {
    const profileId = e.currentTarget.dataset.id;
    if (!profileId) return Promise.resolve();
    return run(this, async () => {
      if (typeof wx.showModal === "function") {
        const confirm = await new Promise((resolve) =>
          wx.showModal({
            title: "删除发票抬头？",
            content: "删除后不影响已开具或已提交的订单发票记录。",
            success: resolve,
          }),
        );
        if (!confirm.confirm) return;
      }
      await api.command(
        "invoice.profileDelete",
        { profileId },
        "invp.del." + profileId,
      );
      /** @type {Record<string, unknown>} */
      const resetPatch = {};
      if (this.data.editingId === profileId) {
        resetPatch.formOpen = false;
        resetPatch.editingId = "";
        resetPatch.form = emptyInvoiceForm();
      }
      if (this.data.selectedProfileId === profileId) {
        resetPatch.selectedProfileId = "__INLINE__";
      }
      if (Object.keys(resetPatch).length > 0) {
        this.setData(resetPatch);
      }
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "抬头已删除", icon: "none" });
      }
    }).then(() => {
      if (!this.data.error) return this.load();
    });
  },
  copyText(e) {
    const text = e.currentTarget.dataset.text;
    const label = e.currentTarget.dataset.label || "已复制";
    if (text) ui.copyText(text, label);
  },
  openHistory(e) {
    const id = e.currentTarget.dataset.id;
    return run(this, async () => {
      const invoice = await api.request("/api/resources/invoices/" + encodeURIComponent(id));
      this.setData({ records: this.data.records.map(record => record.id === id
        ? Object.assign({}, decorateInvoiceRecord(invoice), { historyOpen: true,
            history: (invoice.history || []).map((doc, archivePosition) => Object.assign({}, doc, { archivePosition })) }) : record) });
    });
  },
  closeHistory(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({
      records: this.data.records.map((record) =>
        record.id === id ? Object.assign({}, record, { historyOpen: false }) : record,
      ),
    });
  },
  openPdf(e) {
    const evidenceId = e.currentTarget.dataset.evidenceId;
    if (!evidenceId) return Promise.resolve();
    return run(this, async () => {
      await api.openEvidencePdf(evidenceId);
    });
  },
  openOrder(e) {
    const orderId = e.currentTarget.dataset.orderId;
    if (!orderId) return;
    ui.go("/pages/order/index?id=" + encodeURIComponent(orderId));
  },
});
