import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const wechatPhone = require("../../mini-program/utils/wechatPhone.js");

test("maskPhone masks standard mobile numbers safely", () => {
  assert.equal(wechatPhone.maskPhone("13800138000"), "138****8000");
  assert.equal(wechatPhone.maskPhone(" 13912345678 "), "139****5678");
  assert.equal(wechatPhone.maskPhone(""), "");
  assert.equal(wechatPhone.maskPhone(null), "");
});

test("extractPhoneCode distinguishes valid code, user denial, and unsupported runtime", () => {
  assert.deepEqual(
    wechatPhone.extractPhoneCode({ detail: { code: "  code_abc123  " } }),
    { status: "OK", code: "code_abc123", message: "" },
  );
  assert.equal(
    wechatPhone.extractPhoneCode({
      detail: { errMsg: "getPhoneNumber:fail user deny" },
    }).status,
    "DENIED",
  );
  const unsupported = wechatPhone.extractPhoneCode({
    detail: { errMsg: "getPhoneNumber:fail no permission" },
  });
  assert.equal(unsupported.status, "UNSUPPORTED");
  assert.ok(unsupported.message.length > 0);
});

test("bindWechatPhoneCode posts to /api/auth/wechat-phone and returns masked phone", async () => {
  const calls = [];
  const fakeApi = {
    request(path, method, body) {
      calls.push({ path, method, body });
      return Promise.resolve({ id: "usr_1", login: "wx_abc", phone: "13800138000" });
    },
  };
  const result = await wechatPhone.bindWechatPhoneCode(fakeApi, "phone_code_1");
  assert.deepEqual(calls, [
    { path: "/api/auth/wechat-phone", method: "POST", body: { code: "phone_code_1" } },
  ]);
  assert.equal(result.phone, "13800138000");
  assert.equal(result.maskedPhone, "138****8000");
});

test("fetchBoundPhone reads /api/me only when logged in and degrades cleanly", async () => {
  const guest = await wechatPhone.fetchBoundPhone({
    session: () => null,
    request: () => {
      throw new Error("should not call");
    },
  });
  assert.deepEqual(guest, { phone: "", maskedPhone: "" });

  const authed = await wechatPhone.fetchBoundPhone({
    session: () => ({ token: "tok_123" }),
    request: () => Promise.resolve({ login: "wx_1", phone: "13900139000" }),
  });
  assert.deepEqual(authed, { phone: "13900139000", maskedPhone: "139****9000" });
});
