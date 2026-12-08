/** @module storage
 * Recent search history and clipboard actions backed by wx.
 */
const api = require("./api");

const SEARCH_HISTORY_PREFIX = "market.search.history.";
const MAX_SEARCH_HISTORY_ITEMS = 8;
const MAX_SEARCH_TERM_LENGTH = 80;

/**
 * Resolve the user-scoped storage key for search history.
 * Never reads the legacy unscoped key so accounts cannot leak queries.
 * @param {string} [userId] Optional explicit userId override.
 * @returns {string}
 */
function searchHistoryKey(userId) {
  let uid = "";
  if (typeof userId === "string" && userId.trim()) {
    uid = userId.trim();
  } else if (api && typeof api.session === "function") {
    try {
      const s = api.session();
      if (s && typeof s.userId === "string" && s.userId.trim()) {
        uid = s.userId.trim();
      }
    } catch (ignored) {}
  } else {
    try {
      const s = wx.getStorageSync("market.session.v2");
      if (s && typeof s.userId === "string" && s.userId.trim()) {
        uid = s.userId.trim();
      }
    } catch (ignored) {}
  }
  return SEARCH_HISTORY_PREFIX + (uid || "guest");
}

/* 最近搜索历史（最多 8 条，单条最长 80 字，按用户隔离） */
/**
 * @param {string} [userId]
 * @returns {string[]}
 */
function getSearchHistory(userId) {
  try {
    const list = wx.getStorageSync(searchHistoryKey(userId));
    if (!Array.isArray(list)) return [];
    return list
      .map((x) => (typeof x === "string" ? x.trim().slice(0, MAX_SEARCH_TERM_LENGTH) : ""))
      .filter(Boolean)
      .slice(0, MAX_SEARCH_HISTORY_ITEMS);
  } catch (ignored) {
    return [];
  }
}
/**
 * @param {string} raw Search text.
 * @param {string} [userId] Optional explicit userId override.
 * @returns {string[]} Most recent distinct keywords, newest first.
 */
function saveSearchHistory(raw, userId) {
  const kw = String(raw || "").trim().slice(0, MAX_SEARCH_TERM_LENGTH);
  if (!kw) return getSearchHistory(userId);
  const key = searchHistoryKey(userId);
  const prev = getSearchHistory(userId).filter((x) => x !== kw);
  const next = [kw].concat(prev).slice(0, MAX_SEARCH_HISTORY_ITEMS);
  try {
    wx.setStorageSync(key, next);
  } catch (ignored) {}
  return next;
}
/**
 * @param {string} [userId]
 * @returns {string[]}
 */
function clearSearchHistory(userId) {
  try {
    wx.removeStorageSync(searchHistoryKey(userId));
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
  searchHistoryKey,
  getSearchHistory,
  saveSearchHistory,
  clearSearchHistory,
  copyText,
};
