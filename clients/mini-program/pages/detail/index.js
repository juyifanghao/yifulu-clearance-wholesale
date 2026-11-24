const ui = require("../../utils/ui");
const { api, run, money, form } = ui;

function tomorrowDate() {
  const d = new Date(Date.now() + 24 * 3600 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + day;
}

function formatMixedPolicy(policy, unitText) {
  if (!policy || !policy.enabled) return "";
  if (policy.thresholdType === "QUANTITY") {
    const unit = policy.quantityUnit || unitText || "件";
    return (
      "同店混批：满 " +
      policy.minimum +
      unit +
      (policy.waiveSkuMinimum ? " 不限单款起批" : " 起订")
    );
  }
  return (
    "同店混批：满 ¥" +
    money(policy.minimum) +
    (policy.waiveSkuMinimum ? " 不限单款起批" : " 起订")
  );
}

const CLEARANCE_NOTE_PILLS = [
  "意向整批全收，请报底价",
  "预约到仓当面验货",
  "想确认成色与发货方式",
];

Page({
  data: {
    id: "",
    item: null,
    pickupPoints: [],
    images: [],
    swiperIndex: 0,
    categoryNames: null,
    qty: "1",
    qtyHint: "",
    canMinus: false,
    canPlus: false,
    canSubmit: false,
    activeUnitPriceText: "",
    estSubtotalText: "",
    unitText: "件",
    nextTier: null,
    tierDiff: 0,
    nextTierPrice: "",
    nextTierThreshold: 0,
    atBestTier: false,
    specSummary: "",
    specGroups: [],
    siblingList: [],
    hasMultiSku: false,
    sheetOpen: false,
    clearanceSheetOpen: false,
    clearanceMode: "APPOINT",
    notePills: CLEARANCE_NOTE_PILLS,
    cartCount: 0,
    mixedText: "",
    expiresText: "",
    message: "",
    visitDate: tomorrowDate(),
    visitTime: "10:00",
    visitAt: "",
    busy: false,
    error: "",
    errorRef: "",
    authState: "",
  },
  onLoad(o) {
    this.setData({
      id: (o && o.id) || "",
      cartCount: ui.getCartBadgeCount(),
    });
  },
  onShow() {
    this.setData({ cartCount: ui.getCartBadgeCount() });
    if (this.data.id) this.load(this.data.id);
  },
  onPullDownRefresh() {
    this.load(this.data.id).then(() => {
      if (typeof wx.stopPullDownRefresh === "function") wx.stopPullDownRefresh();
    });
  },
  onSwiperChange(e) {
    this.setData({ swiperIndex: Number(e.detail && e.detail.current) || 0 });
  },
  input(e) {
    this.setData(form(e));
  },
  pickQuickNote(e) {
    const note = e.currentTarget.dataset.note || "";
    if (note) this.setData({ message: note });
  },
  pickDate(e) {
    this.setData({ visitDate: e.detail.value, visitAt: "" });
  },
  pickTime(e) {
    this.setData({ visitTime: e.detail.value, visitAt: "" });
  },
  syncQuantity(rawQty, baseItem) {
    const x = baseItem || this.data.item;
    if (!x) return;
    const isTakeAll = x.scene === "CLEARANCE" && x.saleMode === "TAKE_ALL";
    const minQty = isTakeAll ? 1 : x.minOrderQty || 1;
    const stepQty = isTakeAll ? 1 : x.purchaseStep || 1;
    const unitText = x.unitText || x.unit || "件";
    const qtyText = isTakeAll ? "1" : String(rawQty);
    const qtyNum = Number(qtyText);
    const hint = isTakeAll
      ? x.available > 0
        ? ""
        : "该整批资产已售罄或抢购中"
      : ui.quantityHint(qtyText, minQty, stepQty, x.available, unitText);
    const hitTier =
      x.scene === "WHOLESALE" ? ui.matchedTier(x.rawTiers, qtyNum) : null;
    const unitCents = hitTier ? hitTier.unitPriceCents : x.priceCents;
    const rawTiers = x.rawTiers || [];
    const tiers = rawTiers.map((t) => ({
      threshold: t.threshold,
      unitPriceCents: t.unitPriceCents,
      priceText: money(t.unitPriceCents),
      active: !!hitTier && t.threshold === hitTier.threshold,
    }));
    const validQty = Number.isInteger(qtyNum) && qtyNum > 0 ? qtyNum : minQty;

    let nextTier = null;
    let tierDiff = 0;
    let nextTierPrice = "";
    let nextTierThreshold = 0;
    let atBestTier = false;
    if (x.scene === "WHOLESALE" && rawTiers.length > 1 && (x.available || 0) >= minQty) {
      for (const t of rawTiers) {
        if (t.threshold > validQty && t.unitPriceCents < unitCents) {
          const aligned =
            t.threshold <= minQty
              ? minQty
              : minQty + Math.ceil((t.threshold - minQty) / stepQty) * stepQty;
          if (aligned <= (x.available || 0) && aligned > validQty) {
            nextTier = t;
            nextTierThreshold = aligned;
            tierDiff = aligned - validQty;
            nextTierPrice = money(t.unitPriceCents);
          }
          break;
        }
      }
      const lowestTier = rawTiers[rawTiers.length - 1];
      if (!nextTier && lowestTier && unitCents <= lowestTier.unitPriceCents) {
        atBestTier = true;
      }
    }

    const nextItem = Object.assign({}, x, { tiers });
    this.setData({
      item: nextItem,
      qty: qtyText,
      qtyHint: hint,
      unitText,
      nextTier,
      tierDiff,
      nextTierPrice,
      nextTierThreshold,
      atBestTier,
      canMinus: !isTakeAll && qtyNum > minQty,
      canPlus:
        !isTakeAll &&
        Number.isInteger(qtyNum) &&
        qtyNum + stepQty <= (x.available || 0),
      canSubmit: !hint && (x.available || 0) > 0,
      activeUnitPriceText: money(unitCents),
      estSubtotalText: money(unitCents * (isTakeAll ? 1 : validQty)),
    });
  },
  applyNextTier() {
    const target = Number(this.data.nextTierThreshold || 0);
    if (target > 0) {
      this.syncQuantity(target);
    }
  },
  load(targetId) {
    const listingId = targetId || this.data.id;
    return run(this, async () => {
      let names = this.data.categoryNames;
      if (!names) {
        try {
          const cats = await api.request("/api/categories");
          names = ui.categoryNames(cats);
          this.setData({ categoryNames: names });
        } catch (ignored) {
          names = {};
        }
      }
      const raw = await api.request(
        "/api/catalog/" + encodeURIComponent(listingId),
      );
      const decorated = ui.decorateListing(raw, names);
      decorated.freightText =
        raw.deliveryFeeCents > 0
          ? "运费 ¥" + money(raw.deliveryFeeCents)
          : "包邮";
      decorated.rawTiers = raw.tiers || [];
      decorated.assetCount = (raw.assets || []).length;
      const siblings = raw.siblingSkus || [];
      const specGroups = ui.specModel(siblings, raw);
      const siblingList = siblings.map((s) => ({
        listingId: s.listingId,
        label: ui.specText(s.specs) || s.title || s.skuCode,
        priceText: money(s.priceCents),
        available: s.available,
        selected: s.listingId === raw.id,
        soldOut: !(s.available > 0),
      }));
      const isTakeAll =
        raw.scene === "CLEARANCE" && raw.saleMode === "TAKE_ALL";
      const defaultQty = isTakeAll ? 1 : raw.minOrderQty || 1;
      const supportsPickup =
        !Array.isArray(raw.deliveryMethods) ||
        !raw.deliveryMethods.length ||
        raw.deliveryMethods.includes("PICKUP");
      const pickupPoints =
        supportsPickup && Array.isArray(raw.pickupPoints)
          ? raw.pickupPoints.filter((p) => p && p.enabled !== false)
          : [];
      this.setData({
        id: raw.id,
        pickupPoints,
        images: ui.images(raw),
        swiperIndex: 0,
        specSummary: ui.specText(raw.specs) || raw.skuCode || "",
        specGroups,
        siblingList,
        hasMultiSku: siblings.length > 1,
        mixedText: formatMixedPolicy(raw.mixedPolicy, decorated.unitText),
        expiresText: ui.timeText(raw.expiresAt),
        cartCount: ui.getCartBadgeCount(),
      });
      this.syncQuantity(defaultQty, decorated);
    });
  },
  openSheet() {
    if (!this.data.item || this.data.item.scene !== "WHOLESALE") return;
    this.setData({ sheetOpen: true });
  },
  closeSheet() {
    this.setData({ sheetOpen: false });
  },
  openAppointSheet() {
    this.setData({
      clearanceSheetOpen: true,
      clearanceMode: "APPOINT",
      error: "",
      errorRef: "",
    });
  },
  openInquireSheet() {
    if (!this.data.item || !this.data.item.negotiable) {
      this.openAppointSheet();
      return;
    }
    this.setData({
      clearanceSheetOpen: true,
      clearanceMode: "INQUIRE",
      error: "",
      errorRef: "",
    });
  },
  switchClearanceMode(e) {
    const mode = e.currentTarget.dataset.mode || "APPOINT";
    this.setData({ clearanceMode: mode });
  },
  closeClearanceSheet() {
    this.setData({ clearanceSheetOpen: false });
  },
  noop() {},
  pickSpec(e) {
    const nextId = e.currentTarget.dataset.listingId;
    if (!nextId || nextId === this.data.id) return Promise.resolve();
    return this.load(nextId);
  },
  minus() {
    const x = this.data.item;
    if (!x || (x.scene === "CLEARANCE" && x.saleMode === "TAKE_ALL")) return;
    const next = ui.stepQuantity(
      this.data.qty,
      -1,
      x.minOrderQty || 1,
      x.purchaseStep || 1,
      x.available,
    );
    this.syncQuantity(next);
  },
  plus() {
    const x = this.data.item;
    if (!x || (x.scene === "CLEARANCE" && x.saleMode === "TAKE_ALL")) return;
    const next = ui.stepQuantity(
      this.data.qty,
      1,
      x.minOrderQty || 1,
      x.purchaseStep || 1,
      x.available,
    );
    this.syncQuantity(next);
  },
  qtyInput(e) {
    this.syncQuantity(e.detail.value);
  },
  previewImage(e) {
    const current = e.currentTarget.dataset.src;
    if (current && typeof wx.previewImage === "function") {
      wx.previewImage({ urls: this.data.images, current });
    }
  },
  callStore(e) {
    const phone = e.currentTarget.dataset.phone;
    if (phone && typeof wx.makePhoneCall === "function") {
      wx.makePhoneCall({ phoneNumber: phone });
    }
  },
  openShop() {
    if (!this.data.item) return;
    ui.go(
      "/pages/shop/index?merchantId=" +
        encodeURIComponent(this.data.item.merchantId),
    );
  },
  openCart() {
    ui.go("/pages/cart/index");
  },
  buy() {
    if (!api.requireLogin()) return;
    if (!this.data.canSubmit) {
      this.setData({
        error: this.data.qtyHint || "当前商品暂不可购买",
        errorRef: "",
      });
      return;
    }
    this.setData({ sheetOpen: false, clearanceSheetOpen: false });
    wx.setStorageSync("market.checkout.fromCart", false);
    wx.setStorageSync("market.checkout.selections", [
      {
        listingId: this.data.id,
        quantity: Number(this.data.qty),
        quotationId: "",
      },
    ]);
    ui.go("/pages/checkout/index");
  },
  add() {
    if (!api.requireLogin()) return Promise.resolve();
    if (!this.data.canSubmit) {
      this.setData({
        error: this.data.qtyHint || "请先调整为有效的起批数量",
        errorRef: "",
      });
      return Promise.resolve();
    }
    return run(this, async () => {
      const nextCart = await api.command("cart.batchChange", {
        items: [
          {
            listingId: this.data.id,
            delta: Number(this.data.qty),
            selected: true,
          },
        ],
      });
      const cartCount = ui.syncCartBadge(nextCart);
      this.setData({ sheetOpen: false, cartCount });
      if (typeof wx.showToast === "function") {
        wx.showToast({ title: "已加入进货车", icon: "success" });
      }
    });
  },
  inquire() {
    if (!api.requireLogin()) return Promise.resolve();
    if (!this.data.canSubmit) {
      this.setData({
        error: this.data.qtyHint || "请先确认有效的采购数量",
        errorRef: "",
      });
      return Promise.resolve();
    }
    return run(this, async () => {
      await api.command("quotation.request", {
        lotId: this.data.id,
        quantity: Number(this.data.qty),
        message: this.data.message || "申请大宗议价采购",
      });
      this.setData({ clearanceSheetOpen: false });
      ui.go("/pages/quotes/index");
    });
  },
  appointment() {
    if (!api.requireLogin()) return Promise.resolve();
    return run(this, async () => {
      const rawTime =
        this.data.visitAt ||
        (this.data.visitDate
          ? this.data.visitDate +
            "T" +
            (this.data.visitTime || "10:00") +
            ":00+08:00"
          : "");
      const dt = new Date(rawTime);
      if (!Number.isFinite(dt.getTime())) {
        throw new Error("请选择有效的预约看货日期与时间");
      }
      await api.command("appointment.request", {
        lotId: this.data.id,
        requestedAt: dt.toISOString(),
        message: this.data.message || "预约现场看货核验",
      });
      this.setData({ clearanceSheetOpen: false });
      if (typeof wx.showToast === "function") {
        wx.showToast({
          title: "预约已提交，可在「议价与看货」查看回复",
          icon: "none",
        });
      }
    });
  },
});
