/* 服务端错误码 -> 买家可读中文提示。错误码与 requestId 保留在 error.ref 次要展示，便于客服排查。 */
const MESSAGES = {
  UNAUTHORIZED: "登录已失效，请重新登录",
  LOGIN_REQUIRED: "请先登录后再操作",
  INVALID_CREDENTIALS: "账号或密码错误",
  PASSWORD_TOO_SHORT: "密码长度不足（至少 12 位）",
  ACCOUNT_DISABLED: "当前账号已停用，请联系平台客服",
  FORBIDDEN: "当前账号无权执行此操作",
  MAKER_CHECKER_REQUIRED: "该操作需由独立审核或财务角色完成",
  SELF_APPROVAL_FORBIDDEN: "不能审核自己所属店铺的申请",
  SELF_ARBITRATION_FORBIDDEN: "不能裁决与自己相关的售后争议",
  NOT_FOUND: "内容不存在或已下架",
  RATE_LIMITED: "操作过于频繁，请稍后再试",
  REQUEST_TOO_LARGE: "提交内容过大，请精简或压缩图片后重试",
  INVALID_REQUEST: "填写的信息格式有误，请检查后重试",
  INTERNAL_ERROR: "服务暂时繁忙，请稍后重试",
  VERSION_CONFLICT: "页面数据已更新，请刷新后重新操作",
  CONTENT_VERSION_CONFLICT: "商品价格或信息已更新，请刷新后重试",
  IDEMPOTENCY_CONFLICT: "请勿用相同操作提交不一致的数据，请刷新后重试",
  UNIQUE_CLAIM_CONFLICT: "该记录已被占用或重复提交，请刷新查看最新状态",
  ONE_MERCHANT_PER_ORDER: "一个订单只能结算同一家店铺的商品，请按店铺分别结算",
  ONE_SCENE_PER_ORDER: "清仓商品与批发商品需分别下单",
  ONE_CLEARANCE_LOT_PER_ORDER: "单笔订单只能购买一个清仓批次",
  TAKE_ALL_REQUIRES_ONE_LOT: "整批打包清仓只能固定按 1 整批购买",
  INVALID_PURCHASE_STEP: "购买数量不符合加购步长，请按“起批量 + 步长的整数倍”调整",
  BELOW_MINIMUM: "购买数量未达到商品起批量",
  INVALID_QUANTITY: "请输入有效的正整数购买数量",
  INVALID_AMOUNT: "金额超出有效范围",
  OUT_OF_STOCK: "当前可售库存不足，请减少数量或稍后再试",
  MIXED_THRESHOLD_NOT_MET: "所选商品尚未达到店铺混批门槛",
  MIXED_GROUP_MISMATCH: "所选商品不属于同一混批规则组",
  LISTING_EXPIRED: "该清仓批次已过有效期",
  LISTING_NOT_PUBLISHED: "商品尚未上架或已下架",
  INVALID_LISTING_STATE: "商品当前状态暂不可购买",
  LOT_ALREADY_SOLD: "该清仓批次已售出",
  MERCHANT_NOT_ACTIVE: "该店铺当前暂停接单",
  INVALID_MERCHANT_STATE: "该店铺当前状态不可交易",
  CATEGORY_NOT_ALLOWED: "该店铺未开通此商品类目经营权限",
  CLEARANCE_DIRECT_BUY_ONLY: "清仓商品不支持加入进货车，请直接立即购买",
  CART_LIMIT: "进货车商品行数已达上限，请先结算或清理部分商品",
  DUPLICATE_SELECTION: "存在重复选择的商品，请刷新后重试",
  INVALID_SELECTIONS: "请先选择要结算的商品",
  MISSING_DELIVERY: "请填写收货方式与联系信息",
  INVALID_DELIVERY: "请选择有效的收货方式（快递物流或到店自提）",
  INVALID_RECEIVER: "请填写收货人或提货人姓名",
  INVALID_PHONE: "请填写有效的联系电话",
  INVALID_ADDRESS: "请填写收货地址（到店自提请填写自提门店或备注）",
  CHECKOUT_QUOTE_EXPIRED: "订单预览报价已过期，请重新生成报价",
  CHECKOUT_CHANGED_REPREVIEW: "商品价格或库存已变化，请重新生成报价",
  DELIVERY_NOT_SUPPORTED: "当前商品不支持所选的收货方式",
  QUOTE_EXPIRED_OR_UNAVAILABLE: "议价单已过期或当前不可用",
  QUOTE_ALREADY_USED: "该议价单已用于创建订单",
  QUOTE_NOT_OWNED: "无权使用该议价单",
  INVALID_QUOTE_STATE: "议价单当前状态不可执行此操作",
  NEGOTIATION_DISABLED: "该清仓商品为一口价，不支持议价",
  WHOLESALE_QUOTATION_NOT_SUPPORTED: "批发商品请直接按阶梯价下单，暂不支持议价单",
  INVALID_MESSAGE: "请填写需求说明或留言内容",
  INVALID_APPOINTMENT_TIME: "预约看货时间无效，请选择未来的日期与时间",
  APPOINTMENT_ALREADY_REPLIED: "该看货申请商家已回复",
  ORDER_NOT_PAYABLE: "订单当前状态不可发起支付",
  ORDER_NOT_PAID: "订单尚未完成付款确认",
  ORDER_ALREADY_PAID: "订单已完成支付，请勿重复付款",
  ORDER_NOT_CANCELLABLE: "订单当前状态不可取消",
  PAYMENT_CHANNEL_NOT_ENABLED: "所选支付方式尚未开通",
  BANK_CHANNEL_DISABLED: "对公银行转账通道尚未启用",
  WECHAT_PAY_NOT_CONFIGURED: "微信支付通道尚未配置启用",
  WECHAT_LOGIN_NOT_CONFIGURED: "当前环境未配置微信登录，开发演示请使用测试账号登录",
  WECHAT_CODE_REJECTED: "微信登录凭证无效或已过期，请重试",
  INVALID_AFTERSALES_STATE: "售后单当前状态不可执行此操作",
  INVALID_REASON: "请填写申请原因或说明",
  INVALID_CARRIER: "请填写退货物流公司名称",
  INVALID_TRACKING_NO: "请填写退货运单号",
  DISPUTE_WINDOW_EXPIRED: "已超过售后处理或申诉时限",
  REFUND_QUANTITY_EXCEEDED: "申请售后数量超过剩余可退数量",
  REFUND_AMOUNT_EXCEEDED: "申请退款金额超过订单可退额度",
  RETURN_QUANTITY_EXCEEDS_RECEIPT: "退货退款数量不能超过已确认收货数量",
  FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER: "仅整单未发货且全量退款时可同时退运费",
  AFTERSALES_BLOCKS_NEW_SHIPMENT: "订单存在处理中的售后，暂不可继续发货",
  EVIDENCE_REQUIRED: "请先上传凭证图片",
  WRONG_EVIDENCE_PURPOSE: "上传凭证用途不匹配，请重新上传",
  FILE_SIZE_LIMIT: "图片大小超出限制（最大 2MB），请压缩后上传",
  UNSUPPORTED_FILE_TYPE: "仅支持上传 JPEG 或 PNG 格式图片",
  INVALID_PICKUP_CODE: "提货码不正确，请核对后重试",
  PICKUP_CODE_EXPIRED: "提货码已过期，请刷新重新获取",
  PICKUP_POINT_REQUIRED: "请选择自提门店后再生成报价",
  PICKUP_POINT_DISABLED: "所选自提门店已暂停服务，请切换其他自提门店",
  INVALID_PICKUP_POINT: "所选自提门店不可用，请重新选择自提门店",
  PICKUP_POINT_NOT_FOUND: "所选自提门店不存在或已下线，请重新选择",
  PICKUP_POINT_MERCHANT_MISMATCH: "所选自提门店不属于当前结算店铺，请重新选择",
  PICKUP_POINT_MISMATCH: "自提门店选择信息不一致，请重新生成报价",
  PICKUP_CODE_UNAVAILABLE: "当前批次尚未备妥自提或提货码已失效，请刷新订单查看",
  PICKUP_ALREADY_USED_OR_UNAVAILABLE: "该提货码已核销或当前不可使用",
  PICKUP_REQUIRES_HANDOVER: "门店自提订单请出示提货码由门店核销交付",
  AFTERSALES_BLOCKS_HANDOVER: "订单存在处理中的售后，暂不可核销提货",
  INVOICE_SELF_OPERATED_ONLY: "仅平台自营订单支持在系统内申请开票",
  ORDER_NOT_INVOICABLE: "当前订单状态不支持申请开票",
  REFUND_IN_PROGRESS_BLOCKS_INVOICE: "订单存在处理中的退款，完成后方可申请或开具发票",
  INVOICE_AMOUNT_INVALID: "订单当前可开票金额无效（可能已全额退款）",
  INVOICE_PROFILE_DELETED: "所选发票抬头已删除，请重新选择或新增抬头",
  INVALID_INVOICE_TYPE: "请选择有效的发票类型（普通发票或专用发票）",
  INVALID_INVOICE_BUYER_KIND: "请选择有效的购买方类型（企业或个人）",
  SPECIAL_INVOICE_REQUIRES_ENTERPRISE: "增值税专用发票仅支持企业抬头申请",
  INVALID_TAX_ID: "纳税人识别号须为 15-20 位数字或字母",
  INVALID_INVOICE_EMAIL: "请填写有效的收票电子邮箱",
  SPECIAL_INVOICE_FIELDS_REQUIRED: "增值税专用发票须完整填写开户行、银行账号、注册地址和注册电话",
  INVALID_INVOICE_STATE: "当前发票记录状态不支持重新申请",
  INVOICE_ALREADY_ISSUED: "该订单发票已开具，无需重复申请",
  LOGISTICS_TRACKING_NOT_CONFIGURED: "当前环境暂未开通实时物流轨迹查询服务",
  PICKUP_HAS_NO_TRACKING: "到店自提批次不包含快递物流轨迹",
  DROPSHIP_PICKUP_NOT_SUPPORTED: "供应商代发商品不支持到店自提，请选择快递物流",
  TRACKING_CORRECTION_LIMIT_REACHED: "物流单号已达到更正次数上限",
};

const FIELD_NAMES = {
  LOGIN: "登录账号",
  PASSWORD: "密码",
  RECEIVER: "收货人",
  PHONE: "联系电话",
  ADDRESS: "地址或自提说明",
  PICKUP_POINT_ID: "自提门店",
  PICKUP_POINT_NAME: "自提门店名称",
  PICKUP_POINT_ADDRESS: "自提门店地址",
  PICKUP_POINT_PHONE: "自提门店电话",
  PICKUP_POINT_HOURS: "自提门店营业时间",
  REASON: "原因说明",
  MESSAGE: "留言内容",
  CARRIER: "物流公司",
  TRACKING_NO: "运单号",
  IDEMPOTENCY_KEY: "请求幂等键",
  INVOICE_TITLE: "发票抬头名称",
  TAX_ID: "纳税人识别号",
  BANK_NAME: "开户银行",
  BANK_ACCOUNT: "银行账号",
  REGISTER_ADDRESS: "企业注册地址",
  REGISTER_PHONE: "企业注册电话",
};

function byPattern(code) {
  if (!code || typeof code !== "string") return "";
  if (code.startsWith("INVALID_")) {
    const field = FIELD_NAMES[code.slice(8)];
    if (field) return "请正确填写" + field;
  }
  if (code.startsWith("MISSING_")) {
    const field = FIELD_NAMES[code.slice(8)];
    if (field) return "缺少必填项：" + field;
  }
  return "";
}

function byStatus(status) {
  if (status === 401) return MESSAGES.UNAUTHORIZED;
  if (status === 403) return MESSAGES.FORBIDDEN;
  if (status === 404) return MESSAGES.NOT_FOUND;
  if (status === 409) return "数据状态已变化，请刷新页面后重试";
  if (status === 413) return MESSAGES.REQUEST_TOO_LARGE;
  if (status === 429) return MESSAGES.RATE_LIMITED;
  if (status === 503) return "该服务能力尚未开通";
  if (status >= 500) return MESSAGES.INTERNAL_ERROR;
  return "操作未通过校验，请检查填写内容后重试";
}

function message(code, status) {
  return MESSAGES[code] || byPattern(code) || byStatus(status);
}

function fromResponse(status, body) {
  const value = body || {};
  const code = value.code || "HTTP_" + status;
  const error = new Error(message(value.code, status));
  error.code = code;
  error.status = status;
  error.requestId = value.requestId || "";
  error.ref = code + (error.requestId ? " · " + error.requestId : "");
  error.loginRequired = status === 401 && code !== "INVALID_CREDENTIALS";
  error.forbidden = status === 403;
  return error;
}

module.exports = { MESSAGES, message, fromResponse };
