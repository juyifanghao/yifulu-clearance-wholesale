const brand = require("../../../../generated/brand");
const ui = require("../../../../utils/ui");
const api = require("../../../../utils/api");
const invoiceUtil = require("../../../../utils/invoice");
const { calcOrderRefundedCents } = require("../../../../utils/orderView");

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
    busy: false,
    error: "",
    errorRef: "",
    authState: "",

    invoices: [],
    nextCursor: "",
    loadingMore: false,

    profiles: [],
    selectedProfileId: "__INLINE__",

    previewOpen: false,
    preview: null,

    profileSheetOpen: false,
    editingProfileId: "",
    form: invoiceUtil.emptyInvoiceForm(),
    formError: "",

    requestSheetOpen: false,
    requestProfileId: "",
    requestForm: invoiceUtil.emptyInvoiceForm(),
    requestError: "",
  },

  onLoad(options) {
    const orderId = options && options.orderId ? String(options.orderId).trim() : "";
    const tab = options && options.tab === "profiles" ? "profiles" : "invoices";
    this.setData({ orderId, activeTab: tab });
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
      this.setData({
        profiles: decorated,
        requestProfileId:
          this.data.requestProfileId || (decorated[0] ? decorated[0].id : "__INLINE__"),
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
      this.setData({
        order,
        eligibility,
        requestSheetOpen: Boolean(eligibility && eligibility.eligible),
      });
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
          form: Object.assign({}, this.data.form, {
            buyerKind: isPersonal ? "PERSONAL" : "ENTERPRISE",
            invoiceType: isPersonal ? "NORMAL" : this.data.form.invoiceType,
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

  onFormTypeTap(e) {
    const val = (e && e.currentTarget && e.currentTarget.dataset.val) || "NORMAL";
    const next = Object.assign({}, this.data.form, {
      invoiceType: val,
      buyerKind: val === "SPECIAL" ? "ENTERPRISE" : this.data.form.buyerKind,
    });
    this.setData({ form: next });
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

  onDeleteProfile(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    if (!id) return;
    wx.showModal({
      title: "删除开票抬头",
      content: "确定删除该常用开票抬头吗？",
      confirmText: "删除",
      confirmColor: "#DC2626",
      success: async (res) => {
        if (!res || !res.confirm) return;
        await ui.run(this, async () => {
          await api.command("invoice.profileDelete", { profileId: id });
          wx.showToast({ title: "已删除", icon: "none" });
          await this.loadProfiles();
        });
      },
    });
  },

  onOpenRequestSheet() {
    if (!this.data.orderId) return;
    this.setData({ requestSheetOpen: true, requestError: "" });
  },

  onCloseRequestSheet() {
    this.setData({ requestSheetOpen: false });
  },

  onSelectRequestProfile(e) {
    const id = (e && e.currentTarget && e.currentTarget.dataset.id) || "__INLINE__";
    this.setData({ requestProfileId: id, requestError: "" });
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
    });
  },

  async onSubmitInvoiceRequest() {
    const orderId = this.data.orderId;
    if (!orderId) return;
    const selected = this.data.requestProfileId || "__INLINE__";
    let payload;
    if (selected !== "__INLINE__") {
      payload = { orderId, profileId: selected };
    } else {
      const err = invoiceUtil.validateInvoiceHeader(this.data.requestForm);
      if (err) {
        this.setData({ requestError: err });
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
    this.setData({ requestError: "" });
    await ui.run(this, async () => {
      await api.command("invoice.request", payload);
      this.setData({ requestSheetOpen: false, activeTab: "invoices" });
      wx.showToast({ title: "开票申请已提交", icon: "success" });
      await this.loadInvoices(true);
    });
  },

  onGoOrderDetail(e) {
    const orderId = e && e.currentTarget && e.currentTarget.dataset.orderId;
    if (!orderId) return;
    ui.go(ui.routes.ROUTES.ORDER + "?id=" + encodeURIComponent(orderId));
  },

  onStopProp() {},
});
