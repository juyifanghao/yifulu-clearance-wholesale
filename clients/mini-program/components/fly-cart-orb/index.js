/**
 * GPU 合成层双轴贝塞尔抛物线飞入购物车组件。
 * 外层负责水平线性位移（translateX），内层负责垂直抛物曲线（cubic-bezier），
 * 使用双轴 CSS transform 过渡，共触发 3 次 setData（定位起点 + 起飞 + 落地隐藏），无 JS 帧轮询桥接。
 */
/** @type {WeakMap<object, number[]>} */
const timerMap = new WeakMap();
/** @type {WeakMap<object, number>} */
const seqMap = new WeakMap();

function clearAllTimers(instance) {
  seqMap.set(instance, (seqMap.get(instance) || 0) + 1);
  const list = timerMap.get(instance);
  if (Array.isArray(list)) {
    for (const id of list) {
      clearTimeout(id);
    }
    timerMap.delete(instance);
  }
}

function addTimer(instance, id) {
  const list = timerMap.get(instance) || [];
  list.push(id);
  timerMap.set(instance, list);
}

const TAB_BAR_PAGES = new Set([
  "pages/home/index",
  "pages/category/index",
  "pages/cart/index",
  "pages/orders/index",
  "pages/mine/index",
]);

function isOnTabBarPage(instance) {
  if (instance && instance.properties && instance.properties.hasTabBar) {
    return true;
  }
  try {
    const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
    const cur = pages && pages.length ? pages[pages.length - 1] : null;
    const route = String((cur && cur.route) || "").replace(/^\/+/, "");
    return TAB_BAR_PAGES.has(route);
  } catch (ignored) {
    return false;
  }
}

Component({
  properties: {
    hasTabBar: {
      type: Boolean,
      value: false,
    },
  },
  data: {
    visible: false,
    flying: false,
    startX: 0,
    startY: 0,
    dx: 0,
    dy: 0,
  },
  lifetimes: {
    detached() {
      clearAllTimers(this);
    },
  },
  methods: {
    /**
     * @param {number} startX
     * @param {number} startY
     * @param {number} [targetX]
     * @param {number} [targetY]
     */
    fly(startX, startY, targetX, targetY) {
      clearAllTimers(this);
      const seq = seqMap.get(this) || 0;
      const winInfo =
        typeof wx !== "undefined" && typeof wx.getWindowInfo === "function"
          ? wx.getWindowInfo()
          : typeof wx !== "undefined" && typeof wx.getSystemInfoSync === "function"
            ? wx.getSystemInfoSync()
            : { windowWidth: 375, windowHeight: 667 };
      const winW = Number((winInfo && winInfo.windowWidth) || 375);
      const rawWinH = Number((winInfo && winInfo.windowHeight) || 667);
      const winH = Number.isFinite(rawWinH) && rawWinH > 0 ? rawWinH : 667;
      const safeArea = winInfo && "safeArea" in winInfo ? winInfo.safeArea : null;
      const screenH = Number(winInfo && "screenHeight" in winInfo ? winInfo.screenHeight : 0);
      const safeBottom = Number(safeArea && safeArea.bottom);
      const rawInset =
        Number.isFinite(screenH) && screenH > 0 && Number.isFinite(safeBottom) && safeBottom > 0
          ? screenH - safeBottom
          : 0;
      const maxBottomOffset = Math.max(0, winH - 24);
      // 原生 tabBar 页的 windowHeight 已扣除底栏与底部安全区，避免重复扣减 rawInset 导致悬空遮挡内容。
      const bottomInset = isOnTabBarPage(this)
        ? 0
        : Math.max(0, Math.min(rawInset, maxBottomOffset));
      const defaultTargetY = Math.max(
        0,
        Math.min(maxBottomOffset, Math.round(winH - 24 - bottomInset)),
      );

      const x0 = Math.round(Number(startX) || winW * 0.72);
      const y0 = Math.round(Number(startY) || winH * 0.5);
      const tx = Number(targetX);
      const ty = Number(targetY);
      const x2 = Number.isFinite(tx) && tx >= 0 ? Math.round(tx) : Math.round(winW * 0.5);
      const y2 = Number.isFinite(ty) && ty >= 0 ? Math.round(ty) : defaultTargetY;

      if (typeof wx !== "undefined" && typeof wx.vibrateShort === "function") {
        try {
          wx.vibrateShort({ type: "light" });
        } catch (ignored) {}
      }

      // 1) 定位起点（不启用 transition）
      this.setData({
        visible: true,
        flying: false,
        startX: x0,
        startY: y0,
        dx: 0,
        dy: 0,
      });

      // 2) 下一帧切入 GPU 合成层双轴贝塞尔过渡，避免低端安卓合并两次 setData
      const launch = () => {
        if (seqMap.get(this) !== seq) return;
        this.setData({
          flying: true,
          dx: x2 - x0,
          dy: y2 - y0,
        });
      };
      if (typeof wx !== "undefined" && typeof wx.nextTick === "function") {
        wx.nextTick(launch);
      } else {
        const tStart = setTimeout(launch, 32);
        addTimer(this, tStart);
      }

      // 3) 动画结束自动复位隐藏
      const tEnd = setTimeout(() => {
        if (seqMap.get(this) !== seq) return;
        clearAllTimers(this);
        this.setData({
          visible: false,
          flying: false,
          dx: 0,
          dy: 0,
        });
      }, 430);
      addTimer(this, tEnd);
    },
  },
});
