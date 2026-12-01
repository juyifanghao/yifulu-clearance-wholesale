const ui = require("../../utils/ui");
const { api, run, runQuery, money } = ui;

function emptyForm() {
  return {
    invoiceType: "NORMAL",
    buyerKind: "ENTERPRISE",
    title: "",
    taxId: "",
    email: "",
    bankName: "",
    bankAccount: "",
    registerAddress: "",
    registerPhone: "",
  };
}

function invoiceStateClass(st) {
  if (st === "ISSUED") return "tag-green";
  if (st === "REJECTED" || st === "RED_FLUSH_REQUIRED") return "tag-red";
  if (st === "RED_FLUSHED") return "tag-gray";
  return "tag-orange";
}

function decorateInvoice(x) {
  return Object.assign({}, x, {
    orderShortNo: "#" + ui.shortId(x.orderId),
    amountText: money(x.amountCents),
    stateText: x.redAmountVerificationRequired ? "红冲金额待核" : ui.label("invoiceState", x.state),
    stateClass: invoiceStateClass(x.state),
    invoiceTypeText: ui.label("invoiceType", x.invoiceType),
    buyerKindText: ui.label("buyerKind", x.buyerKind),
    issuedText: ui.timeText(x.issuedAt),
    redFlushedText: ui.timeText(x.redFlushedAt),
    updatedText: ui.timeText(x.updatedAt),
    canResubmit: x.state === "REJECTED",
  });
}

function decorateProfile(x) {
  return Object.assign({}, x, {
    invoiceTypeText: ui.label("invoiceType", x.invoiceType),
    buyerKindText: ui.label("buyerKind", x.buyerKind),
    updatedText: ui.timeText(x.updatedAt),
  });
}

function validateInvoiceHeader(form) {
  const title = String(form.title || "").trim();
  const taxId = String(form.taxId || "").trim();
  const email = String(form.email || "").trim();
  const bankName = String(form.bankName || "").trim();
  const bankAccount = String(form.bankAccount || "").trim();
  const registerAddress = String(form.registerAddress || "").trim();
  const registerPhone = String(form.registerPhone || "").trim();
  if (!title) return "请填写发票抬头名称";
  if (form.invoiceType === "SPECIAL" && form.buyerKind !== "ENTERPRISE") {
    return "增值税专用发票仅支持企业抬头申请";
  }
  if (form.buyerKind === "ENTERPRISE" || form.invoiceType === "SPECIAL") {
    if (!/^[0-9A-Za-z]{15,20}$/.test(taxId)) {
      return "纳税人识别号须为 15-20 位数字或字母";
    }
  } else if (taxId && !/^[0-9A-Za-z]{15,20}$/.test(taxId)) {
    return "纳税人识别号须为 15-20 位数字或字母";
  }
  if (email && (!email.includes("@") || !email.includes(".") || email.includes(" "))) {
    return "请填写有效的收票电子邮箱";
  }
  if (form.invoiceType === "SPECIAL") {
    if (!bankName || !bankAccount || !registerAddress || !registerPhone) {
      return "增值税专用发票须完整填写开户行、银行账号、注册地址和注册电话";
    }
  }
  return "";
}

Page({
  data: {
    tab: "records",
    records: [],
    recordsCursor: "",
    profiles: [],
    formOpen: false,
    canChooseInvoiceTitle: typeof wx.chooseInvoiceTitle === "function",
    editingId: "",
    form: emptyForm(),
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
  onReachBottom() {
    if (this.data.tab === "records" && this.data.recordsCursor && api.session()) {
      this.moreRecords();
    }
  },
  load() {
    return runQuery(
      this,
      async ({ isCurrent }) => {
        const fetchOne = (view) =>
          typeof api.page === "function"
            ? api.page(view)
            : Promise.resolve(api.all(view)).then((items) => ({
                items: items || [],
                nextCursor: "",
              }));
        const [invPage, profPage] = await Promise.all([
          fetchOne("invoices"),
          fetchOne("invoiceProfiles"),
        ]);
        if (!isCurrent()) return;
        this.setData({
          records: (invPage.items || []).map(decorateInvoice),
          recordsCursor: invPage.nextCursor || "",
          profiles: (profPage.items || [])
            .filter((x) => x.state === "ACTIVE")
            .map(decorateProfile),
          loaded: true,
        });
      },
      { mode: "replace", channel: "invoices" },
    );
  },
  moreRecords() {
    const cursor = this.data.recordsCursor;
    if (!cursor || typeof api.page !== "function") return Promise.resolve();
    return runQuery(
      this,
      async ({ isCurrent }) => {
        const res = await api.page("invoices", { cursor });
        if (!isCurrent()) return;
        const seen = new Set((this.data.records || []).map((x) => x.id));
        const appended = (res.items || [])
          .filter((x) => !seen.has(x.id))
          .map(decorateInvoice);
        this.setData({
          records: (this.data.records || []).concat(appended),
          recordsCursor: res.nextCursor || "",
        });
      },
      { mode: "append", channel: "invoices" },
    );
  },
  openCreate() {
    this.setData({
      tab: "profiles",
      formOpen: true,
      canChooseInvoiceTitle: typeof wx.chooseInvoiceTitle === "function",
      editingId: "",
      form: emptyForm(),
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
        const curForm = this.data.formOpen ? this.data.form : emptyForm();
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
            bankName: res.bankName || "",
            bankAccount: res.bankAccount || "",
            registerAddress: res.companyAddress || "",
            registerPhone: res.telephone || "",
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
      form: emptyForm(),
      error: "",
      errorRef: "",
    });
  },
  pickInvoiceType(e) {
    const invoiceType = e.currentTarget.dataset.value || "NORMAL";
    const form = Object.assign({}, this.data.form, {
      invoiceType,
      buyerKind:
        invoiceType === "SPECIAL" ? "ENTERPRISE" : this.data.form.buyerKind,
    });
    this.setData({ form });
  },
  pickBuyerKind(e) {
    const buyerKind = e.currentTarget.dataset.value || "ENTERPRISE";
    if (this.data.form.invoiceType === "SPECIAL" && buyerKind !== "ENTERPRISE") {
      return;
    }
    const form = Object.assign({}, this.data.form, { buyerKind });
    this.setData({ form });
  },
  onField(e) {
    const field = e.currentTarget.dataset.field;
    const form = Object.assign({}, this.data.form, {
      [field]: e.detail.value,
    });
    this.setData({ form });
  },
  saveProfile() {
    const f = this.data.form;
    const hint = validateInvoiceHeader(f);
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
          invoiceType: f.invoiceType,
          buyerKind: f.buyerKind,
          title: String(f.title || "").trim(),
          taxId: String(f.taxId || "").trim(),
          email: String(f.email || "").trim(),
          bankName: String(f.bankName || "").trim(),
          bankAccount: String(f.bankAccount || "").trim(),
          registerAddress: String(f.registerAddress || "").trim(),
          registerPhone: String(f.registerPhone || "").trim(),
        },
        "invp.save." + (editingId || "new"),
      );
      this.setData({ formOpen: false, editingId: "", form: emptyForm() });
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
        ? Object.assign({}, decorateInvoice(invoice), { historyOpen: true,
            history: (invoice.history || []).map((doc, archivePosition) => Object.assign({}, doc, { archivePosition })) }) : record) });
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
