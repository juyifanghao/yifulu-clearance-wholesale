/**
 * 微信小程序 wx.getPhoneNumber 可选一键授权辅助工具。
 * 严格遵循微信审核红线：仅在用户主动点击 `<button open-type="getPhoneNumber">` 后触发，
 * 拒绝或取消时不阻塞浏览、登录或下单。
 */

/**
 * 将手机号脱敏为 `138****8000` 展示形态。
 * @param {unknown} rawPhone
 * @returns {string}
 */
function maskPhone(rawPhone) {
  const clean = typeof rawPhone === "string" ? rawPhone.trim() : "";
  if (!clean) return "";
  if (clean.length < 7) return clean;
  return clean.slice(0, 3) + "****" + clean.slice(-4);
}

/**
 * 从 bindgetphonenumber 回调事件安全解析动态 code。
 * @param {any} event
 * @returns {{ status: "OK" | "DENIED" | "UNSUPPORTED"; code: string; message: string }}
 */
function extractPhoneCode(event) {
  const detail = (event && event.detail) || {};
  const code = typeof detail.code === "string" ? detail.code.trim() : "";
  if (code) {
    return { status: "OK", code, message: "" };
  }
  const errMsg = typeof detail.errMsg === "string" ? detail.errMsg : "";
  if (/deny|cancel|fail user/i.test(errMsg)) {
    return { status: "DENIED", code: "", message: "" };
  }
  return {
    status: "UNSUPPORTED",
    code: "",
    message: "当前微信版本暂不支持快捷获取手机号，请升级微信或手动填写",
  };
}

/**
 * 将微信动态 code 提交至后端换取并加密绑定到当前账号。
 * @param {any} api
 * @param {string} code
 * @returns {Promise<{ phone: string; maskedPhone: string; account: any }>}
 */
function bindWechatPhoneCode(api, code) {
  return Promise.resolve()
    .then(() => api.request("/api/auth/wechat-phone", "POST", { code }))
    .then((account) => {
      const phone =
        account && typeof account.phone === "string"
          ? account.phone.trim()
          : "";
      return {
        phone,
        maskedPhone: maskPhone(phone),
        account,
      };
    });
}

/**
 * 从 `/api/me` 静默读取当前账号已绑定的手机号（仅已登录本人可读）。
 * @param {any} api
 * @returns {Promise<{ phone: string; maskedPhone: string }>}
 */
function fetchBoundPhone(api) {
  const s = api && typeof api.session === "function" ? api.session() : null;
  if (!s || !s.token || !api || typeof api.request !== "function") {
    return Promise.resolve({ phone: "", maskedPhone: "" });
  }
  return Promise.resolve()
    .then(() => api.request("/api/me"))
    .then((me) => {
      const phone =
        me && typeof me.phone === "string" ? me.phone.trim() : "";
      return { phone, maskedPhone: maskPhone(phone) };
    })
    .catch(() => ({ phone: "", maskedPhone: "" }));
}

module.exports = {
  maskPhone,
  extractPhoneCode,
  bindWechatPhoneCode,
  fetchBoundPhone,
};
