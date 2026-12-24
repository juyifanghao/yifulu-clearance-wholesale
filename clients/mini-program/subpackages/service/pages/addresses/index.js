const ui = require("../../../../utils/ui");
const api = require("../../../../utils/api");
const wechatPhone = require("../../../../utils/wechatPhone");

function decorateAddress(item) {
  return Object.assign({}, item, {
    phoneMasked: wechatPhone.maskPhone(item.phone),
  });
}

Page({
  data: {
    selectMode: false,
    loading: false,
    busy: false,
    error: "",
    errorRef: "",
    authState: "",

    addresses: [],

    sheetOpen: false,
    editingId: "",
    receiver: "",
    phone: "",
    region: "",
    detailAddress: "",
    isDefault: false,
    formError: "",
  },

  onLoad(options) {
    this.setData({
      selectMode: Boolean(options && (options.select === "1" || options.select === "true")),
    });
  },

  onShow() {
    if (!api.session()) {
      api.requireLogin(
        ui.routes.ROUTES.ADDRESSES + (this.data.selectMode ? "?select=1" : ""),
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
    this.setData({ loading: true, error: "" });
    try {
      const list = await api.request("/api/buyer/addresses");
      const raw = Array.isArray(list) ? list : [];
      this.setData({ addresses: raw.map(decorateAddress) });
    } catch (e) {
      this.setData({ error: (e && e.message) || "收货地址加载失败" });
    } finally {
      this.setData({ loading: false });
    }
  },

  onSelectAddress(e) {
    if (!this.data.selectMode) return;
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    const addr = this.data.addresses.find((x) => x.id === id);
    if (!addr) return;
    try {
      const app = getApp();
      if (app && app.globalData) {
        app.globalData.selectedAddress = addr;
      }
    } catch (ignored) {}
    try {
      const pages = getCurrentPages();
      if (pages && pages.length >= 2) {
        const prev = /** @type {any} */ (pages[pages.length - 2]);
        if (prev && typeof prev.onAddressSelected === "function") {
          prev.onAddressSelected(addr);
        }
      }
    } catch (ignored) {}
    wx.navigateBack({ delta: 1 });
  },

  onOpenNew() {
    this.setData({
      sheetOpen: true,
      editingId: "",
      receiver: "",
      phone: "",
      region: "",
      detailAddress: "",
      isDefault: this.data.addresses.length === 0,
      formError: "",
    });
  },

  onEdit(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    const target = this.data.addresses.find((x) => x.id === id);
    if (!target) return;
    this.setData({
      sheetOpen: true,
      editingId: target.id,
      receiver: target.receiver || "",
      phone: target.phone || "",
      region: "",
      detailAddress: target.address || "",
      isDefault: Boolean(target.isDefault),
      formError: "",
    });
  },

  onCloseSheet() {
    this.setData({ sheetOpen: false });
  },

  onSheetVisibleChange(e) {
    if ((!e || !e.detail || !e.detail.visible) && this.data.sheetOpen) {
      this.onCloseSheet();
    }
  },

  onFormInput(e) {
    this.setData(ui.form(e));
  },

  onRegionChange(e) {
    const val = (e && e.detail && e.detail.value) || [];
    if (Array.isArray(val)) {
      this.setData({ region: val.filter(Boolean).join(" ") });
    }
  },

  onToggleDefault() {
    this.setData({ isDefault: !this.data.isDefault });
  },

  async onSave() {
    const receiver = String(this.data.receiver || "").trim();
    const phone = String(this.data.phone || "").replace(/\s+/g, "");
    const region = String(this.data.region || "").trim();
    const detail = String(this.data.detailAddress || "").trim();
    if (!receiver) {
      this.setData({ formError: "请填写收货人姓名" });
      return;
    }
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      this.setData({ formError: "请填写有效的 11 位手机号码" });
      return;
    }
    const fullAddress = region ? region + " " + detail : detail;
    if (!fullAddress || fullAddress.length < 4) {
      this.setData({ formError: "请填写完整省市区与详细收货地址" });
      return;
    }
    this.setData({ formError: "" });
    await ui.run(this, async () => {
      await api.saveAddress({
        id: this.data.editingId || "",
        receiver,
        phone,
        address: fullAddress,
        isDefault: Boolean(this.data.isDefault),
      });
      this.setData({ sheetOpen: false });
      wx.showToast({ title: "地址已保存至云端", icon: "success" });
      await this.load();
    });
  },

  onSetDefault(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    const target = this.data.addresses.find((x) => x.id === id);
    if (!target || target.isDefault) return;
    return ui.run(this, async () => {
      await api.saveAddress({
        id: target.id,
        receiver: target.receiver,
        phone: target.phone,
        address: target.address,
        isDefault: true,
      });
      wx.showToast({ title: "已设为默认地址", icon: "success" });
      await this.load();
    });
  },

  onDelete(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id;
    if (!id) return;
    wx.showModal({
      title: "删除收货地址",
      content: "确定从企业云端地址簿中删除该地址吗？",
      confirmText: "删除",
      confirmColor: "#DC2626",
      success: async (res) => {
        if (!res || !res.confirm) return;
        await ui.run(this, async () => {
          await api.deleteAddress(id);
          wx.showToast({ title: "已删除", icon: "none" });
          await this.load();
        });
      },
    });
  },

  onImportWechatAddress() {
    if (typeof wx.chooseAddress !== "function") {
      wx.showToast({ title: "当前微信版本暂不支持导入地址", icon: "none" });
      return;
    }
    wx.chooseAddress({
      success: async (res) => {
        if (!res) return;
        const receiver = String(res.userName || "").trim();
        const phone = String(res.telNumber || "").replace(/\s+/g, "");
        const address = [
          res.provinceName,
          res.cityName,
          res.countyName,
          res.detailInfo,
        ]
          .filter(Boolean)
          .join(" ")
          .trim();
        if (!receiver || !phone || !address) {
          wx.showToast({ title: "所选微信地址信息不完整", icon: "none" });
          return;
        }
        await ui.run(this, async () => {
          await api.saveAddress({
            id: "",
            receiver,
            phone,
            address,
            isDefault: this.data.addresses.length === 0,
          });
          wx.showToast({ title: "已导入并同步云端", icon: "success" });
          await this.load();
        });
      },
      fail: () => {},
    });
  },

  onStopProp() {},
});
