/* 服务端错误码 -> 买家可读中文提示。错误码与 requestId 仅保留在 error.ref 供诊断校验。 */
const MESSAGES = Object.freeze(Object.assign(Object.create(null), {
  INVALID_LOGIN: "请正确填写登录账号",
  LOGIN_ALREADY_EXISTS: "该账号已被注册，请直接登录或更换用户名",
  PAYMENT_ALREADY_CONFIRMED: "该笔款项已确认到账",
  INVALID_FILE_ENCODING: "图片文件无法解析，请重新选择本地 PNG/JPG 图片",
  INVALID_INVOICE_TITLE: "请正确填写发票抬头名称",
  MIXED_UNIT_MISMATCH: "按件数混批的商品计价单位必须一致",
  HISTORICAL_REFUND_QUANTITY_EXCEEDED: "本次数量超过剩余可核实件数，请刷新订单和包裹。",
  RESERVATION_NOT_ACTIVE: "订单库存锁定已释放或已变更，请刷新后核实",
  TEST_CHANNEL_DISABLED: "当前环境未启用 TEST 演示支付通道",
  DUPLICATE_KEY: "请求正在处理或已提交，请勿重复操作",
  UNAUTHORIZED: "登录已失效，请重新登录",
  LOGIN_REQUIRED: "请先登录后再操作",
  INVALID_CREDENTIALS: "账号或密码错误",
  PASSWORD_TOO_SHORT: "密码长度至少需 12 位",
  PASSWORD_TOO_WEAK: "密码过于简单，不能使用全相同或连续递增/递减字符，请增强密码复杂度",
  ACCOUNT_DISABLED: "当前账号已停用，请联系平台客服",
  INVALID_CONFIRMATION: "请在确认框中输入大写 DELETE 后再提交注销",
  ACCOUNT_HAS_ACTIVE_OBLIGATIONS: "当前账号存在未完结的订单、售后退款或开票申请，请全部完结后再申请注销",
  MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE: "当前账号关联了经营中的店铺或代发供应商，请先由管理员解绑后再注销",
  LAST_ADMIN_CANNOT_BE_REMOVED: "平台至少须保留一名有效管理员账号，无法直接注销",
  SCENE_NOT_ENABLED: "当前板块暂未开放交易",
  SELLER_TYPE_NOT_ENABLED: "当前卖家类型暂未开放交易",
  RESERVED_LOGIN: "该账号不可用，请更换",
  FORBIDDEN: "当前账号暂无此操作权限",
  MAKER_CHECKER_REQUIRED: "当前账号暂不可执行此操作",
  SELF_APPROVAL_FORBIDDEN: "不能审核自己所属店铺的申请",
  SELF_ARBITRATION_FORBIDDEN: "不能处理与自己相关的售后争议",
  NOT_FOUND: "商品或记录不存在，可能已下架",
  RATE_LIMITED: "操作过于频繁，请稍后再试",
  REQUEST_TOO_LARGE: "提交内容过大，请精简文字或压缩图片后重试",
  INVALID_REQUEST: "填写的信息格式有误，请检查后重试",
  INTERNAL_ERROR: "服务繁忙，请稍后重试",
  VERSION_CONFLICT: "页面数据已更新，正在为您同步最新内容",
  CONTENT_VERSION_CONFLICT: "商品价格或库存已更新，请刷新后重试",
  IDEMPOTENCY_CONFLICT: "操作正在处理中，请刷新页面查看最新进度",
  UNKNOWN_COMMAND: "请求的业务操作不受支持，请刷新页面后重试",
  UNIQUE_CLAIM_CONFLICT: "该记录已提交，请刷新查看最新状态",
  ONE_MERCHANT_PER_ORDER: "单笔订单仅支持结算同一家店铺的商品，请按店铺分别结算",
  ONE_SCENE_PER_ORDER: "清仓商品与批发商品需分别下单",
  ONE_CLEARANCE_LOT_PER_ORDER: "单笔订单仅支持购买一个清仓批次",
  TAKE_ALL_REQUIRES_ONE_LOT: "整批买断清仓固定按 1 整批购买",
  INVALID_PURCHASE_STEP: "采购数量不符合加购步长，请按“起批量 + 步长的整数倍”调整",
  BELOW_MINIMUM: "采购数量尚未达到商品起批量",
  INVALID_QUANTITY: "请输入有效的正整数数量",
  INVALID_AMOUNT: "金额超出有效范围",
  OUT_OF_STOCK: "当前可售库存不足，请减少数量后重试",
  MIXED_THRESHOLD_NOT_MET: "所选商品尚未达到店铺混批门槛",
  MIXED_GROUP_MISMATCH: "所选商品不支持一起混批",
  LISTING_EXPIRED: "该清仓批次已过期",
  LISTING_NOT_PUBLISHED: "商品已下架",
  INVALID_LISTING_STATE: "商品暂不可购买",
  LOT_ALREADY_SOLD: "该清仓批次已售罄",
  MERCHANT_NOT_ACTIVE: "该店铺暂停接单",
  INVALID_MERCHANT_STATE: "该店铺暂不可交易",
  CATEGORY_NOT_ALLOWED: "该商品类目暂未开放交易",
  SUPPLIER_DISABLED: "该商品供货渠道暂停服务，暂不可购买",
  PC_STOREFRONT_DISABLED: "网页端买家商城暂未开放，请使用微信小程序选购",
  QUOTE_BELOW_MIN_UNIT_PRICE: "议价总金额折算单价不能低于 0.01 元",
  CLEARANCE_DIRECT_BUY_ONLY: "清仓商品请直接下单",
  CART_LIMIT: "进货车已满（最多 100 款），请先清理",
  INVALID_CART_BATCH: "进货车信息已更新，请刷新重试",
  INVALID_CART_MUTATION: "操作冲突，请刷新重试",
  DUPLICATE_SELECTION: "存在重复勾选的商品，请刷新后重试",
  INVALID_SELECTIONS: "请先选择要结算的商品",
  MISSING_DELIVERY: "请完善收货方式与联系信息",
  INVALID_DELIVERY: "请选择有效的配送方式（快递物流或门店自提）",
  INVALID_RECEIVER: "请填写收货人或提货人姓名",
  INVALID_PHONE: "请填写有效的联系电话",
  INVALID_ADDRESS: "请填写详细收货地址",
  CHECKOUT_QUOTE_EXPIRED: "价格已刷新，请重新确认",
  CHECKOUT_CHANGED_REPREVIEW: "价格或库存有变动，请重新确认",
  CART_CHANGED_REPREVIEW: "购物车已变更，请核对最新商品明细和应付金额后重新提交",
  DELIVERY_NOT_SUPPORTED: "当前商品不支持该配送方式",
  QUOTE_EXPIRED_OR_UNAVAILABLE: "该议价单已失效",
  QUOTE_ALREADY_USED: "该议价单已下单",
  QUOTE_NOT_OWNED: "无权使用该议价单",
  QUOTE_SCOPE_MISMATCH: "商品或数量有变动，请重新议价",
  INVALID_QUOTE_STATE: "当前状态暂不支持此操作",
  NEGOTIATION_DISABLED: "该清仓为一口价，不支持议价",
  WHOLESALE_QUOTATION_NOT_SUPPORTED: "批发商品已享阶梯价，请直接下单",
  INVALID_MESSAGE: "请填写留言内容",
  INVALID_APPOINTMENT_TIME: "请选择有效的未来看货时间",
  APPOINTMENT_ALREADY_REPLIED: "商家已回复该预约",
  ORDER_NOT_PAYABLE: "订单当前不可支付",
  ORDER_NOT_PAID: "订单尚未付款",
  ORDER_ALREADY_PAID: "订单已支付，请勿重复付款",
  ORDER_NOT_CANCELLABLE: "订单当前不可取消",
  PAYMENT_CHANNEL_NOT_ENABLED: "该支付方式暂不可用",
  BANK_CHANNEL_DISABLED: "暂不支持对公转账",
  BANK_SELF_OPERATED_ONLY: "对公转账仅限易富路自营订单使用，请选择在线支付",
  REFUND_CANCEL_STATE_CONFLICT: "当前退款单状态暂不支持取消",
  WECHAT_PAY_NOT_CONFIGURED: "微信支付暂不可用",
  WECHAT_LOGIN_NOT_CONFIGURED: "暂不支持微信一键登录",
  WECHAT_CODE_REJECTED: "微信登录已过期，请重试",
  INVALID_AFTERSALES_STATE: "当前售后进度不支持此操作",
  INVALID_AFTERSALES_TYPE: "请选择有效的售后服务类型",
  AFTERSALES_CANNOT_WITHDRAW: "当前售后进度已进入退款环节，暂不支持撤回",
  AFTERSALES_NOT_APPROVED: "售后单尚在审核中，通过后将自动发起退款",
  EMPTY_REFUND: "请至少选择 1 件需要申请售后的商品",
  MISSING_AFTERSALES_REASON: "请选择或填写售后原因说明",
  INVALID_AFTERSALES_REASON: "请填写有效的售后原因说明（1000 字以内）",
  MISSING_DISPUTE_REASON: "请填写申请平台客服介入的具体说明",
  INVALID_DISPUTE_REASON: "平台介入说明格式有误（1000 字以内）",
  INVALID_REASON: "请填写申请原因或说明",
  MISSING_CARRIER: "请选择或填写退货快递公司",
  INVALID_CARRIER: "请填写有效的退货快递公司名称",
  MISSING_TRACKING: "请填写退货快递运单号",
  INVALID_TRACKING: "请填写有效的退货快递运单号",
  INVALID_TRACKING_NO: "请填写有效的退货快递运单号",
  DISPUTE_WINDOW_EXPIRED: "已超过售后平台介入申诉时限",
  RETURN_SHIPMENT_WINDOW_EXPIRED: "退货重寄期限已过，无法继续登记运单，请刷新查看当前售后状态",
  REFUND_QUANTITY_EXCEEDED: "申请数量超过当前所选来源池剩余可退数量（已扣除进行中售后与已退款件数）",
  REFUND_AMOUNT_EXCEEDED: "申请退款金额超过订单剩余可退额度",
  NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS: "该议价商品已有进行中的售后，请待办结或撤回后再申请",
  HISTORICAL_SHIPMENT_REVIEW_REQUIRED: "本商品有待核实的历史退款包裹，请联系运营核对。",
  HISTORICAL_REFUND_SOURCE_REQUIRED: "本次数量涉及待核实的历史退款，请刷新后按可签收数量办理。",
  HISTORICAL_REFUND_TARGET_UNRESOLVED: "原售后的履约归属仍待核实，请联系运营。",
  REFUND_SHIPMENT_REQUIRED: "请选择本次退款对应的在途包裹。",
  AFTERSALES_POOL_REQUIRED: "请选择本次退款对应已签收还是未签收商品。",
  RETURN_QUANTITY_EXCEEDS_RECEIPT: "退货退款数量不能超过已签收商品的剩余可退数量（已扣除进行中售后与已退款件数，未收货商品请选择「仅退款」）",
  FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER: "仅整单未发货且全量退款时可一并退回运费",
  FREIGHT_ALREADY_REFUNDED: "该订单运费已退回或正在处理中",
  AFTERSALES_BLOCKS_NEW_SHIPMENT: "订单存在处理中的售后，暂缓发货",
  AFTERSALES_BLOCKS_RECEIPT: "当前订单存在处理中的售后申请，请待售后办结后再确认收货",
  EVIDENCE_REQUIRED: "请上传 1～8 张问题照片",
  WRONG_EVIDENCE_PURPOSE: "图片上传异常，请重新上传",
  FILE_SIZE_LIMIT: "单张图片不能超过 2MB",
  UNSUPPORTED_FILE_TYPE: "仅支持 JPG 或 PNG 图片",
  INVALID_PICKUP_CODE: "提货码不正确，请核对",
  PICKUP_CODE_EXPIRED: "提货码已刷新，请重新查看",
  PICKUP_POINT_REQUIRED: "请先选择自提门店",
  PICKUP_POINT_DISABLED: "该自提门店已暂停服务，请更换自提门店",
  INVALID_PICKUP_POINT: "该自提门店不可用，请重新选择自提门店",
  PICKUP_POINT_NOT_FOUND: "该自提门店不存在，请重新选择",
  PICKUP_POINT_MERCHANT_MISMATCH: "该自提门店不属于当前店铺，请重新选择",
  PICKUP_POINT_MISMATCH: "自提门店已变更，请重新确认",
  PICKUP_CODE_UNAVAILABLE: "商品备货中或提货码已更新，请下拉刷新",
  PICKUP_ALREADY_USED_OR_UNAVAILABLE: "该提货码已完成核销",
  PICKUP_REQUIRES_HANDOVER: "门店自提订单请到店出示提货码核销提货",
  AFTERSALES_BLOCKS_HANDOVER: "订单存在处理中的售后，暂不可核销提货",
  LEGACY_FULFILLMENT_REVIEW_REQUIRED: "此清仓订单正在人工核实库存，暂不能交付",
  LEGACY_STOCK_REVIEW_REQUIRED: "此清仓批次正在盘点，暂停售卖",
  INVOICE_SELF_OPERATED_ONLY: "仅平台自营订单支持在线申请电子发票",
  ORDER_NOT_INVOICABLE: "当前订单状态暂不支持申请开票",
  REFUND_IN_PROGRESS_BLOCKS_INVOICE: "订单存在处理中的退款，退款完成后可申请开票",
  INVOICE_AMOUNT_INVALID: "订单当前可开票金额为 0（已全额退款）",
  INVOICE_AMOUNT_STALE: "订单可开票金额已更新，请重新提交开票申请",
  INVOICE_PROFILE_DELETED: "所选发票抬头已删除，请重新选择或新增抬头",
  INVALID_INVOICE_TYPE: "请选择发票类型（普通发票或专用发票）",
  INVALID_INVOICE_BUYER_KIND: "请选择抬头类型（企业单位或个人）",
  SPECIAL_INVOICE_REQUIRES_ENTERPRISE: "增值税专用发票仅支持企业单位抬头申请",
  INVALID_TAX_ID: "纳税人识别号须为 15-20 位数字或字母",
  INVALID_INVOICE_EMAIL: "请填写格式正确的收票邮箱",
  SPECIAL_INVOICE_FIELDS_REQUIRED: "申请增值税专用发票须完整填写开户行、银行账号、注册地址和注册电话",
  INVALID_INVOICE_STATE: "当前发票状态不支持重复申请",
  INVOICE_ALREADY_ISSUED: "该订单电子发票已开具，可直接下载查看",
  INVOICE_ALREADY_EXISTS: "该订单已提交开票申请，请勿重复提交",
  RED_FLUSH_INVOICE_NO_DUPLICATE: "红字发票号码不可与原蓝字发票号码相同",
  RED_FLUSH_AMOUNT_VERIFICATION_REQUIRED: "原红字发票金额尚未完成财务核对确认，核对完成后方可重新开票",
  PAYMENT_CHANNEL_ALREADY_SELECTED: "该订单已选择其他付款方式，请按原通道完成支付或刷新查看",
  BANK_PAYMENT_NOT_PENDING: "该对公收款单不处于待核验状态，请刷新查看最新进度",
  PAYMENT_NOT_PENDING: "该支付单已不在待支付状态，请刷新查看最新结果",
  PAYMENT_PAYER_MISMATCH: "当前微信账号与下单付款人不一致，请使用原下单账号支付",
  PAYMENT_RESULT_UNKNOWN: "支付渠道返回结果待确认，请勿重复支付，稍后刷新订单查看最终状态",
  PAYMENT_STATE_CONFLICT: "支付状态已发生变化，请刷新订单后查看最新进度",
  WECHAT_LOGIN_REQUIRED: "请先完成微信授权登录后再使用微信支付",
  WECHAT_ORDER_PAID: "该订单微信支付已完成入账，无需重复付款",
  WECHAT_REFUND_STATE_UNKNOWN: "退款结果渠道暂未明确，请稍后刷新查看最新退款进度",
  ORDER_NOT_ACTIVE: "当前订单不处于履约进行中状态，暂不可执行该操作",
  OVER_RECEIPT: "本次确认收货数量超出包裹剩余待签收件数，请刷新后核对",
  EMPTY_RECEIPT: "请至少选择 1 件需要确认收货的商品",
  LOGISTICS_TRACKING_NOT_CONFIGURED: "当前暂未开通实时物流轨迹查询，可复制单号至快递官网查询",
  LOGISTICS_TRACKING_UNAVAILABLE: "物流轨迹查询服务暂时不可用，请稍后重试",
  LOGISTICS_PROVIDER_UNAVAILABLE: "外部物流查询服务暂时不可用，请稍后重试",
  PICKUP_HAS_NO_TRACKING: "门店自提订单无需快递物流轨迹",
  DROPSHIP_PICKUP_NOT_SUPPORTED: "厂家代发直邮商品不支持门店自提，请选择快递物流",
  TRACKING_CORRECTION_LIMIT_REACHED: "物流单号已达到更正次数上限",
  DATABASE_RETRYABLE_CONFLICT: "系统并发繁忙，请稍后重试当前操作",
  DATABASE_CONSTRAINT_CONFLICT: "提交记录冲突，请刷新页面查看最新状态",
  IDEMPOTENCY_TYPE_CONFLICT: "重复请求类型不一致，请刷新页面后重试",
  INVALID_APPOINTMENT_STATE: "当前预约状态不支持此操作，请下拉刷新查看",
  INVALID_JSON: "提交的数据格式异常，请返回重试",
  FLOATING_POINT_NOT_ALLOWED: "数量与金额仅支持整数，请重新输入",
  INVALID_SIMULATED_OUTCOME: "模拟支付结果选项无效，请重新选择",
  NOT_WECHAT_PAYMENT: "当前支付单并非微信支付通道，请刷新订单核实",
  ORDER_NOT_CLOSING: "当前订单未处于关单核实状态，请刷新查看最新状态",
  WECHAT_RESULT_UNKNOWN: "微信支付结果待确认，请勿重复付款，稍后下拉刷新订单",
  WECHAT_IDENTITY_UNAVAILABLE: "微信登录服务暂时繁忙，请稍后再试",
  WECHAT_PAYMENT_TIME_INVALID: "微信支付时间校验异常，请刷新订单核对状态",
  WECHAT_RESPONSE_INVALID: "微信支付通道响应异常，请稍后刷新订单查看结果",
  WECHAT_ORDER_CLOSED: "该笔微信支付已关闭，请重新发起支付",
  WECHAT_OUT_TRADE_NO_USED: "支付单号已在微信侧存在记录，请刷新订单状态",
  SECOND_PAYMENT_NEEDS_RECONCILIATION: "检测到重复支付记录，系统已转人工财务核对退回",
  INVALID_QUOTE_BINDING: "议价单绑定信息已失效，请重新发起结算",
  DUPLICATE_CART_ITEM: "进货车中已存在该商品，请刷新后重试",
  MIXED_POLICY_DISABLED: "当前店铺混批活动已结束，请按单品起批量选购",
  EMPTY_MIXED_GROUP: "店铺混批配置已变更，请刷新后重新结算",
  INVALID_REFUND_POOL: "请选择正确的退款商品来源（未签收或已签收）",
  INVALID_REFUND_SHIPMENT: "所选在途包裹与当前订单不匹配，请刷新后重选",
  INVALID_SHIPMENT_REFUND_QUANTITY: "包裹申请退款件数超出可退范围，请核对后重试",
  REFUND_IN_PROGRESS: "该笔订单已有正在处理的退款单，请待办结后再操作",
  INVALID_RECEIPT_QUANTITY: "确认收货件数无效，请核对包裹数量后重试",
  NEGATIVE_RECEIPT_DELTA: "确认收货数量不能小于已签收数量，请刷新包裹状态",
  INVALID_SHIPMENT_LINE: "包裹商品明细与订单不一致，请下拉刷新后重试",
  INVALID_INVOICE_PROFILE_STATE: "所选发票抬头状态不可用，请重新选择抬头",
  INVALID_EVIDENCE_PURPOSE: "上传图片用途类型有误，请从对应入口重新上传",
}));

const FIELD_NAMES = Object.freeze(Object.assign(Object.create(null), {
  LOGIN: "登录账号",
  PASSWORD: "登录密码",
  RECEIVER: "收货人姓名",
  PHONE: "联系电话",
  ADDRESS: "详细收货地址",
  PICKUP_POINT_ID: "自提门店",
  PICKUP_POINT_NAME: "自提门店名称",
  PICKUP_POINT_ADDRESS: "自提门店地址",
  PICKUP_POINT_PHONE: "自提门店电话",
  PICKUP_POINT_HOURS: "门店营业时间",
  AFTERSALES_REASON: "售后原因说明",
  DISPUTE_REASON: "平台介入说明",
  REASON: "原因说明",
  MESSAGE: "留言备注",
  QUOTE_MESSAGE: "议价说明",
  CARRIER: "退货快递公司",
  TRACKING: "退货运单号",
  TRACKING_NO: "退货运单号",
  IDEMPOTENCY_KEY: "请求校验",
  INVOICE_TITLE: "发票抬头名称",
  TAX_ID: "纳税人识别号",
  BANK_NAME: "开户银行",
  BANK_ACCOUNT: "银行账号",
  REGISTER_ADDRESS: "企业注册地址",
  REGISTER_PHONE: "企业注册电话",
}));

/** @param {Record<string, string>} table @param {string} key */
function lookup(table, key) {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : "";
}

function byPattern(code) {
  if (!code || typeof code !== "string") return "";
  if (code.startsWith("INVALID_")) {
    const field = lookup(FIELD_NAMES, code.slice(8));
    if (field) return "请正确填写" + field;
  }
  if (code.startsWith("MISSING_")) {
    const field = lookup(FIELD_NAMES, code.slice(8));
    if (field) return "请补充必填项：" + field;
  }
  return "";
}

function byStatus(status) {
  if (status === 401) return MESSAGES.UNAUTHORIZED;
  if (status === 403) return MESSAGES.FORBIDDEN;
  if (status === 404) return MESSAGES.NOT_FOUND;
  if (status === 409) return "页面信息已更新，请下拉刷新后重试";
  if (status === 413) return MESSAGES.REQUEST_TOO_LARGE;
  if (status === 429) return MESSAGES.RATE_LIMITED;
  if (status === 503) return "当前功能暂未开放";
  if (status >= 500) return MESSAGES.INTERNAL_ERROR;
  return "提交内容未通过校验，请核对填写项后重试";
}

function message(code, status) {
  const key = typeof code === "string" ? code.trim() : "";
  return lookup(MESSAGES, key) || byPattern(key) || byStatus(status);
}

function fromResponse(status, body) {
  const value = body || {};
  const code = (typeof value.code === "string" && value.code.trim()) || "HTTP_" + status;
  /** @type {Error & {code?: string, status?: number, requestId?: string, ref?: string, loginRequired?: boolean, forbidden?: boolean}} */
  const error = new Error(message(code, status));
  error.code = code;
  error.status = status;
  error.requestId = value.requestId || "";
  error.ref = code + (error.requestId ? " · " + error.requestId : "");
  error.loginRequired = status === 401 && code !== "INVALID_CREDENTIALS";
  error.forbidden = status === 403 && code !== "SUPPLIER_DISABLED";
  return error;
}

module.exports = { MESSAGES, message, fromResponse };
