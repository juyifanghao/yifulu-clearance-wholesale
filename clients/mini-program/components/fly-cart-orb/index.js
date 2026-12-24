/** @type {WeakMap<object, number>} */
const timers = new WeakMap();

function stopTimer(instance) {
  const prev = timers.get(instance);
  if (typeof prev === "number") {
    clearTimeout(prev);
    timers.delete(instance);
  }
}

Component({
  data: {
    visible: false,
    x: 0,
    y: 0,
    scale: 1,
    opacity: 0,
  },
  lifetimes: {
    detached() {
      stopTimer(this);
    },
  },
  methods: {
    /**
     * 触发二次贝塞尔抛物线飞入底部购物车 Tab（index=2，约 460ms）。
     * @param {number} startX
     * @param {number} startY
     */
    fly(startX, startY) {
      stopTimer(this);
      const winInfo =
        typeof wx !== "undefined" && typeof wx.getWindowInfo === "function"
          ? wx.getWindowInfo()
          : typeof wx !== "undefined" && typeof wx.getSystemInfoSync === "function"
            ? wx.getSystemInfoSync()
            : { windowWidth: 375, windowHeight: 667 };
      const winW = Number((winInfo && winInfo.windowWidth) || 375);
      const winH = Number((winInfo && winInfo.windowHeight) || 667);

      const p0x = Number(startX) || winW * 0.72;
      const p0y = Number(startY) || winH * 0.5;
      const p2x = winW * 0.5;
      const p2y = winH - 24;
      const p1x = (p0x + p2x) * 0.5;
      const p1y = Math.min(p0y, p2y) - 96;

      const duration = 460;
      const totalSteps = 20;
      const stepDelay = Math.round(duration / totalSteps);
      let step = 0;

      this.setData({
        visible: true,
        x: Math.round(p0x),
        y: Math.round(p0y),
        scale: 1,
        opacity: 1,
      });

      const tick = () => {
        step += 1;
        const t = Math.min(1, step / totalSteps);
        const inv = 1 - t;
        const x = inv * inv * p0x + 2 * inv * t * p1x + t * t * p2x;
        const y = inv * inv * p0y + 2 * inv * t * p1y + t * t * p2y;
        const scale = 1 - 0.58 * t;
        const opacity = t > 0.78 ? Math.max(0, 1 - (t - 0.78) / 0.22) : 1;

        if (t >= 1) {
          timers.delete(this);
          this.setData({
            visible: false,
            x: Math.round(p2x),
            y: Math.round(p2y),
            scale: 0.4,
            opacity: 0,
          });
          return;
        }
        this.setData({
          x: Math.round(x),
          y: Math.round(y),
          scale: Number(scale.toFixed(3)),
          opacity: Number(opacity.toFixed(3)),
        });
        timers.set(this, setTimeout(tick, stepDelay));
      };

      timers.set(this, setTimeout(tick, stepDelay));
    },
  },
});
