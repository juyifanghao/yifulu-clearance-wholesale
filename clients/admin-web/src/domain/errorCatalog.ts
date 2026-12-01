export type ErrorSurface = "platform" | "merchant" | "buyer";
export type ApiErrorCategory =
  | "AUTH" | "FORBIDDEN" | "VALIDATION" | "CONFLICT" | "RATE_LIMIT"
  | "UNKNOWN_OUTCOME" | "NOT_FOUND" | "UNAVAILABLE" | "NETWORK" | "SERVER";

type Dictionary = Readonly<Record<string, string>>;

export const BASE_ERROR_MESSAGES: Readonly<Record<string, string>> = Object.freeze({
  ACCOUNT_DISABLED: "当前账号已被停用，请联系平台管理员",
  ACCOUNT_HAS_ACTIVE_OBLIGATIONS: "当前账号存在未完结的订单、售后退款或开票申请，完结后方可注销账号",
  ADMIN_CANNOT_BE_CHANGED_HERE: "系统管理员角色受保护，不可在此处变更",
  AFTERSALES_BLOCKS_HANDOVER: "当前订单存在处理中的售后申请，暂不可核销提货",
  AFTERSALES_BLOCKS_NEW_SHIPMENT: "订单正在处理售后服务中",
  AFTERSALES_CANNOT_WITHDRAW: "当前售后单进度已不可撤回",
  AFTERSALES_NOT_APPROVED: "售后单尚未审核通过，暂不可生成退款单",
  AFTERSALES_POOL_REQUIRED: "请选择退款对应的已签收或未签收商品",
  APPOINTMENT_ALREADY_REPLIED: "该看货预约已回复处理，请刷新查看最新状态",
  BANK_CHANNEL_DISABLED: "当前环境未启用银行转账核验通道",
  BANK_SELF_OPERATED_ONLY: "对公银行转账仅限易富路自营订单使用，第三方商家订单请使用在线支付",
  BELOW_MINIMUM: "采购数量未达到最低起批量，请增加数量后再试",
  CANNOT_REMOVE_RESERVED_STOCK: "核减后实物在库不能低于买家已锁定的待发数量",
  CATEGORY_NOT_ALLOWED: "所选经营类目未启用或不在允许范围内",
  CHANNEL_CLOSE_ADAPTER_REQUIRED: "微信支付订单由渠道自动关单核对，无需人工确认未付",
  CHECKOUT_CHANGED_REPREVIEW: "商品库存或价格刚刚更新，请确认最新金额后重新提交",
  CHECKOUT_QUOTE_EXPIRED: "结算锁价已超时，系统已自动刷新最新价格，请重新提交",
  CLEARANCE_CANNOT_REPLENISH: "清仓批次不支持补货增加库存",
  CLEARANCE_DIRECT_BUY_ONLY: "清仓商品仅支持立即订购，不可加入批发进货单",
  CONTENT_VERSION_CONFLICT: "商品信息刚刚已更新，请刷新列表重新核对后再审核",
  DELIVERY_NOT_SUPPORTED: "该商品暂不支持所选交付方式，请切换配送或自提",
  DISPATCH_NOT_SHIPPABLE: "该代发派单当前状态不支持继续录单发货",
  DISPUTE_WINDOW_EXPIRED: "已超过售后申诉有效期",
  DROPSHIP_PICKUP_NOT_SUPPORTED: "供应商代发商品不支持到店自提",
  DUPLICATE_ASSET: "同一批次内的物品明细不能重复",
  DUPLICATE_KEY: "请求正在处理或已提交，请勿重复操作",
  DUPLICATE_STATEMENT_ROW: "对账单中存在重复或范围重叠的渠道交易/退款流水号",
  EMPTY_REFUND: "请至少选择一项需要退款的商品并填写数量",
  EVIDENCE_REQUIRED: "请至少上传 1 张（最多 8 张）本人上传的商品实拍图",
  FILE_SIZE_LIMIT: "文件大小超过 2MB 限制，请压缩后重新上传",
  FIRST_TIER_MUST_START_AT_ONE: "基准批发价起订数量必须从 1 开始",
  FORBIDDEN: "当前账号没有执行该操作的权限",
  FREIGHT_ALREADY_REFUNDED: "该订单无待退运费或运费已退还",
  FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER: "仅整单未发货且全量退款时可退还运费",
  HISTORICAL_REFUND_CASE_REQUIRED: "请先选择要核实的原退款售后。",
  HISTORICAL_REFUND_EVIDENCE_REQUIRED: "请同时上传原退款回单和该包裹的承运凭证。",
  HISTORICAL_REFUND_QUANTITY_EXCEEDED: "本次数量超过剩余可核实件数，请刷新订单和包裹。",
  HISTORICAL_REFUND_SOURCE_REQUIRED: "本次数量涉及待核实的历史退款，请刷新后按可签收数量办理。",
  HISTORICAL_REFUND_TARGET_UNRESOLVED: "原售后的履约归属仍待核实，请联系运营。",
  HISTORICAL_SHIPMENT_REVIEW_REQUIRED: "该商品的历史退款包裹待运营核实",
  IDEMPOTENCY_CONFLICT: "检测到重复请求且内容不一致，请核对后重新提交",
  IMAGES_REQUIRED: "请至少上传 1 张（最多 8 张）清晰商品实拍图",
  INVALID_ADDRESS: "请填写详细的收货地址",
  INVALID_AFTERSALES_REASON: "请填写有效的售后原因说明",
  INVALID_AFTERSALES_STATE: "当前售后单状态不支持此操作，仅买家申诉后可由平台裁决",
  INVALID_APPOINTMENT_TIME: "预约看货时间无效或已过清仓截止期",
  INVALID_BANK_RECEIVED_TIME: "银行到账时间无效（不能早于订单创建时间，且不能晚于当前服务器时间）",
  INVALID_BANK_REFERENCE: "请填写有效的企业网银到账回单流水号（1-160 位字符）",
  INVALID_CART_BATCH: "批量加购商品明细有误或超出单次 100 款上限，请分批操作",
  INVALID_CART_MUTATION: "进货单商品数量变更指令无效，请刷新页面后重试",
  INVALID_CATEGORY_CODE: "类目编码须为大写字母开头，仅含大写字母、数字或下划线（2-40 位）",
  INVALID_CATEGORY_SCENE: "请至少选择一个适用板块（企业清仓或批发市场）",
  INVALID_CONFIRMATION: "请在确认框中输入大写 DELETE 后再执行账号注销",
  INVALID_CREDENTIALS: "账号或密码不正确，请核对后重试",
  INVALID_DELIVERY: "请至少选择一种交付方式（快递发货 / 到店自提）",
  INVALID_DISPUTE_REASON: "请填写有效的申诉说明",
  INVALID_FILE_ENCODING: "图片文件无法解析，请重新选择本地 PNG/JPG 图片",
  INVALID_INVOICE_BUYER_KIND: "请选择抬头类型（企业单位或个人）",
  INVALID_INVOICE_EMAIL: "请填写格式正确的收票电子邮箱",
  INVALID_INVOICE_TITLE: "请填写有效的发票抬头名称",
  INVALID_INVOICE_TYPE: "请选择发票类型（普通发票或增值税专用发票）",
  INVALID_LISTING_STATE: "当前商品审核状态已变更，请刷新后重试",
  INVALID_LOGIN: "登录名需为 3-80 位字母、数字或 _.-，且不能以 wx_ 开头",
  INVALID_MERCHANT_STATE: "当前商家状态不允许执行该操作，请刷新后核实最新状态",
  INVALID_MIXED_MINIMUM: "混批最低门槛必须大于 0",
  INVALID_MIXED_THRESHOLD: "请选择有效的混批门槛类型（按件数或按金额）",
  INVALID_OFFLINE_REFUND_REF: "请填写有效的线下打款银行流水或转账凭证编号（1-160 位字符）",
  INVALID_ORDER_ID: "请填写有效的关联订单编号",
  INVALID_PARENT_CATEGORY: "上级类目编码格式无效且不能指向自身",
  INVALID_PAYMENT_CHANNEL: "对账渠道无效，仅支持微信支付、银行转账或测试通道",
  INVALID_PHONE: "请填写有效的联系手机或固话号码",
  INVALID_PICKUP_CODE: "提货码核验未通过，请核对买家出示的 8 位提货码",
  INVALID_PLATFORM_ROLES: "仅支持授予审核员、财务核验员或客服专员角色",
  INVALID_PURCHASE_STEP: "采购数量需按加购倍数的整数倍增减",
  INVALID_QUOTE_STATE: "当前议价单状态不支持此操作",
  INVALID_RECEIVER: "请填写收货人或提货人姓名",
  INVALID_RECONCILIATION_WINDOW: "对账账期范围无效：请同时填写账期开始与结束时间，结束时间须晚于开始时间且跨度不超过 35 天",
  INVALID_REFUND_NO: "请填写有效的渠道退款单号（1-160 位字符）",
  INVALID_REFUND_TIME: "退款成功时间无效（正式环境银行退款必填，不能早于原收款时间且不能晚于当前服务器时间）",
  INVALID_SELLER_TYPE: "无效的卖家身份类型，请选择自营、源头工厂或认证商家",
  INVALID_SORT_ORDER: "排序值需在 0 到 100000 之间",
  INVALID_STATEMENT_ENTRY_TYPE: "对账明细流水类型无效，请选择收款、退款或汇总",
  INVALID_TAX_ID: "请填写 15~20 位纳税人识别号（统一社会信用代码）",
  INVALID_TRACKING: "请填写有效的退货运单号",
  INVALID_TRADE_NO: "请填写有效的渠道交易流水号（1-160 位字符）",
  INVOICE_ALREADY_EXISTS: "该订单已存在有效开票记录，不可重复提交",
  INVOICE_AMOUNT_INVALID: "订单当前可开票金额无效（可能已全额退款）",
  INVOICE_AMOUNT_STALE: "订单可开票金额已因退款发生变化，请驳回后由买家重新发起申请",
  INVOICE_NOT_RED_FLUSH_REQUIRED: "当前发票记录无需红冲或已完成红冲登记",
  INVOICE_NOT_REQUESTED: "当前开票记录不处于待开票状态，请刷新核实",
  INVOICE_PROFILE_DELETED: "所选开票抬头已删除",
  INVOICE_SELF_OPERATED_ONLY: "仅平台自营订单支持在系统内申请开票",
  LAST_ADMIN_CANNOT_BE_REMOVED: "平台必须至少保留一名有效系统管理员，不可解绑最后一名管理员",
  LEGACY_FULFILLMENT_REVIEW_REQUIRED: "此清仓订单需人工核实库存，暂不能交付",
  LEGACY_STOCK_REVIEW_REQUIRED: "此清仓批次正在盘点，暂停售卖",
  LISTING_EXPIRED: "截止有效期必须晚于当前时间",
  LOGIN_ALREADY_EXISTS: "该登录名已被注册，请直接登录或更换登录名",
  LOGISTICS_TRACKING_NOT_CONFIGURED: "当前环境尚未配置外部物流轨迹查询服务",
  LOT_ALREADY_SOLD: "整批打包清仓批次已售出，不可再次修改",
  MAKER_CHECKER_REQUIRED: "不能核验本人、所属商家或本人发起的收付款与退款单据，须由另一位独立财务复核处理",
  MERCHANT_NOT_ACTIVE: "所属商家当前未处于正常经营状态",
  MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE: "当前账号关联了经营中的店铺或代发供应商，请先由管理员解绑后再注销",
  MISSING_AFTERSALES_REASON: "请填写申请退款或售后的具体原因",
  MISSING_CARRIER: "请填写退货快递承运公司",
  MISSING_DISPUTE_REASON: "请填写申请平台客服介入的补充说明",
  MISSING_TRACKING: "请填写退货快递运单号",
  MIXED_FULFILLMENT_OWNER_IN_SHIPMENT: "同一包裹不能混装不同履约主体（公司仓与代发供应商）的商品",
  MIXED_GROUP_MISMATCH: "所选混批规则组不属于当前店铺",
  MIXED_THRESHOLD_NOT_MET: "尚未达到该店铺同店混批门槛，请继续凑单",
  MIXED_UNIT_MISMATCH: "按件数混批的商品计价单位必须一致",
  NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS: "该议价商品存在进行中的售后单，请待当前售后办结或撤回后再发起新申请",
  NOT_BANK_PAYMENT: "该收款单不是银行对公转账渠道，无法按银行转账入账核验",
  NOT_FOUND: "未找到对应商品或单据，可能已下架或变更",
  NOT_WECHAT_PAYMENT: "原收款单不是已入账的微信支付订单",
  NO_FROZEN_CLEARANCE_ALLOWANCE: "该库存已没有待核实的旧返仓额度。",
  ONE_CLEARANCE_LOT_PER_ORDER: "清仓批次需按单批独立下单结算",
  ONE_MERCHANT_PER_ORDER: "单笔订单仅限结算同一家店铺的商品，请分店铺提交",
  ONE_SCENE_PER_ORDER: "批发商品与清仓商品需分开提交订单",
  ORDER_ALREADY_PAID: "该订单已完成支付，无需重复付款",
  ORDER_NOT_CANCELLABLE: "当前订单状态已不可取消",
  ORDER_NOT_CLOSING: "当前订单未处于待核实关单状态，请刷新查看最新状态",
  ORDER_NOT_PAID: "订单尚未完成支付，暂不可执行此操作",
  ORDER_NOT_PAYABLE: "当前订单状态不支持发起或登记该收款操作",
  ORDER_NOT_PAYMENT_EXCEPTION: "当前订单未处于异常收款状态，请刷新后核实",
  OUT_OF_STOCK: "当前商品可售现货不足，请调低数量或刷新库存",
  PARENT_CATEGORY_NOT_FOUND: "所填上级类目不存在或尚未启用",
  PASSWORD_TOO_SHORT: "密码长度至少需要 12 位字符",
  PAYMENT_ALREADY_CONFIRMED: "该收款单已确认到账，不可再驳回凭证或重复确认",
  PAYMENT_FACT_MISMATCH: "付款金额或收款账户引用与原支付单不一致",
  PAYMENT_NOT_CONFIRMED: "关联收款单尚未确认入账，无法登记异常退款",
  PAYMENT_ORDER_MISMATCH: "收款单与关联订单不匹配，请刷新后重试",
  PICKUP_ALREADY_USED_OR_UNAVAILABLE: "该自提单已核销完成或当前不可核销",
  PICKUP_CODE_EXPIRED: "自提有效期已过，当前提货码已失效",
  PICKUP_CODE_UNAVAILABLE: "此包裹当前无法取码，请刷新提货状态",
  PICKUP_HAS_NO_TRACKING: "门店自提订单凭自提码当面交接，无需快递运单",
  PICKUP_NO_TRACKING: "到店自提单不支持填写快递物流单号",
  PICKUP_POINT_DISABLED: "所选自提门店暂停服务，请切换其他自提门店",
  PICKUP_POINT_MERCHANT_MISMATCH: "自提门店与商品所属店铺不匹配",
  PICKUP_POINT_NOT_FOUND: "所选自提门店不存在或已下线，请重新选择",
  PICKUP_POINT_REQUIRED: "请选择一家到店自提直营门店",
  PIECE_REQUIRES_HOMOGENEOUS_ASSET: "按件销售仅支持单品，多件组合请选择整批打包",
  PRESET_ROLE_IMMUTABLE: "系统预设角色受保护，不可修改权限或停用",
  PRICE_MUST_BE_POSITIVE: "商品价格必须大于 0",
  PRIVILEGE_ESCALATION_FORBIDDEN: "不可授予、修改或撤销超出本人权限范围的角色权限",
  QUOTE_BELOW_MIN_UNIT_PRICE: "议价总金额折算单价不能低于 0.01 元",
  RATE_LIMITED: "请求过于频繁，请稍后再试",
  RED_FLUSH_INVOICE_NO_DUPLICATE: "红字发票号码不能与原蓝字发票号码相同",
  REFUND_ALREADY_CONFIRMED: "该退款单已完成确认",
  REFUND_AMOUNT_EXCEEDED: "申请退款金额超出订单剩余可退额度",
  REFUND_APPROVAL_REQUIRED: "微信退款须经独立财务审批授权后方可执行",
  REFUND_CANCEL_STATE_CONFLICT: "当前退款单状态不支持取消（仅待执行或微信已确认关闭的零出金退款可取消）",
  REFUND_CHANNEL_ADAPTER_REQUIRED: "微信支付退款请通过微信/模拟退款通道执行，不可手工确认",
  REFUND_FACT_MISMATCH: "退款核验金额与退款申请单金额不一致",
  REFUND_IN_PROGRESS_BLOCKS_INVOICE: "订单存在处理中的退款，完成后方可开具发票",
  REFUND_NOT_ABNORMAL: "当前退款单未处于微信异常状态，无需执行线下退款收口",
  REFUND_NOT_REQUESTED: "当前退款单已提交执行或已完结，无需重复发起",
  REFUND_QUANTITY_EXCEEDED: "申请数量超出当前订单剩余可退数量",
  REFUND_SHIPMENT_REQUIRED: "请选择本次退款对应的在途包裹",
  RESERVATION_NOT_ACTIVE: "订单库存锁定已释放或已变更，请刷新后核实",
  RESERVED_LOGIN: "该账号名为系统保留名称，请更换其他用户名注册",
  RESERVED_LOT_CANNOT_CHANGE: "当前清仓批次存在买家待发锁定库存，暂不可修改",
  RETURN_QUANTITY_EXCEEDS_RECEIPT: "申请退货数量不能超过已签收的商品数量",
  ROLE_CODE_CONFLICT: "该角色编码在当前作用域下已存在",
  ROLE_DISABLED: "目标角色已停用，无法新增启用绑定",
  ROLE_SCOPE_MISMATCH: "角色作用域与绑定目标不匹配",
  SCENE_NOT_ENABLED: "当前板块暂未开放交易",
  SECOND_PAYMENT_NEEDS_RECONCILIATION: "该订单已存在不同流水号的入账记录，请通过渠道对账与异常冲正流程核实",
  SELF_APPROVAL_FORBIDDEN: "不能审核或操作本人及所属商家，请由其他审核员处理",
  SELF_ARBITRATION_FORBIDDEN: "不能裁决本人或所属商家的售后纠纷，请由其他客服处理",
  SELF_DISABLE_FORBIDDEN: "不能停用当前正在登录的管理员账号",
  SELF_ROLE_BINDING_FORBIDDEN: "非店主不可变更自身角色绑定",
  SELLER_TYPE_NOT_ENABLED: "当前卖家类型暂未开放交易",
  SELLER_TYPE_UNCHANGED: "所选卖家类型与当前类型一致，无需重复变更",
  SHIPMENT_ALREADY_RECEIVED: "买家已确认收货，不能再修改物流单号",
  SHIPMENT_TRACKING_LOCKED: "当前包裹已签收或状态锁定，不可修改物流单号",
  SHIP_EXCEEDS_DISPATCH: "本次发货数量超出待发剩余数量",
  SPECIAL_INVOICE_FIELDS_REQUIRED: "申请专用发票需完整填写开户行、银行账号、注册地址及注册电话",
  SPECIAL_INVOICE_REQUIRES_ENTERPRISE: "增值税专用发票仅支持企业单位抬头",
  STATEMENT_AMOUNT_INVALID: "对账单明细金额有误：收款行请填写大于 0 的实收金额，退款行请填写大于 0 的已退金额",
  STATEMENT_CHANNEL_MISMATCH: "对账单明细行的渠道与当前批次筛选渠道不一致",
  STATEMENT_PAYEE_MISMATCH: "对账单明细行的收款账户与当前批次筛选账户不一致",
  STATEMENT_ROW_LIMIT: "单次导入对账明细不能超过 5,000 行，请按日或分渠道拆批核对",
  STATEMENT_ROW_OUT_OF_WINDOW: "对账单明细的发生时间超出所选账期窗口范围",
  STOCK_LIMIT: "库存总量不能超过 1,000,000",
  SUPPLIER_DISABLED: "该代发供应商已停用，无法执行当前操作",
  SUPPLIER_MERCHANT_MISMATCH: "所选代发供应商不属于当前店铺",
  SUPPLIER_NOT_ACTIVE: "所选代发供应商已停用，请先启用或更换其他供应商",
  SUPPLIER_NOT_FOUND: "所选代发供应商不存在，请刷新后重新选择",
  SUSPEND_BEFORE_REVISION: "在售商品请先下架后再保存资料修改",
  TEST_CHANNEL_DISABLED: "当前环境未启用 TEST 演示支付通道",
  TIERS_NOT_STRICTLY_INCREASING: "阶梯起订数量必须严格递增",
  TIER_PRICE_INCREASE: "阶梯单价不能高于前一档",
  TOO_MANY_SPECS: "规格参数最多支持添加 10 项",
  TRACKING_CORRECTION_LIMIT_REACHED: "该包裹已更正过一次物流单号，不可再次修改",
  TRACKING_UNCHANGED: "新物流单号或快递公司与原记录一致，无需重复修改",
  UNAUTHORIZED: "登录会话已失效，请重新登录后继续操作",
  UNIQUE_CLAIM_CONFLICT: "当前账号已提交过商家入驻申请，不可重复申请",
  UNSUPPORTED_FILE_TYPE: "不支持的文件格式，发票请上传标准 PDF 文件",
  VERSION_CONFLICT: "商品或单据刚刚已更新，请刷新列表后重新提交",
  VOUCHER_ALREADY_REVIEWED: "该银行转账凭证已核验，请刷新查看最新状态",
  VOUCHER_REVIEW_REQUIRED: "买家已提交银行转账水单凭证，请直接点击「核验水单」审核处理",
  WAREHOUSE_SUPPLIER_NOT_ALLOWED: "自有仓现货模式无需绑定代发供应商",
  WAYBILL_OUTCOME_UNKNOWN: "本次面单可能已签发，请联系物流运营核对原申请。",
  WECHAT_PAY_NOT_CONFIGURED: "当前环境或商家未配置微信支付/模拟退款通道",
  WECHAT_REFUND_ABNORMAL: "微信原路退款返回终态异常，请点击「登记线下退款收口」提交线下打款凭证",
  WECHAT_REFUND_AMOUNT_EXCEEDED: "退款金额超出原支付单可退余额",
  WECHAT_SHIPPING_NOT_CONFIGURED: "当前环境尚未配置微信发货信息上传通道，暂无法执行同步重试",
  WECHAT_SHIPPING_NOT_RETRYABLE: "当前同步记录状态不支持重试",
  WRONG_EVIDENCE_PURPOSE: "上传的凭证用途不匹配，请重新上传电子发票 PDF",
  ZERO_ADJUSTMENT: "库存调整数量不能为 0",
});

export const SURFACE_ERROR_OVERRIDES: Readonly<Record<ErrorSurface, Dictionary>> = Object.freeze({
  platform: Object.freeze({}),
  merchant: Object.freeze({
    AFTERSALES_NOT_APPROVED: "售后单审核通过或验货完成后方可发起退款",
    CATEGORY_NOT_ALLOWED: "所选分类不在当前店铺已核准的经营范围内",
    DROPSHIP_PICKUP_NOT_SUPPORTED: "厂家一件代发商品仅支持快递发货，不支持到店自提",
    FILE_SIZE_LIMIT: "单张图片大小需在 2MB 以内且文件不能为空",
    FORBIDDEN: "当前岗位没有执行该操作的权限",
    INVALID_AFTERSALES_STATE: "售后单状态已更新，请刷新后查看最新进度",
    INVALID_LISTING_STATE: "当前商品状态已变更，请刷新列表后重试",
    MAKER_CHECKER_REQUIRED: "需由独立平台财务人员核验确认",
    MERCHANT_NOT_ACTIVE: "当前店铺未处于营业状态，暂不可执行该操作",
    PAYMENT_NOT_CONFIRMED: "关联订单尚未确认付款到账，无法发起退款",
    PRESET_ROLE_IMMUTABLE: "店铺预设角色受保护，不可修改权限或停用",
    PRIVILEGE_ESCALATION_FORBIDDEN: "不可授予、修改或撤销超出本人权限范围的店铺权限",
    RATE_LIMITED: "核销尝试过于频繁，请 5 分钟后再试",
    SELF_APPROVAL_FORBIDDEN: "不能审核本人或所属店铺记录，请由平台审核员处理",
    SELF_ROLE_BINDING_FORBIDDEN: "非店主不可自行变更本人的角色绑定",
    TRACKING_CORRECTION_LIMIT_REACHED: "每个包裹最多仅可更正一次物流单号",
    UNIQUE_CLAIM_CONFLICT: "店内规格货号已被占用，请更换货号后重试",
    UNSUPPORTED_FILE_TYPE: "仅支持 PNG 或 JPG 格式图片文件",
    WAYBILL_OUTCOME_UNKNOWN: "渠道取号结果待核实，请联系物流运营查询本次申请后再处理",
  }),
  buyer: Object.freeze({
    ACCOUNT_HAS_ACTIVE_OBLIGATIONS: "当前账号存在未完结的订单、售后退款或开票申请，请全部完结后再申请注销",
    AFTERSALES_BLOCKS_HANDOVER: "订单售后处理中，暂不能提货",
    APPOINTMENT_ALREADY_REPLIED: "商家已回复该看货预约，可在预约记录查看",
    BANK_CHANNEL_DISABLED: "当前环境尚未开启对公转账通道",
    CATEGORY_NOT_ALLOWED: "该商品类目当前暂未开放交易",
    CONTENT_VERSION_CONFLICT: "商品信息已更新，请刷新页面后重试",
    EVIDENCE_REQUIRED: "请上传清晰的现场问题实拍照片（最多 8 张）",
    FORBIDDEN: "当前账号暂无执行该操作的权限",
    IDEMPOTENCY_CONFLICT: "操作提交冲突，请刷新后重试",
    INVALID_AFTERSALES_STATE: "当前售后单状态不支持该操作",
    INVALID_APPOINTMENT_TIME: "预约看货时间需晚于当前时间且在清仓截止日期之前",
    INVALID_CONFIRMATION: "请在确认框中输入大写 DELETE 后再确认注销账号",
    INVALID_DELIVERY: "请完善收货或门店自提信息",
    INVALID_LOGIN: "用户名需为 3~80 位字母、数字或下划线",
    INVOICE_ALREADY_EXISTS: "该订单已存在有效开票记录，请刷新查看最新状态",
    INVOICE_AMOUNT_INVALID: "当前订单无可开票金额",
    INVOICE_SELF_OPERATED_ONLY: "仅易富路自营订单支持在线申请电子发票，商家订单请联系店铺开具",
    LAST_ADMIN_CANNOT_BE_REMOVED: "平台至少须保留一名有效管理员账号，无法直接注销",
    LEGACY_FULFILLMENT_REVIEW_REQUIRED: "此清仓订单正在人工核实库存，暂不能交付",
    LISTING_EXPIRED: "该清仓批次已超过截止时间，暂不可下单",
    LOGIN_ALREADY_EXISTS: "该账号已被注册，请直接登录或更换用户名",
    LOGISTICS_TRACKING_NOT_CONFIGURED: "包裹已由快递承运发出，请凭运单号核查配送进度",
    MERCHANT_NOT_ACTIVE: "该店铺当前暂停接单，请选购其他店铺好货",
    ORDER_NOT_PAYABLE: "该订单当前状态无需重复付款",
    PASSWORD_TOO_SHORT: "为了账号安全，密码长度至少需要 12 位",
    PAYMENT_ALREADY_CONFIRMED: "该笔款项已确认到账",
    RATE_LIMITED: "操作过于频繁，请稍候几秒再试",
    RED_FLUSH_INVOICE_NO_DUPLICATE: "红冲发票号码不能与原蓝字发票号码重复",
    REFUND_IN_PROGRESS_BLOCKS_INVOICE: "订单存在处理中的退款单，待退款完结后即可申请开票",
    SUPPLIER_DISABLED: "该商品供货渠道暂停服务，暂不可购买",
    UNAUTHORIZED: "请先登录账号后再继续操作",
    UNIQUE_CLAIM_CONFLICT: "您已提交过相关申请，请勿重复提交",
    VERSION_CONFLICT: "数据刚刚更新，已自动同步最新状态，请重试",
    WECHAT_PAY_NOT_CONFIGURED: "当前环境尚未开启微信支付收款通道",
    WRONG_EVIDENCE_PURPOSE: "上传凭证用途不匹配，请重新选择图片上传",
  }),
});

export function buildSurfaceErrorDictionary(surface: ErrorSurface): Dictionary {
  return Object.freeze(Object.assign(Object.create(null), BASE_ERROR_MESSAGES, SURFACE_ERROR_OVERRIDES[surface]));
}

export function resolveErrorMessage(code: string | undefined, surface: ErrorSurface): string | undefined {
  const key = typeof code === "string" ? code.trim() : "";
  if (!key || !Object.hasOwn(BASE_ERROR_MESSAGES, key)) return undefined;
  return SURFACE_ERROR_OVERRIDES[surface][key] ?? BASE_ERROR_MESSAGES[key];
}

// Specific business codes take precedence over naming conventions and HTTP status.
const exceptionalCategories: Readonly<Record<string, ApiErrorCategory>> = Object.freeze({
  INVALID_RESPONSE: "SERVER",
  UNAUTHORIZED: "AUTH",
  INVALID_CREDENTIALS: "AUTH",
  LOGIN_REQUIRED: "AUTH",
  SESSION_EXPIRED: "AUTH",
  TOKEN_EXPIRED: "AUTH",
  ACCOUNT_DISABLED: "FORBIDDEN",
  MERCHANT_NOT_ACTIVE: "FORBIDDEN",
  SUPPLIER_DISABLED: "FORBIDDEN",
  SUPPLIER_NOT_ACTIVE: "FORBIDDEN",
  ROLE_DISABLED: "FORBIDDEN",
  MAKER_CHECKER_REQUIRED: "FORBIDDEN",
  PRESET_ROLE_IMMUTABLE: "FORBIDDEN",
  LAST_ADMIN_CANNOT_BE_REMOVED: "FORBIDDEN",
  ADMIN_CANNOT_BE_CHANGED_HERE: "FORBIDDEN",
  MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE: "FORBIDDEN",
  RATE_LIMITED: "RATE_LIMIT",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  REFUND_APPROVAL_REQUIRED: "CONFLICT",
  HISTORICAL_REFUND_SOURCE_REQUIRED: "CONFLICT",
  NETWORK_ERROR: "NETWORK",
  ERR_NETWORK: "NETWORK",
  OUT_OF_STOCK: "CONFLICT",
  INVOICE_AMOUNT_STALE: "CONFLICT",
  INVOICE_PROFILE_DELETED: "CONFLICT",
  ORDER_NOT_PAYMENT_EXCEPTION: "CONFLICT",
  ACCOUNT_HAS_ACTIVE_OBLIGATIONS: "CONFLICT",
  SELLER_TYPE_UNCHANGED: "CONFLICT",
  TRACKING_UNCHANGED: "CONFLICT",
  WECHAT_SHIPPING_NOT_RETRYABLE: "CONFLICT",
  WECHAT_REFUND_ABNORMAL: "CONFLICT",
  SECOND_PAYMENT_NEEDS_RECONCILIATION: "CONFLICT",
  NO_FROZEN_CLEARANCE_ALLOWANCE: "CONFLICT",
  CHECKOUT_CHANGED_REPREVIEW: "CONFLICT",
  CANNOT_REMOVE_RESERVED_STOCK: "CONFLICT",
  RESERVED_LOT_CANNOT_CHANGE: "CONFLICT",
  CLEARANCE_CANNOT_REPLENISH: "CONFLICT",
  SUSPEND_BEFORE_REVISION: "CONFLICT",
  AFTERSALES_CANNOT_WITHDRAW: "CONFLICT",
  HISTORICAL_REFUND_TARGET_UNRESOLVED: "CONFLICT",
  TRACKING_CORRECTION_LIMIT_REACHED: "CONFLICT",
  PICKUP_CODE_UNAVAILABLE: "UNAVAILABLE",
});

export function classifyErrorCode(code?: string, status?: number): ApiErrorCategory {
  const normalized = typeof code === "string" ? code.trim().toUpperCase() : "";
  if (Object.hasOwn(exceptionalCategories, normalized)) return exceptionalCategories[normalized];
  if (/_OUTCOME_UNKNOWN$|_UNKNOWN_OUTCOME$/.test(normalized)) return "UNKNOWN_OUTCOME";

  if (status === 0) return "NETWORK";
  if (status === 401) return "AUTH";
  if (status === 429) return "RATE_LIMIT";

  if (normalized) {
    if (/(^|_)FORBIDDEN$|(^|_)PERMISSION_DENIED$/.test(normalized)) return "FORBIDDEN";
    if (/(^|_)NOT_FOUND$/.test(normalized)) return "NOT_FOUND";
    if (/^DUPLICATE_|_ALREADY_|_BLOCKS_/.test(normalized) ||
        /_(REVIEW_REQUIRED|CONFLICT|STATE|IN_PROGRESS|LOCKED|EXPIRED|NOT_ACTIVE|NOT_PAYABLE|NOT_PAID|NOT_REQUESTED|NOT_APPROVED|NOT_CLOSING|NOT_ABNORMAL|NOT_CONFIRMED|NOT_SHIPPABLE|NOT_CANCELLABLE|NOT_RED_FLUSH_REQUIRED)$/.test(normalized)) return "CONFLICT";
    if (/_(NOT_CONFIGURED|DISABLED|NOT_ENABLED|ADAPTER_REQUIRED)$/.test(normalized)) return "UNAVAILABLE";
    if (/^(INVALID_|MISSING_|EMPTY_|ZERO_|TOO_MANY_|BELOW_MINIMUM$)/.test(normalized) ||
        /_(EXCEEDED|MISMATCH|LIMIT|ONLY|NOT_SUPPORTED|NOT_ALLOWED|REQUIRED)$/.test(normalized) ||
        Object.hasOwn(BASE_ERROR_MESSAGES, normalized)) return "VALIDATION";
  }
  switch (status) {
    case 400:
    case 422: return "VALIDATION";
    case 403: return "FORBIDDEN";
    case 404: return "NOT_FOUND";
    case 409: return "CONFLICT";
    case 503: return "UNAVAILABLE";
    default: return "SERVER";
  }
}

interface FormatOptions {
  rejectRawUpperCode?: boolean;
  rateLimitFallback?: boolean;
}

function friendlyMessage(code: string | undefined, status: number | undefined, surface: ErrorSurface,
  rateLimitFallback = surface === "merchant"): string | undefined {
  return resolveErrorMessage(code, surface) ??
    (rateLimitFallback && status === 429 ? resolveErrorMessage("RATE_LIMITED", surface) : undefined);
}

export function resolveHttpErrorMessage({
  code, status, rawMessage, surface, rejectRawUpperCode = surface === "buyer",
  rateLimitFallback, defaultMessage,
}: FormatOptions & {
  code?: string; status: number; rawMessage?: string; surface: ErrorSurface; defaultMessage?: string;
}): string {
  const trimmedCode = typeof code === "string" ? code.trim() : "";
  const trimmedRaw = typeof rawMessage === "string" ? rawMessage.trim() : "";
  const friendly = friendlyMessage(trimmedCode, status, surface, rateLimitFallback)
    ?? resolveErrorMessage(trimmedRaw, surface);
  if (friendly) return friendly;
  if (trimmedRaw && !(rejectRawUpperCode && /^[A-Z0-9_]+$/.test(trimmedRaw))) return trimmedRaw;
  if (!rejectRawUpperCode && trimmedCode) return trimmedCode;
  return defaultMessage ?? (surface === "buyer" ? `请求未能完成（状态 ${status}）` : `请求失败（${status}）`);
}

export function formatSurfaceError(cause: unknown, surface: ErrorSurface, fallback: string,
  { rejectRawUpperCode = surface === "buyer", rateLimitFallback }: FormatOptions = {}): string {
  if (!cause || typeof cause !== "object") return fallback;
  const { code, status, message } = cause as { code?: string; status?: number; message?: unknown };
  const friendly = friendlyMessage(code, status, surface, rateLimitFallback);
  if (friendly) return friendly;
  if (typeof message !== "string" || !message.trim()) return fallback;
  const raw = surface === "buyer" ? message.trim() : message;
  return resolveErrorMessage(raw, surface) ??
    (rejectRawUpperCode && /^[A-Z0-9_]{3,}$/.test(raw) ? fallback : raw);
}
