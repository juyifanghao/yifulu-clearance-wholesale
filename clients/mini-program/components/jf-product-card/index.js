const routes = require("../../utils/routes");

Component({
  options: {
    addGlobalClass: true,
  },
  properties: {
    item: {
      type: Object,
      value: null,
    },
    mode: {
      type: String,
      value: "grid",
    },
  },
  data: {
    imgSrc: "",
    fallbackUsed: false,
  },
  observers: {
    item(val) {
      if (!val || typeof val !== "object") {
        if (this.data.imgSrc === "" && this.data.fallbackUsed === false) return;
        this.setData({ imgSrc: "", fallbackUsed: false });
        return;
      }
      const raw = val.image || val.thumb || "";
      const resolved =
        raw || routes.resolveFallbackProductImage(val, val.scene || (val.isClearance ? "CLEARANCE" : "WHOLESALE"));
      if (resolved === this.data.imgSrc && this.data.fallbackUsed === false) return;
      this.setData({
        imgSrc: resolved,
        fallbackUsed: false,
      });
    },
  },
  methods: {
    onImgError() {
      if (this.data.fallbackUsed) return;
      const val = /** @type {any} */ (this.properties.item || {});
      const fb = routes.resolveFallbackProductImage(
        val,
        val.scene || (val.isClearance ? "CLEARANCE" : "WHOLESALE"),
      );
      this.setData({ imgSrc: fb, fallbackUsed: true });
    },
    onTapCard() {
      const val = /** @type {any} */ (this.properties.item || {});
      const id = val.id || val.listingId || "";
      if (!id) return;
      this.triggerEvent("open", { id, item: val });
    },
    onTapOpen() {
      const val = /** @type {any} */ (this.properties.item || {});
      const id = val.id || val.listingId || "";
      if (!id) return;
      this.triggerEvent("open", { id, item: val });
    },
    onTapNoop() {},
    onTapAdd(e) {
      const val = /** @type {any} */ (this.properties.item || {});
      const id = val.id || val.listingId || "";
      if (!id) return;
      const touch =
        (e && e.touches && e.touches[0]) ||
        (e && e.changedTouches && e.changedTouches[0]) ||
        (e && e.detail) ||
        {};
      this.triggerEvent("add", {
        id,
        scene: val.scene || (val.isClearance ? "CLEARANCE" : "WHOLESALE"),
        moq: Number(val.minOrderQty) || 1,
        unit: val.unitText || val.unit || "件",
        x: Number(touch.clientX || touch.x || 0),
        y: Number(touch.clientY || touch.y || 0),
        item: val,
      });
    },
  },
});
