import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(new URL("../package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const source = new URL("../src/domain/errorCatalog.ts", import.meta.url);
const { module: catalog } = await runnerImport(fileURLToPath(source), { configFile: false });

const { BASE_ERROR_MESSAGES: base, SURFACE_ERROR_OVERRIDES: overrides, SERVER_ERROR_FALLBACK_MESSAGE,
  resolveErrorMessage, buildSurfaceErrorDictionary, classifyErrorCode, resolveHttpErrorMessage, formatSurfaceError } = catalog;

test("original surface translations for divergent copy and critical business failures", () => {
  for (const [surface, code, expected] of [
    ["platform", "ACCOUNT_HAS_ACTIVE_OBLIGATIONS", "当前账号存在未完结的订单、售后退款或开票申请，完结后方可注销账号"],
    ["platform", "AFTERSALES_NOT_APPROVED", "售后单尚未审核通过，暂不可生成退款单"],
    ["platform", "BANK_CHANNEL_DISABLED", "当前环境未启用银行转账核验通道"],
    ["platform", "BUYER_ACCOUNT_DISABLED", "该采购商账号已停用，无法继续报价"],
    ["platform", "CATEGORY_NOT_ALLOWED", "所选经营类目未启用或不在允许范围内"],
    ["platform", "CONTENT_VERSION_CONFLICT", "商品信息刚刚已更新，请刷新列表重新核对后再审核"],
    ["platform", "DROPSHIP_PICKUP_NOT_SUPPORTED", "供应商代发商品不支持到店自提"],
    ["platform", "FILE_SIZE_LIMIT", "文件大小超过 2MB 限制，请压缩后重新上传"],
    ["platform", "FORBIDDEN", "当前账号没有执行该操作的权限"],
    ["platform", "INVALID_AFTERSALES_STATE", "当前售后单状态不支持此操作，仅买家申诉后可由平台裁决"],
    ["platform", "INVALID_CONFIRMATION", "请在确认框中输入大写 DELETE 后再执行账号注销"],
    ["platform", "INVALID_LISTING_STATE", "当前商品审核状态已变更，请刷新后重试"],
    ["platform", "INVALID_LOGIN", "登录名需为 3-80 位字母、数字、下划线、点号或中划线（须以字母或数字开头），且不能使用 wx_、deleted_ 等系统保留前缀"],
    ["platform", "INVALID_NAME", "名称不能为空且长度不能超过 120 个字符"],
    ["platform", "INVALID_PASSWORD", "密码不能为空且长度不能超过 200 位"],
    ["platform", "INVOICE_ALREADY_EXISTS", "该订单已存在有效开票记录，不可重复提交"],
    ["platform", "INVOICE_AMOUNT_INVALID", "订单当前可开票金额无效（可能已全额退款）"],
    ["platform", "INVOICE_AMOUNT_STALE", "订单可开票金额已因退款发生变化，请驳回后由买家重新发起申请"],
    ["platform", "INVOICE_SELF_OPERATED_ONLY", "仅平台自营订单支持在系统内申请开票"],
    ["platform", "LAST_ADMIN_CANNOT_BE_REMOVED", "平台必须至少保留一名有效系统管理员，不可解绑最后一名管理员"],
    ["platform", "LOGIN_ALREADY_EXISTS", "该登录名已被注册，请直接登录或更换登录名"],
    ["platform", "LOGISTICS_TRACKING_NOT_CONFIGURED", "当前环境尚未配置外部物流轨迹查询服务"],
    ["platform", "MAKER_CHECKER_REQUIRED", "不能核验本人、所属商家或本人发起的收付款与退款单据，须由另一位独立财务复核处理"],
    ["platform", "MERCHANT_NOT_ACTIVE", "所属商家当前未处于正常经营状态"],
    ["platform", "ORDER_NOT_PAYABLE", "当前订单状态不支持发起或登记该收款操作"],
    ["platform", "PASSWORD_TOO_SHORT", "密码长度至少需要 12 位字符"],
    ["platform", "PASSWORD_TOO_WEAK", "密码过于简单，不能使用全相同或连续递增/递减字符，请增强密码复杂度"],
    ["platform", "PAYMENT_ALREADY_CONFIRMED", "该收款单已确认到账，不可再驳回凭证或重复确认"],
    ["platform", "PAYMENT_NOT_CONFIRMED", "关联收款单尚未确认入账，无法登记异常退款"],
    ["platform", "PRESET_ROLE_IMMUTABLE", "系统预设角色受保护，不可修改权限或停用"],
    ["platform", "PRIVILEGE_ESCALATION_FORBIDDEN", "不可授予、修改或撤销超出本人权限范围的角色权限"],
    ["platform", "RATE_LIMITED", "请求过于频繁，请稍后再试"],
    ["platform", "RED_FLUSH_INVOICE_NO_DUPLICATE", "红字发票号码不能与原蓝字发票号码相同"],
    ["platform", "REFUND_CHANNEL_ADAPTER_REQUIRED", "微信支付退款请通过微信/模拟退款通道执行，不可手工确认"],
    ["platform", "REFUND_IN_PROGRESS_BLOCKS_INVOICE", "订单存在处理中的退款，完成后方可开具发票"],
    ["platform", "RESERVED_LOGIN", "该账号名或前缀（如 demo_、buyer_demo_、admin）为系统保留名称，请更换其他账号名注册"],
    ["platform", "SELF_APPROVAL_FORBIDDEN", "不能审核或操作本人及所属商家，请由其他审核员处理"],
    ["platform", "SELF_ARBITRATION_FORBIDDEN", "不能裁决本人或所属商家的售后纠纷，请由其他客服处理"],
    ["platform", "SELF_ROLE_BINDING_FORBIDDEN", "非店主不可变更自身角色绑定"],
    ["platform", "SELLER_TYPE_UNCHANGED", "所选卖家类型与当前类型一致，无需重复变更"],
    ["platform", "SUPPLIER_DISABLED", "该代发供应商已停用，无法执行当前操作"],
    ["platform", "TRACKING_CORRECTION_LIMIT_REACHED", "该包裹已更正过一次物流单号，不可再次修改"],
    ["platform", "UNIQUE_CLAIM_CONFLICT", "记录或凭证号已存在，请核对后勿重复提交"],
    ["platform", "UNSUPPORTED_FILE_TYPE", "不支持的文件格式，请上传符合要求的文件"],
    ["platform", "WAYBILL_OUTCOME_UNKNOWN", "本次面单可能已签发，请联系物流运营核对原申请。"],
    ["platform", "WECHAT_PAY_NOT_CONFIGURED", "当前环境或商家未配置微信支付/模拟退款通道"],
    ["platform", "WECHAT_SHIPPING_NOT_CONFIGURED", "当前环境尚未配置微信发货信息上传通道，暂无法执行同步重试"],
    ["platform", "WRONG_EVIDENCE_PURPOSE", "上传的凭证用途不匹配，请重新上传电子发票 PDF"],
    ["merchant", "AFTERSALES_BLOCKS_HANDOVER", "当前订单存在处理中的售后申请，暂不可核销提货"],
    ["merchant", "AFTERSALES_NOT_APPROVED", "售后单审核通过或验货完成后方可发起退款"],
    ["merchant", "APPOINTMENT_ALREADY_REPLIED", "该看货预约已回复处理，请刷新查看最新状态"],
    ["merchant", "BUYER_ACCOUNT_DISABLED", "该采购商账号已停用，无法继续报价"],
    ["merchant", "CATEGORY_NOT_ALLOWED", "所选分类不在当前店铺已核准的经营范围内"],
    ["merchant", "DROPSHIP_PICKUP_NOT_SUPPORTED", "厂家一件代发商品仅支持快递发货，不支持到店自提"],
    ["merchant", "EVIDENCE_REQUIRED", "请至少上传 1 张（最多 8 张）本人上传的商品实拍图"],
    ["merchant", "FILE_SIZE_LIMIT", "单张图片大小需在 2MB 以内且文件不能为空"],
    ["merchant", "FORBIDDEN", "当前岗位没有执行该操作的权限"],
    ["merchant", "IDEMPOTENCY_CONFLICT", "检测到重复请求且内容不一致，请核对后重新提交"],
    ["merchant", "INVALID_AFTERSALES_STATE", "售后单状态已更新，请刷新后查看最新进度"],
    ["merchant", "INVALID_APPOINTMENT_TIME", "预约看货时间无效或已过清仓截止期"],
    ["merchant", "INVALID_DELIVERY", "请至少选择一种交付方式（快递发货 / 到店自提）"],
    ["merchant", "INVALID_LISTING_STATE", "当前商品状态已变更，请刷新列表后重试"],
    ["merchant", "INVALID_PICKUP_CODE", "提货码核验未通过，请核对买家出示的 8 位提货码"],
    ["merchant", "LEGACY_FULFILLMENT_REVIEW_REQUIRED", "此清仓订单需人工核实库存，暂不能交付"],
    ["merchant", "LISTING_EXPIRED", "截止有效期必须晚于当前时间"],
    ["merchant", "MAKER_CHECKER_REQUIRED", "需由独立平台财务人员核验确认"],
    ["merchant", "MERCHANT_NOT_ACTIVE", "当前店铺未处于营业状态，暂不可执行该操作"],
    ["merchant", "PAYMENT_NOT_CONFIRMED", "关联订单尚未确认付款到账，无法发起退款"],
    ["merchant", "PRESET_ROLE_IMMUTABLE", "店铺预设角色受保护，不可修改权限或停用"],
    ["merchant", "PRIVILEGE_ESCALATION_FORBIDDEN", "不可授予、修改或撤销超出本人权限范围的店铺权限"],
    ["merchant", "RATE_LIMITED", "核销尝试过于频繁，请 5 分钟后再试"],
    ["merchant", "SELF_APPROVAL_FORBIDDEN", "不能为本人发起的询盘提交报价，请由其他店铺成员处理"],
    ["merchant", "SELF_ROLE_BINDING_FORBIDDEN", "非店主不可自行变更本人的角色绑定"],
    ["merchant", "SUPPLIER_DISABLED", "该代发供应商已停用，无法执行当前操作"],
    ["merchant", "TRACKING_CORRECTION_LIMIT_REACHED", "每个包裹最多仅可更正一次物流单号"],
    ["merchant", "UNAUTHORIZED", "登录会话已失效，请重新登录后继续操作"],
    ["merchant", "UNIQUE_CLAIM_CONFLICT", "店内规格货号已被占用，请更换货号后重试"],
    ["merchant", "UNSUPPORTED_FILE_TYPE", "仅支持 JPG、PNG 或 WebP 格式图片文件"],
    ["merchant", "VERSION_CONFLICT", "商品或单据刚刚已更新，请刷新列表后重新提交"],
    ["merchant", "WAYBILL_OUTCOME_UNKNOWN", "渠道取号结果待核实，请联系物流运营查询本次申请后再处理"],
    ["buyer", "ACCOUNT_HAS_ACTIVE_OBLIGATIONS", "当前账号存在未完结的订单、售后退款或开票申请，请全部完结后再申请注销"],
    ["buyer", "AFTERSALES_BLOCKS_HANDOVER", "订单售后处理中，暂不能提货"],
    ["buyer", "AFTERSALES_BLOCKS_NEW_SHIPMENT", "订单正在处理售后服务中"],
    ["buyer", "APPOINTMENT_ALREADY_REPLIED", "商家已回复该看货预约，可在预约记录查看"],
    ["buyer", "BANK_CHANNEL_DISABLED", "当前环境尚未开启对公转账通道"],
    ["buyer", "BELOW_MINIMUM", "采购数量未达到最低起批量，请增加数量后再试"],
    ["buyer", "CATEGORY_NOT_ALLOWED", "该商品类目当前暂未开放交易"],
    ["buyer", "CHECKOUT_QUOTE_EXPIRED", "结算锁价已超时，系统已自动刷新最新价格，请重新提交"],
    ["buyer", "CONTENT_VERSION_CONFLICT", "商品信息已更新，请刷新页面后重试"],
    ["buyer", "EVIDENCE_REQUIRED", "请上传清晰的现场问题实拍照片（最多 8 张）"],
    ["buyer", "FORBIDDEN", "当前账号暂无执行该操作的权限"],
    ["buyer", "IDEMPOTENCY_CONFLICT", "操作提交冲突，请刷新后重试"],
    ["buyer", "INVALID_AFTERSALES_STATE", "当前售后单状态不支持该操作"],
    ["buyer", "INVALID_APPOINTMENT_TIME", "预约看货时间需晚于当前时间且在清仓截止日期之前"],
    ["buyer", "INVALID_CONFIRMATION", "请在确认框中输入大写 DELETE 后再确认注销账号"],
    ["buyer", "INVALID_DELIVERY", "请完善收货或门店自提信息"],
    ["buyer", "INVALID_LOGIN", "账号名需为 3~80 位字母、数字、下划线、点号或中划线（须以字母或数字开头），且不能使用 wx_、deleted_ 等系统保留前缀"],
    ["buyer", "INVALID_PURCHASE_STEP", "采购数量需按加购倍数的整数倍增减"],
    ["buyer", "INVALID_TAX_ID", "请填写 15~20 位纳税人识别号（统一社会信用代码）"],
    ["buyer", "INVOICE_ALREADY_EXISTS", "该订单已存在有效开票记录，请刷新查看最新状态"],
    ["buyer", "INVOICE_AMOUNT_INVALID", "当前订单无可开票金额"],
    ["buyer", "INVOICE_SELF_OPERATED_ONLY", "仅聚方好货自营订单支持在线申请电子发票，商家订单请联系店铺开具"],
    ["buyer", "LAST_ADMIN_CANNOT_BE_REMOVED", "平台至少须保留一名有效管理员账号，无法直接注销"],
    ["buyer", "LEGACY_FULFILLMENT_REVIEW_REQUIRED", "此清仓订单正在人工核实库存，暂不能交付"],
    ["buyer", "LISTING_EXPIRED", "该清仓批次已超过截止时间，暂不可下单"],
    ["buyer", "LOGIN_ALREADY_EXISTS", "该账号已被注册，请直接登录或更换用户名"],
    ["buyer", "LOGISTICS_TRACKING_NOT_CONFIGURED", "包裹已由快递承运发出，请凭运单号核查配送进度"],
    ["buyer", "MERCHANT_NOT_ACTIVE", "该店铺当前暂停接单，请选购其他店铺好货"],
    ["buyer", "ORDER_EXPIRED", "订单支付时效已截止，库存锁定已失效，请返回重新下单"],
    ["buyer", "ORDER_NOT_PAYABLE", "该订单当前状态不可继续支付，请刷新查看最新状态"],
    ["buyer", "INVALID_PAYER_NOTE", "付款户名与转账备注不能超过 500 个字符"],
    ["buyer", "INVALID_RECEIVER", "请填写收货人或提货人姓名（1-80 个字符）"],
    ["buyer", "INVALID_PHONE", "请填写有效的联系手机或固话号码（至少 7 位数字，仅支持数字及 + - ( ) 空格）"],
    ["buyer", "INVALID_ADDRESS", "请填写详细的收货地址（1-500 个字符）"],
    ["buyer", "PASSWORD_TOO_SHORT", "为了账号安全，密码长度至少需要 12 位"],
    ["buyer", "PASSWORD_TOO_WEAK", "密码过于简单，不能使用全相同或连续递增/递减字符，请增强密码复杂度"],
    ["buyer", "PAYMENT_ALREADY_CONFIRMED", "该笔款项已确认到账"],
    ["buyer", "PICKUP_POINT_REQUIRED", "请选择一家到店自提直营门店"],
    ["buyer", "RATE_LIMITED", "操作过于频繁，请稍候几秒再试"],
    ["buyer", "RED_FLUSH_INVOICE_NO_DUPLICATE", "红冲发票号码不能与原蓝字发票号码重复"],
    ["buyer", "REFUND_IN_PROGRESS_BLOCKS_INVOICE", "订单存在处理中的退款单，待退款完结后即可申请开票"],
    ["buyer", "SUPPLIER_DISABLED", "该商品供货渠道暂停服务，暂不可购买"],
    ["buyer", "UNAUTHORIZED", "请先登录账号后再继续操作"],
    ["buyer", "UNIQUE_CLAIM_CONFLICT", "您已提交过相关申请，请勿重复提交"],
    ["buyer", "UNSUPPORTED_FILE_TYPE", "仅支持上传真实有效的 JPG、PNG 或 WebP 格式图片文件"],
    ["buyer", "VERSION_CONFLICT", "数据刚刚更新，已自动同步最新状态，请重试"],
    ["buyer", "WECHAT_PAY_NOT_CONFIGURED", "当前环境尚未开启微信支付收款通道"],
    ["buyer", "WRONG_EVIDENCE_PURPOSE", "上传凭证用途不匹配，请重新选择图片上传"],
  ]) assert.equal(resolveErrorMessage(code, surface), expected, surface + "/" + code);
});

test("all base entries are usable and overrides only change existing copy", () => {
  for (const [code, copy] of Object.entries(base)) {
    assert.match(code, /^[A-Z][A-Z0-9_]{2,}$/);
    assert.ok(copy.trim(), code);
    assert.notEqual(classifyErrorCode(code), "SERVER", code);
  }
  for (const surface of ["platform", "merchant", "buyer"]) {
    const messages = buildSurfaceErrorDictionary(surface);
    assert.ok(Object.isFrozen(messages));
    for (const [code, copy] of Object.entries(overrides[surface])) {
      assert.ok(Object.hasOwn(base, code) && copy.trim(), code);
      assert.notEqual(copy, base[code], code);
    }
    for (const code of Object.keys(base)) {
      assert.equal(messages[code], overrides[surface][code] ?? base[code]);
      assert.equal(resolveErrorMessage(code, surface), messages[code]);
    }
    assert.equal(resolveErrorMessage("constructor", surface), undefined);
  }
  assert.equal(resolveErrorMessage("INVALID_PICKUP_CODE", "buyer"), base.INVALID_PICKUP_CODE);
});

test("semantic codes take precedence over broad patterns and HTTP status", () => {
  const categories = {
    AUTH: ["UNAUTHORIZED", "LOGIN_REQUIRED", "SESSION_EXPIRED", "TOKEN_EXPIRED"],
    FORBIDDEN: ["FORBIDDEN", "MERCHANT_NOT_ACTIVE", "SUPPLIER_DISABLED", "SELF_APPROVAL_FORBIDDEN", "ROLE_DISABLED"],
    RATE_LIMIT: ["RATE_LIMITED"],
    UNKNOWN_OUTCOME: ["WAYBILL_OUTCOME_UNKNOWN", "PAYMENT_OUTCOME_UNKNOWN", "REFUND_OUTCOME_UNKNOWN", "REFUND_UNKNOWN_OUTCOME"],
    CONFLICT: ["REFUND_APPROVAL_REQUIRED", "VOUCHER_REVIEW_REQUIRED", "LEGACY_FULFILLMENT_REVIEW_REQUIRED",
      "LEGACY_STOCK_REVIEW_REQUIRED", "HISTORICAL_SHIPMENT_REVIEW_REQUIRED", "HISTORICAL_REFUND_SOURCE_REQUIRED",
      "NEW_REVIEW_REQUIRED", "OUT_OF_STOCK", "UNIQUE_CLAIM_CONFLICT", "CHECKOUT_QUOTE_EXPIRED", "INVALID_AFTERSALES_STATE",
      "RESERVATION_NOT_ACTIVE", "INVOICE_NOT_RED_FLUSH_REQUIRED", "DUPLICATE_KEY", "ORDER_ALREADY_PAID",
      "NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS", "AFTERSALES_BLOCKS_HANDOVER", "SHIPMENT_TRACKING_LOCKED",
      "ORDER_EXPIRED", "ORDER_NOT_PAYABLE", "ORDER_NOT_PAID", "INVOICE_NOT_REQUESTED", "AFTERSALES_NOT_APPROVED", "ORDER_NOT_CLOSING",
      "REFUND_NOT_ABNORMAL", "PAYMENT_NOT_CONFIRMED", "DISPATCH_NOT_SHIPPABLE", "ORDER_NOT_CANCELLABLE",
      "CART_CHANGED_REPREVIEW"],
    NOT_FOUND: ["NOT_FOUND", "PICKUP_POINT_NOT_FOUND"],
    UNAVAILABLE: ["BANK_CHANNEL_DISABLED", "WECHAT_PAY_NOT_CONFIGURED", "SCENE_NOT_ENABLED", "REFUND_CHANNEL_ADAPTER_REQUIRED"],
    VALIDATION: ["EVIDENCE_REQUIRED", "FILE_SIZE_LIMIT", "INVALID_PURCHASE_STEP", "CATEGORY_NOT_ALLOWED", "BELOW_MINIMUM", "INVALID_PAYER_NOTE"],
    NETWORK: ["NETWORK_ERROR"],
  };
  for (const [category, codes] of Object.entries(categories)) {
    for (const code of codes) assert.equal(classifyErrorCode(code, 500), category, code);
  }
  for (const [status, category] of [[0, "NETWORK"], [400, "VALIDATION"], [401, "AUTH"], [403, "FORBIDDEN"],
    [404, "NOT_FOUND"], [409, "CONFLICT"], [422, "VALIDATION"], [429, "RATE_LIMIT"],
    [500, "SERVER"], [502, "SERVER"], [503, "UNAVAILABLE"]]) {
    for (const code of [undefined, "NEW_BACKEND_ENUM"]) assert.equal(classifyErrorCode(code, status), category);
  }
});

test("surface formatting handles thrown errors, plain errors and missing messages", () => {
  for (const cause of [null, undefined, {}, new Error("   "), { message: 17 }]) {
    assert.equal(formatSurfaceError(cause, "buyer", "fallback"), "fallback");
  }
  assert.equal(formatSurfaceError(new Error(" NEW_BACKEND_ENUM "), "buyer", "fallback"), "fallback");
  assert.equal(formatSurfaceError(new Error(" AB "), "buyer", "fallback"), "AB");
  assert.equal(formatSurfaceError(new Error(" INVALID_TAX_ID "), "buyer", "fallback"), base.INVALID_TAX_ID);
  assert.equal(formatSurfaceError({ code: "INVALID_PICKUP_CODE", message: "ignored" }, "buyer", "fallback"), base.INVALID_PICKUP_CODE);
  assert.equal(formatSurfaceError({ message: "server detail" }, "merchant", "fallback"), "server detail");
  assert.equal(formatSurfaceError({ status: 429 }, "merchant", "fallback"), resolveErrorMessage("RATE_LIMITED", "merchant"));
});

test("HTTP formatting preserves raw fallbacks, enum suppression across all surfaces and merchant throttling", () => {
  const http = (surface, params) => resolveHttpErrorMessage({ surface, status: 400, ...params });
  assert.equal(http("platform", { code: "NEW_BACKEND_ENUM", rawMessage: "detail" }), "detail");
  assert.equal(http("platform", { code: "NEW_BACKEND_ENUM" }), "请求失败（400）");
  assert.equal(http("merchant", { code: "NEW_BACKEND_ENUM", rawMessage: " NEW_BACKEND_ENUM " }), "请求失败（400）");
  assert.equal(http("platform", { code: "FOO_BAR_BAZ", rejectRawUpperCode: false }), "FOO_BAR_BAZ");
  assert.equal(http("platform", { rawMessage: "  " }), "请求失败（400）");
  assert.equal(http("buyer", { code: "NEW_BACKEND_ENUM", rawMessage: "A" }), "请求未能完成（状态 400）");
  assert.equal(http("buyer", { code: "NEW_BACKEND_ENUM", rawMessage: "detail" }), "detail");
  assert.equal(http("merchant", { status: 429, rawMessage: "detail" }), resolveErrorMessage("RATE_LIMITED", "merchant"));
  assert.equal(http("merchant", { status: 429, code: "INVALID_PICKUP_CODE" }), base.INVALID_PICKUP_CODE);
});

test("authoritative codes, transport status and generic patterns have distinct precedence", () => {
  for (const [code, status, expected] of [
    [" UNAUTHORIZED ", 500, "AUTH"], [" token_expired ", 429, "AUTH"],
    [" refund_unknown_outcome ", 0, "UNKNOWN_OUTCOME"], ["NOT_FOUND", 401, "NOT_FOUND"],
    ["FORBIDDEN", 429, "FORBIDDEN"], ["TOO_MANY_REQUESTS", 429, "RATE_LIMIT"],
    ["RATE_LIMIT_EXCEEDED", 429, "RATE_LIMIT"], ["INVALID_TOKEN", 401, "AUTH"],
    ["AUTH_EXPIRED", 401, "AUTH"], ["INVALID_ADDRESS", 0, "NETWORK"],
  ]) assert.equal(classifyErrorCode(code, status), expected, code);
});

test("HTTP lookup trims codes and translates or suppresses raw enum messages", () => {
  const buyer = { surface: "buyer", status: 400 };
  assert.equal(resolveErrorMessage(" UNAUTHORIZED ", "buyer"), "请先登录账号后再继续操作");
  assert.equal(resolveHttpErrorMessage({ ...buyer, code: " UNAUTHORIZED " }), "请先登录账号后再继续操作");
  assert.equal(resolveHttpErrorMessage({ ...buyer, code: "NEW_BACKEND_ENUM", rawMessage: " NEW_BACKEND_ENUM " }),
    "请求未能完成（状态 400）");
  assert.equal(resolveHttpErrorMessage({ ...buyer, code: "", rawMessage: "INVALID_TAX_ID" }), base.INVALID_TAX_ID);
});

test("the merchant dictionary exposes only catalog keys", async t => {
  if (!("sessionStorage" in globalThis)) {
    globalThis.sessionStorage = { getItem: () => null };
    t.after(() => { delete globalThis.sessionStorage; });
  }
  const merchant = new URL("../queries/merchantOpsQueries.ts", source);
  const { module: { MERCHANT_ERROR_MESSAGES } } = await runnerImport(fileURLToPath(merchant), { configFile: false });
  assert.equal(Object.getPrototypeOf(MERCHANT_ERROR_MESSAGES), null);
  assert.equal(MERCHANT_ERROR_MESSAGES["constructor"], undefined);
  assert.equal(MERCHANT_ERROR_MESSAGES["toString"], undefined);
});

test("invalid JSON on a successful HTTP response is a server error", () => {
  assert.equal(classifyErrorCode("INVALID_RESPONSE", 200), "SERVER");
});

test("Wave 1B: UNIQUE_CLAIM_CONFLICT uses generic duplicate copy by default without false onboarding copy on finance/platform", () => {
  assert.equal(base.UNIQUE_CLAIM_CONFLICT, "记录或凭证号已存在，请核对后勿重复提交");
  assert.equal(resolveErrorMessage("UNIQUE_CLAIM_CONFLICT", "platform"), "记录或凭证号已存在，请核对后勿重复提交");
  assert.ok(!resolveErrorMessage("UNIQUE_CLAIM_CONFLICT", "platform").includes("商家入驻"));
  assert.equal(resolveErrorMessage("UNIQUE_CLAIM_CONFLICT", "merchant"), "店内规格货号已被占用，请更换货号后重试");
  assert.equal(resolveErrorMessage("UNIQUE_CLAIM_CONFLICT", "buyer"), "您已提交过相关申请，请勿重复提交");
});

test("Wave 1B: all 26+ newly added validation error codes map to natural Chinese across all surfaces", () => {
  const requiredWave1BCodes = [
    // #513 清仓专属
    "INVALID_LOCATION",
    "INVALID_DEFECTS",
    "INVALID_HANDOVER_TERMS",
    "INVALID_AFTERSALES_TERMS",
    "INVALID_ASSET_NAME",
    "INVALID_ASSET_REF",
    "INVALID_OWNERSHIP_DECLARATION",
    // #498 商品与报价/库存
    "INVALID_TITLE",
    "INVALID_DESCRIPTION",
    "INVALID_SPU",
    "INVALID_SKU",
    "INVALID_SPEC_NAME",
    "INVALID_SPEC_VALUE",
    "INVALID_SUPPLIER_SKU_CODE",
    "INVALID_UNIT",
    "INVALID_MIXED_UNIT",
    "INVALID_ADJUSTMENT_REASON",
    // #476 发票与财务
    "INVALID_INVOICE_NO",
    "INVALID_RED_FLUSH_INVOICE_NO",
    "INVALID_REJECT_REASON",
    // #456 售后与退款
    "INVALID_DECISION_REASON",
    "INVALID_INSPECTION",
    "INVALID_REFUND_REFERENCE",
    "INVALID_REASON",
    "INVALID_CARRIER",
    // #440 清仓看货预约
    "INVALID_REPLY",
  ];
  assert.equal(requiredWave1BCodes.length, 26);

  for (const code of requiredWave1BCodes) {
    assert.ok(Object.hasOwn(base, code), `Missing base error code: ${code}`);
    assert.equal(classifyErrorCode(code, 422), "VALIDATION", code);
    for (const surface of ["platform", "merchant", "buyer"]) {
      const msg = resolveErrorMessage(code, surface);
      assert.ok(msg && /[\u4e00-\u9fff]/.test(msg), `${surface}/${code} must be Chinese`);
      assert.doesNotMatch(msg, /[A-Z0-9]+_[A-Z0-9_]+/, `${surface}/${code} must not leak raw enum code`);
      assert.equal(
        resolveHttpErrorMessage({ surface, status: 422, code, rawMessage: code }),
        msg,
      );
      assert.equal(
        formatSurfaceError({ code, status: 422, message: code }, surface, "操作失败"),
        msg,
      );
    }
  }
});

test("Wave 1B: all surfaces suppress unmapped raw uppercase enum codes by default", async t => {
  if (!("sessionStorage" in globalThis)) {
    globalThis.sessionStorage = { getItem: () => null };
    t.after(() => { delete globalThis.sessionStorage; });
  }
  const httpClientUrl = new URL("../services/httpClient.ts", source);
  const { module: { formatClientError } } = await runnerImport(fileURLToPath(httpClientUrl), { configFile: false });

  for (const surface of ["platform", "merchant", "buyer"]) {
    const expectedHttpFallback = surface === "buyer" ? "请求未能完成（状态 422）" : "请求失败（422）";
    assert.equal(
      resolveHttpErrorMessage({ surface, status: 422, code: "FOO_BAR_BAZ" }),
      expectedHttpFallback,
    );
    assert.equal(
      resolveHttpErrorMessage({ surface, status: 422, code: "FOO_BAR_BAZ", rawMessage: " FOO_BAR_BAZ " }),
      expectedHttpFallback,
    );
    assert.equal(
      formatSurfaceError(new Error(" FOO_BAR_BAZ "), surface, "提交未成功，请重试"),
      "提交未成功，请重试",
    );
    assert.equal(
      formatSurfaceError({ code: "FOO_BAR_BAZ", status: 422, message: expectedHttpFallback }, surface, "提交未成功，请重试"),
      "提交未成功，请重试",
    );
  }

  for (const clientSurface of ["platform", "merchant", "supplier", "buyer"]) {
    const formatted = formatClientError(
      { code: "UNMAPPED_RAW_CODE_99", status: 422, message: "UNMAPPED_RAW_CODE_99" },
      clientSurface,
      "自定义中文兜底",
    );
    assert.equal(formatted, "自定义中文兜底");
  }
});

test("Wave 1B: HTTP 5xx forces friendly Chinese fallback even when server message contains SQLException stack details", async () => {
  const queryErrorUrl = new URL("../utils/queryError.ts", source);
  const { module: { classifyQueryError } } = await runnerImport(fileURLToPath(queryErrorUrl), { configFile: false });
  const sqlLeak = "DB connection refused at java.sql.SQLException: Connection refused";

  for (const surface of ["platform", "merchant", "buyer"]) {
    for (const status of [500, 502, 503, 504]) {
      const httpMsg = resolveHttpErrorMessage({
        surface,
        status,
        code: "INTERNAL_ERROR",
        rawMessage: sqlLeak,
      });
      assert.equal(httpMsg, SERVER_ERROR_FALLBACK_MESSAGE);
      assert.ok(!httpMsg.includes("SQLException") && !httpMsg.includes("INTERNAL_ERROR"));

      const surfaceMsg = formatSurfaceError(
        { code: "INTERNAL_ERROR", status, message: sqlLeak },
        surface,
        "服务繁忙，请稍后重试",
      );
      assert.equal(surfaceMsg, SERVER_ERROR_FALLBACK_MESSAGE);
    }

    // Known curated 503 business codes still resolve to their specific friendly Chinese guidance
    assert.equal(
      resolveHttpErrorMessage({
        surface,
        status: 503,
        code: "WECHAT_PAY_NOT_CONFIGURED",
        rawMessage: sqlLeak,
      }),
      resolveErrorMessage("WECHAT_PAY_NOT_CONFIGURED", surface),
    );
  }

  const classified500 = classifyQueryError(
    { status: 500, code: "INTERNAL_ERROR", message: sqlLeak },
    "清仓议价单加载失败，请稍后重试",
  );
  assert.deepEqual(classified500, {
    kind: "network",
    status: 500,
    code: "INTERNAL_ERROR",
    message: "清仓议价单加载失败，请稍后重试",
  });

  const classified502Default = classifyQueryError({
    statusCode: 502,
    message: "upstream connect error or disconnect/reset before headers",
  });
  assert.deepEqual(classified502Default, {
    kind: "network",
    status: 502,
    message: "网络连接异常或服务暂时不可用，请稍后重试",
  });

  const classifiedStringLeak = classifyQueryError(sqlLeak, "预约看货记录加载失败，请稍后重试");
  assert.deepEqual(classifiedStringLeak, {
    kind: "network",
    message: "预约看货记录加载失败，请稍后重试",
  });

  const classified503Known = classifyQueryError(
    { status: 503, code: "LOGISTICS_TRACKING_NOT_CONFIGURED", message: "LOGISTICS_TRACKING_NOT_CONFIGURED" },
    "物流状态读取失败",
  );
  assert.equal(classified503Known.message, base.LOGISTICS_TRACKING_NOT_CONFIGURED);
});

test("#561: HTTP 5xx never gets overwritten by caller auth fallback while HTTP 401 preserves credential/fallback guidance", () => {
  const loginFallback = "账号或密码不正确，请重新输入";
  for (const surface of ["platform", "merchant", "buyer"]) {
    for (const status of [500, 502, 503, 504]) {
      assert.equal(
        formatSurfaceError(
          { code: "INTERNAL_ERROR", status, message: "db connection failed" },
          surface,
          loginFallback,
        ),
        SERVER_ERROR_FALLBACK_MESSAGE,
      );
    }

    assert.equal(
      formatSurfaceError(
        { code: "INVALID_CREDENTIALS", status: 401, message: "bad password" },
        surface,
        loginFallback,
      ),
      "账号或密码不正确，请核对后重试",
    );

    assert.equal(
      formatSurfaceError(
        { code: "UNMAPPED_AUTH_FAILURE", status: 401, message: "UNMAPPED_AUTH_FAILURE" },
        surface,
        loginFallback,
      ),
      loginFallback,
    );
  }
});

test("#683: bulk import error codes map to friendly Chinese across all surfaces without leaking raw codes", () => {
  const bulkCodes = [
    ["BULK_IMPORT_LIMIT_EXCEEDED", "VALIDATION"],
    ["INVALID_BULK_IMPORT", "VALIDATION"],
    ["DUPLICATE_SKU", "CONFLICT"],
  ];
  for (const [code, expectedCategory] of bulkCodes) {
    assert.ok(Object.hasOwn(base, code), `Missing base error code: ${code}`);
    assert.equal(classifyErrorCode(code, 422), expectedCategory, code);
    for (const surface of ["platform", "merchant", "buyer"]) {
      const msg = resolveErrorMessage(code, surface);
      assert.ok(msg && /[\u4e00-\u9fff]/.test(msg), `${surface}/${code} must be Chinese`);
      assert.doesNotMatch(msg, /[A-Z0-9]+_[A-Z0-9_]+/, `${surface}/${code} must not leak raw enum code`);
      assert.equal(resolveHttpErrorMessage({ surface, status: 422, code, rawMessage: code }), msg);
    }
  }
});




