/** @module storage
 * Recent search history and clipboard actions backed by wx.
 */
const SEARCH_HISTORY_KEY = "market.search.history";

/* 最近搜索历史（最多 8 条） */
function getSearchHistory() {
  try {
    const list = wx.getStorageSync(SEARCH_HISTORY_KEY);
    return Array.isArray(list) ? list.filter(Boolean).slice(0, 8) : [];
  } catch (ignored) {
    return [];
  }
}
/**
 * @param {string} raw Search text.
 * @returns {string[]} Most recent distinct keywords, newest first.
 */
function saveSearchHistory(raw) {
  const kw = String(raw || "").trim();
  if (!kw) return getSearchHistory();
  const prev = getSearchHistory().filter((x) => x !== kw);
  const next = [kw].concat(prev).slice(0, 8);
  try {
    wx.setStorageSync(SEARCH_HISTORY_KEY, next);
  } catch (ignored) {}
  return next;
}
function clearSearchHistory() {
  try {
    wx.removeStorageSync(SEARCH_HISTORY_KEY);
  } catch (ignored) {}
  return [];
}

/* 剪贴板一键复制（沙箱安全守护） */
/**
 * @param {string} value Text to copy after trimming whitespace.
 * @param {string} [toastTitle] Message shown on successful copy.
 */
function copyText(value, toastTitle) {
  const str = String(value || "").trim();
  if (!str) return;
  if (typeof wx.setClipboardData === "function") {
    wx.setClipboardData({
      data: str,
      success() {
        if (toastTitle && typeof wx.showToast === "function") {
          wx.showToast({ title: toastTitle, icon: "none" });
        }
      },
    });
  }
}

module.exports = {
  getSearchHistory,
  saveSearchHistory,
  clearSearchHistory,
  copyText,
};
