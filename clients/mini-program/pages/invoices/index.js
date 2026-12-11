const ui = require("../../utils/ui");
const { api, run } = ui;
const { emptyInvoiceForm, decorateInvoiceRecord, decorateProfile, validateInvoiceHeader } = require("../../utils/invoice");

Page({
  data: {
    tab: "records",
    records: [],
    profiles: [],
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
    if (options && options.tab === "profiles") {
      init.tab = "profiles";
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
      const [invoices, profiles] = await Promise.all([
        api.all("invoices"),
        api.all("invoiceProfiles"),
      ]);
      this.setData({
        records: (invoices || []).map(decorateInvoiceRecord),
        profiles: (profiles || [])
          .filter((x) => x.state === "ACTIVE")
          .map(decorateProfile),
        loaded: true,
      });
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
    return run(this, async () => {
      const confirm = await new Promise((resolve) =>
        wx.showModal({
          title: "删除发票抬头？",
          content: "删除后不影响已开具或已提交的订单发票记录。",
          success: resolve,
        }),
      );
      if (!confirm.confirm) return;
      await api.command(
        "invoice.profileDelete",
        { profileId },
        "invp.del." + profileId,
      );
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
