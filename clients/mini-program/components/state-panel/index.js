const DEFAULT_ICON = "/assets/icons/empty-box.png";

Component({
  options: {
    addGlobalClass: true,
  },
  _fallbackTried: false,
  properties: {
    icon: {
      type: String,
      value: DEFAULT_ICON,
      observer(newVal) {
        this._fallbackTried = false;
        this.setData({ imgSrc: newVal || "" });
      },
    },
    title: {
      type: String,
      value: "暂无数据",
    },
    desc: {
      type: String,
      value: "",
    },
    actionText: {
      type: String,
      value: "",
    },
  },
  data: {
    imgSrc: DEFAULT_ICON,
  },
  lifetimes: {
    attached() {
      const initial = /** @type {any} */ (this.data).icon;
      if (initial !== this.data.imgSrc) {
        this._fallbackTried = false;
        this.setData({ imgSrc: initial || "" });
      }
    },
  },
  methods: {
    onImgError() {
      const current = this.data.imgSrc;
      if (!this._fallbackTried && current && current !== DEFAULT_ICON) {
        this._fallbackTried = true;
        this.setData({ imgSrc: DEFAULT_ICON });
        return;
      }
      this._fallbackTried = true;
      if (current) {
        this.setData({ imgSrc: "" });
      }
    },
    onAction() {
      this.triggerEvent("action");
    },
  },
});
