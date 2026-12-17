import type {
  Merchant,
  Product,
  WechatShippingSyncItem,
  WechatShippingSyncState,
} from "../types";

export const productStatusLabel: Record<Product["status"], string> = {
  PUBLISHED: "已上架",
  PENDING_REVIEW: "待审核",
  REJECTED: "需修改",
  SUSPENDED: "已下架",
  ARCHIVED: "已归档",
};

export const PAYMENT_STATE_LABEL: Record<string, string> = {
  PAID: "已支付",
  PENDING: "待支付",
  UNPAID: "待支付",
  REFUNDED: "已全额退款",
  PARTIAL_REFUNDED: "部分退款",
  CAPTURED_EXCEPTION: "异常待退回",
  REFUNDED_EXCEPTION: "异常已退回",
  CLOSING: "关闭核对中",
  PAYMENT_EXCEPTION: "付款异常",
  CLOSED: "已关闭",
};

export const ORDER_RAW_STATE_LABEL: Record<string, string> = {
  AWAITING_FREIGHT_QUOTE: "待核定运费",
  AWAITING_FREIGHT_CONFIRM: "待确认运费",
  PENDING_PAYMENT: "待付款",
  ACTIVE: "履约进行中",
  COMPLETED: "已完成",
  CANCELLED: "已取消关闭",
  CLOSED: "已关闭",
  CLOSING: "关闭核对中",
  PAYMENT_EXCEPTION: "付款异常",
};

export const FREIGHT_MODE_LABEL: Record<string, string> = {
  FIXED: "固定运费",
  FREE: "卖家包邮",
  PER_UNIT: "按件阶梯运费",
  BY_WEIGHT: "按重阶梯运费",
  FREIGHT_COLLECT: "专线运费到付",
  NEGOTIATED_FREIGHT: "大宗协商运费",
  PICKUP_FREE: "门店自提免运费",
  MIXED: "组合运费",
};

export const PURCHASE_PURPOSE_LABEL: Record<string, string> = {
  PERSONAL_USE: "个人自用",
  STORE_RESTOCK: "个体门店进货",
  ENTERPRISE_PROCUREMENT: "企业采购",
};

export const AFTERSALES_RAW_LABEL: Record<string, string> = {
  APPLIED: "待初审",
  COUNTER_OFFERED: "待买家确认还价",
  REJECTED: "已驳回",
  DISPUTED: "争议待裁决",
  RETURN_REQUIRED: "待买家寄回",
  RETURN_IN_TRANSIT: "退货运输中",
  APPROVED: "待生成退款单",
  REFUNDING: "退款执行中",
  REFUNDED: "已退款完结",
  CLOSED: "已关闭",
};

export const AFTERSALES_RESOLUTION_MODE_LABEL: Record<string, string> = {
  QUANTITY_REFUND: "按数量退货/退款",
  NEGOTIATED_COMPENSATION: "协商折价赔偿（不退货）",
  PARTIAL_ASSET_RETURN: "部分子资产退回赔付",
};

export const ACTOR_ROLE_LABEL: Record<string, string> = {
  BUYER: "采购买家",
  MERCHANT: "商家客服",
  PLATFORM: "平台仲裁",
  FINANCE: "平台财务",
  SYSTEM: "系统",
};

export const ROLE_CODE_LABEL: Record<string, string> = {
  ADMIN: "系统管理员",
  REVIEWER: "商品与准入审核员",
  FINANCE: "财务核验员",
  SUPPORT: "售后与客服专员",
  OWNER: "店铺主账号",
  CATALOG: "商品与报价专员",
  FULFILLMENT: "仓储履约专员",
  AFTERSALES: "售后服务专员",
};

export const MERCHANT_STATUS_LABEL: Record<Merchant["status"], string> = {
  ACTIVE: "营业中",
  PENDING: "待审核",
  SUSPENDED: "已暂停",
  REJECTED: "已驳回",
};

export const merchantStatusLabel = (status: Merchant["status"]): string =>
  MERCHANT_STATUS_LABEL[status] ?? "已驳回";

export const INVOICE_STATE_LABEL: Record<string, string> = {
  REQUESTED: "待开票",
  ISSUED: "已开票",
  REJECTED: "已驳回",
  RED_FLUSH_REQUIRED: "待红冲",
  RED_FLUSH_PENDING: "待红冲",
  RED_FLUSH_PENDING_VERIFICATION: "红冲金额待核",
  RED_FLUSHED: "已红冲",
};

export const isInvoiceRedFlushRequired = (state?: string | null): boolean =>
  state === "RED_FLUSH_REQUIRED" || state === "RED_FLUSH_PENDING" || state === "RED_FLUSH_PENDING_VERIFICATION";

export const WECHAT_SHIPPING_SYNC_STATE_LABEL: Record<
  WechatShippingSyncState,
  string
> = {
  PENDING: "待同步",
  SYNCED: "已同步",
  SKIPPED_NON_WECHAT: "非微信支付跳过",
  SKIPPED_NOT_CONFIGURED: "未配置通道跳过",
  FAILED: "同步失败",
  DEAD: "重试耗尽",
};

const shortTail = (raw: string, len = 6): string => {
  const clean = raw
    .replace(
      /^(mch_payee_|payee_|pay_ord_|refund_ord_|ord_|pay_|refund_|mer_|usr_|lst_|lot_|off_|quo_|as_|disp_|ship_|sup_|inv_|wxs_|recon_|role_|rb_|file_|SIMULATED_TX_|SIMULATED_REFUND_)/i,
      "",
    )
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase();
  return (clean || raw).slice(-len);
};

export const formatPayeeAccount = (payeeRef?: string | null): string => {
  if (!payeeRef) return "默认企业结算户";
  if (payeeRef.includes("yifulu-self")) return "易富路自营结算户";
  if (payeeRef.includes("jinggong-factory")) return "精工五金工厂结算户";
  if (payeeRef.includes("huanan-merchant")) return "华南百货商行结算户";
  if (/^(mch_|payee_)/i.test(payeeRef)) {
    return `企业结算户 #${shortTail(payeeRef, 6)}`;
  }
  return payeeRef;
};

export const humanizeMerchantReason = (reason?: string | null): string => {
  if (!reason || !reason.trim()) return "";
  return reason
    .trim()
    .replace(/\bSELF_OPERATED\b/g, "平台自营")
    .replace(/\bFACTORY\b/g, "源头工厂")
    .replace(/\bMERCHANT\b/g, "认证商家")
    .replace(/核验资质通过，核定卖家类型为\s*/g, "资质核验通过 · 核定为");
};

export const paymentChannelDisplay = (
  channel?: string,
  wechatPaySimulator?: boolean,
): string => {
  if (!channel || channel === "UNKNOWN") return "渠道核实中";
  if (channel === "WECHAT") {
    return wechatPaySimulator ? "模拟微信支付（演示）" : "微信支付";
  }
  if (channel === "TEST") return "测试收款通道（演示）";
  if (channel === "BANK") return "银行对公转账";
  return channel;
};

export const financePaymentStateDisplay = (state: string): string =>
  state === "SUCCEEDED"
    ? "已到账"
    : state === "PENDING"
      ? "待核验"
      : state === "CLOSED"
        ? "已关闭"
        : state;

export const financeRefundStateDisplay = (state: string): string =>
  state === "SUCCEEDED"
    ? "已退款"
    : state === "REQUESTED"
      ? "待执行"
      : state === "EXECUTING"
        ? "退款执行中"
        : state === "UNKNOWN"
          ? "待查证重试"
          : state === "ABNORMAL"
            ? "微信异常(待线下收口)"
            : state === "CANCELLED"
              ? "已取消"
              : state;

export { parseShanghaiInputTime, formatShanghaiDateTime } from "../domain/dateTime";

export const humanizeReconciliationMismatch = (raw: string): {
  tag: string;
  tone: "red" | "orange";
  detail: string;
} => {
  const trimmed = raw.trim();
  if (trimmed.startsWith("EXTERNAL_MISSING:")) {
    const id = trimmed.slice("EXTERNAL_MISSING:".length);
    return {
      tag: "外部账单缺失",
      tone: "orange",
      detail: `本地收款单 #${shortTail(id, 8)} 已确认入账，但未出现在渠道对账单中`,
    };
  }
  if (trimmed.startsWith("AMOUNT_MISMATCH:")) {
    const id = trimmed.slice("AMOUNT_MISMATCH:".length);
    return {
      tag: "金额不符",
      tone: "red",
      detail: `收款单 #${shortTail(id, 8)} 的实收或已退金额与外部渠道对账单不一致`,
    };
  }
  if (trimmed.startsWith("PAYMENT_EXCEPTION:")) {
    const id = trimmed.slice("PAYMENT_EXCEPTION:".length);
    return {
      tag: "付款异常",
      tone: "red",
      detail: `关联订单 #${shortTail(id, 8)} 处于异常收款状态，需跟进原路退回`,
    };
  }
  if (trimmed.startsWith("UNKNOWN_EXTERNAL:")) {
    const ref = trimmed.slice("UNKNOWN_EXTERNAL:".length);
    return {
      tag: "渠道多出流水",
      tone: "orange",
      detail: `外部流水号 ${ref} 在本地未匹配到对应的已到账收款记录`,
    };
  }
  if (trimmed.startsWith("EXTERNAL_REFUND_MISSING:")) {
    const id = trimmed.slice("EXTERNAL_REFUND_MISSING:".length);
    return {
      tag: "外部退款缺失",
      tone: "orange",
      detail: `本地退款单 #${shortTail(id, 8)} 在本账期内已确认成功，但未出现在渠道对账单中`,
    };
  }
  if (trimmed.startsWith("REFUND_AMOUNT_MISMATCH:")) {
    const id = trimmed.slice("REFUND_AMOUNT_MISMATCH:".length);
    return {
      tag: "退款金额不符",
      tone: "red",
      detail: `退款单 #${shortTail(id, 8)} 的确认退款金额与外部渠道退款流水不一致`,
    };
  }
  if (trimmed.startsWith("UNKNOWN_EXTERNAL_REFUND:")) {
    const ref = trimmed.slice("UNKNOWN_EXTERNAL_REFUND:".length);
    return {
      tag: "渠道多出退款",
      tone: "orange",
      detail: `外部退款流水号 ${ref} 在本账期内未匹配到本地已确认退款记录`,
    };
  }
  if (trimmed.startsWith("AMBIGUOUS_TRADE_NO:")) {
    const ref = trimmed.slice("AMBIGUOUS_TRADE_NO:".length);
    return {
      tag: "交易单号重名",
      tone: "red",
      detail: `外部流水号 ${ref} 同时匹配多个渠道或收款账户，请指定对账渠道与收款账户后重新核对`,
    };
  }
  if (trimmed.startsWith("AMBIGUOUS_REFUND_NO:")) {
    const ref = trimmed.slice("AMBIGUOUS_REFUND_NO:".length);
    return {
      tag: "退款单号重名",
      tone: "red",
      detail: `外部退款流水号 ${ref} 同时匹配多个渠道或收款账户，请指定对账渠道与收款账户后重新核对`,
    };
  }
  return {
    tag: "对账差异",
    tone: "orange",
    detail: trimmed,
  };
};

const WECHAT_SYNC_SEVERITY: Readonly<Record<WechatShippingSyncState, number>> = {
  DEAD: 6,
  FAILED: 5,
  PENDING: 4,
  SYNCED: 3,
  SKIPPED_NOT_CONFIGURED: 2,
  SKIPPED_NON_WECHAT: 1,
};

/** 微信发货同步异常告警谓词（FAILED / DEAD 需人工关注或重试）。 */
export const isWechatShippingAbnormal = (
  item: Pick<WechatShippingSyncItem, "state">,
): boolean => item.state === "FAILED" || item.state === "DEAD";

/** 多包裹拆单场景按严重度择优选择订单主同步记录，避免正常包裹遮蔽异常包裹。 */
export const pickOrderPrimaryWechatSync = (
  records: ReadonlyArray<WechatShippingSyncItem>,
): WechatShippingSyncItem | undefined => {
  let primary: WechatShippingSyncItem | undefined;
  let bestRank = -1;
  for (const rec of records) {
    const rank = WECHAT_SYNC_SEVERITY[rec.state] ?? 0;
    if (rank > bestRank) {
      bestRank = rank;
      primary = rec;
    }
  }
  return primary;
};

/** 统一微信发货同步履约模式文案，杜绝裸露 logisticsType=4 等协议整型码。 */
export const formatWechatLogisticsLabel = (
  item: Pick<WechatShippingSyncItem, "logisticsType" | "expressCompany">,
): string =>
  item.logisticsType === 4
    ? "门店自提核销"
    : item.expressCompany?.trim() || "快递物流";

const WECHAT_IN_PROGRESS_SENTINEL = /^WECHAT_SHIPPING_IN_PROGRESS(?::.*)?$/;

export const humanizeWechatShippingError = (err?: string | null): string => {
  if (!err || !err.trim()) return "";
  const trimmed = err.trim();
  if (WECHAT_IN_PROGRESS_SENTINEL.test(trimmed)) {
    return "正在向微信上报发货信息，请稍后刷新查看";
  }
  if (trimmed === "WECHAT_SHIPPING_WAITING_FOR_FINAL") {
    return "等待同单其他包裹同步后统一上报";
  }
  if (trimmed === "WECHAT_SHIPPING_VERIFY_RESULT") {
    return "上报结果待确认，请先核查微信后台记录后再重试";
  }
  if (trimmed === "WECHAT_SHIPPING_UPLOAD_FAILED") {
    return "微信发货信息上报失败，请稍后重试";
  }
  const stripped = trimmed
    .replace(/^WECHAT_ERR_-?\d+:\s*/i, "")
    .replace(/[（(]WECHAT_SHIPPING_UPLOAD_ENABLED[)）]/g, "")
    .replace(/未配置小程序发货上报凭证/g, "当前环境未开通小程序发货信息上报")
    .replace(/WECHAT_SHIPPING_UPLOAD_FAILED/g, "微信发货信息上报失败，请稍后重试")
    .trim();
  if (!stripped) {
    return "微信发货信息上报失败，请稍后重试";
  }
  return stripped;
};

export interface WechatSyncPresentation {
  statusCode: WechatShippingSyncState | "VERIFY_REQUIRED";
  severity: "error" | "warning" | "info" | "muted";
  prefix: string;
  message: string;
  showCardAlert: boolean;
  isWaitingForFinal: boolean;
  isAwaitingVerification: boolean;
}

/** 商家端与财务端共享的微信发货同步状态/说明反腐投影函数。 */
export const resolveWechatSyncPresentation = (
  item: Pick<WechatShippingSyncItem, "state" | "lastError">,
): WechatSyncPresentation => {
  const raw = (item.lastError ?? "").trim();
  const isInProgress = WECHAT_IN_PROGRESS_SENTINEL.test(raw);
  const isWaitingForFinal =
    item.state === "PENDING" && raw === "WECHAT_SHIPPING_WAITING_FOR_FINAL";
  const isAwaitingVerification =
    item.state === "DEAD" && raw === "WECHAT_SHIPPING_VERIFY_RESULT";

  if (isAwaitingVerification) {
    return {
      statusCode: "VERIFY_REQUIRED",
      severity: "warning",
      prefix: "核查提示：",
      message: "上报结果待确认，请先核查微信后台记录后再重试",
      showCardAlert: true,
      isWaitingForFinal: false,
      isAwaitingVerification: true,
    };
  }

  if (item.state === "PENDING" && isInProgress) {
    return {
      statusCode: "PENDING",
      severity: "info",
      prefix: "同步进度：",
      message: "正在向微信上报发货信息，请稍后刷新查看",
      showCardAlert: false,
      isWaitingForFinal: false,
      isAwaitingVerification: false,
    };
  }

  if (isWaitingForFinal) {
    return {
      statusCode: "PENDING",
      severity: "info",
      prefix: "同步说明：",
      message: "等待同单其他包裹同步后统一上报",
      showCardAlert: false,
      isWaitingForFinal: true,
      isAwaitingVerification: false,
    };
  }

  if (
    item.state === "SKIPPED_NON_WECHAT" ||
    item.state === "SKIPPED_NOT_CONFIGURED"
  ) {
    return {
      statusCode: item.state,
      severity: "muted",
      prefix: "说明：",
      message: humanizeWechatShippingError(raw),
      showCardAlert: false,
      isWaitingForFinal: false,
      isAwaitingVerification: false,
    };
  }

  if (item.state === "FAILED" || item.state === "DEAD") {
    return {
      statusCode: item.state,
      severity: "error",
      prefix: "失败原因：",
      message: humanizeWechatShippingError(raw),
      showCardAlert: true,
      isWaitingForFinal: false,
      isAwaitingVerification: false,
    };
  }

  return {
    statusCode: item.state,
    severity: "muted",
    prefix: "",
    message: humanizeWechatShippingError(raw),
    showCardAlert: false,
    isWaitingForFinal: false,
    isAwaitingVerification: false,
  };
};

export const AUDIT_COMMAND_LABEL: Record<string, string> = {
  ApplyMerchant: "提交商家入驻申请",
  ReviewMerchant: "商家准入审核",
  ResubmitMerchant: "重新提交商家资质",
  ChangeMerchantSellerType: "变更卖家身份类型",
  SuspendMerchant: "暂停商家经营",
  RestoreMerchant: "恢复商家经营",
  SaveStorefront: "更新店铺资料",
  SaveStorefrontFreightPolicy: "配置店铺多模运费策略",
  CreatePickupPoint: "新增门店自提点",
  UpdatePickupPoint: "更新门店自提点",
  ChangeMerchantMember: "调整店铺成员角色",
  CreateClearanceLot: "发布企业清仓批次",
  ReviseClearance: "修订清仓批次信息",
  CreateWholesaleOffer: "发布批发商品",
  ReviseWholesale: "修订批发商品信息",
  RepriceWholesaleOffer: "调整批发阶梯价规",
  CreateMixedBatchPolicy: "设置全店混批门槛",
  ReviewListing: "商品上架审核",
  SuspendListing: "商品强制下架",
  ResubmitListing: "商品修改重新提审",
  SaveCategory: "维护平台商品类目",
  AdjustStock: "库存盘点调整",
  ChangeCart: "更新采购进货单",
  BatchChangeCart: "批量更新采购进货单",
  PreviewCheckout: "生成结算预览单",
  PlaceTradeOrder: "提交采购订单",
  QuoteOrderFreight: "录入协商订单核定运费",
  ConfirmOrderFreight: "买家确认核定运费",
  CancelTradeOrder: "取消未付款订单",
  ConfirmUnpaidAndClose: "核实未付并关闭订单",
  CreatePaymentOrder: "发起订单付款单",
  SubmitPaymentVoucher: "提交银行转账水单",
  VerifyBankReceipt: "核验银行转账水单",
  ClaimBankPayment: "无水单直认银行到账流水",
  ConfirmTestPayment: "确认测试收款入账",
  WechatPaymentVerified: "微信支付到账核验确认",
  WechatOrderClosed: "微信未付订单查单关闭",
  WechatRefundAuthorized: "财务审批授权微信原路退款",
  WechatRefundVerified: "微信原路退款成功核验",
  WechatRefundAbnormal: "微信原路退款终态异常登记",
  WechatAbnormalRefundResolvedOffline: "微信异常退款线下打款收口",
  ReverseLatePayment: "登记逾期异常收款退回",
  CreateShipment: "订单发货/自提备货",
  SupplierPortalShip: "代发供应商回传发货",
  SupplierApiShip: "供应商接口回调回传发货",
  CorrectShipmentTracking: "更正包裹物流单号",
  ExtendPickup: "延长门店自提有效期",
  VerifyPickupCode: "核销门店自提码",
  IssueWaybill: "申请电子面单号",
  ConfirmGoodsReceipt: "买家确认收货",
  RetryWechatShippingSync: "重试微信发货同步",
  RequestClearanceQuote: "发起清仓议价申请",
  IssueClearanceQuote: "回复清仓专项报价",
  AcceptClearanceQuote: "确认接受清仓报价",
  WithdrawClearanceQuote: "撤回清仓询价单",
  RequestViewingAppointment: "发起现场看货预约",
  ReplyViewingAppointment: "回复看货预约申请",
  CancelViewingAppointment: "取消现场看货预约",
  OpenAfterSalesCase: "发起售后申请",
  ReviewAfterSales: "售后审核与平台裁决",
  DisputeAfterSales: "申请平台介入仲裁",
  WithdrawAfterSales: "买家撤回售后申请",
  SubmitReturnShipment: "回填买家退货单号",
  InspectReturnedGoods: "退货签收与验货确认",
  AttributeRefundSource: "核定历史售后退款库存来源",
  AttributeHistoricalRefund: "核定历史多包裹在途退款归属",
  RequestRefund: "生成售后退款单",
  CancelRefundOrder: "取消待执行售后退款单",
  ConfirmRefundFact: "确认退款执行完成",
  ReconcilePaymentStatement: "发起渠道账单核对",
  SaveInvoiceProfile: "保存发票抬头档案",
  DeleteInvoiceProfile: "删除发票抬头档案",
  RequestInvoice: "提交订单开票申请",
  IssueInvoice: "开具电子发票",
  RejectInvoice: "驳回开票申请",
  MarkInvoiceRedFlushed: "登记红冲发票",
  CreateSupplier: "新增代发供应商",
  UpdateSupplier: "更新代发供应商档案",
  ChangeSupplierState: "变更代发供应商状态",
  SetSupplierMembers: "维护供应商协同账号",
  RotateSupplierApiKey: "签发或轮换供应商接口密钥",
  RevokeSupplierApiKey: "吊销供应商接口密钥",
  GrantRoles: "分配平台预置岗位",
  ChangeUserStatus: "变更账号启用状态",
  DeleteAccount: "永久注销个人账号",
  CreateRole: "新建自定义角色",
  UpdateRole: "更新自定义角色权限",
  ChangeRoleBinding: "变更成员角色绑定",
  UploadEvidence: "上传业务资质或凭证",
  ReencryptSensitiveAggregates: "敏感数据在线重加密轮换",
};

export const AUDIT_TARGET_LABEL: Record<string, string> = {
  Merchant: "入驻商家",
  Storefront: "店铺主页",
  PickupPoint: "自提门店",
  Listing: "目录商品",
  ClearanceLot: "清仓批次",
  WholesaleOffer: "批发商品",
  MixedBatchPolicy: "混批规则",
  Category: "商品类目",
  InventoryItem: "商品库存",
  StockReservation: "库存锁定记录",
  Cart: "进货单",
  CheckoutQuote: "结算报价",
  TradeOrder: "交易订单",
  PaymentOrder: "收款单",
  PaymentVoucher: "银行水单",
  Shipment: "物流包裹",
  FulfillmentDispatch: "代发履约派单",
  WechatShippingSync: "微信发货同步",
  Quotation: "议价单",
  Appointment: "看货预约",
  AfterSalesCase: "售后工单",
  RefundOrder: "退款单",
  Reconciliation: "对账批次",
  InvoiceProfile: "发票抬头",
  InvoiceRequest: "开票申请",
  Supplier: "代发供应商",
  UserAccount: "平台账号",
  RoleDefinition: "权限角色",
  RoleBinding: "角色绑定",
  Evidence: "附件凭证",
  ReviewRecord: "业务审核记录",
  AggregateSnapshot: "敏感聚合快照",
};

export const AUDIT_GROUPS = [
  "商家与准入",
  "商品与类目",
  "财务与开票",
  "权限与账号",
  "系统与安全",
  "交易与订单",
] as const;

export type AuditGroup = (typeof AUDIT_GROUPS)[number];

export const classifyAuditGroup = (cmd: string): AuditGroup => {
  if (/Reencrypt|Encrypt|KeyRotation|SystemJob|Maintenance/.test(cmd)) {
    return "系统与安全";
  }
  if (/Merchant|Storefront|PickupPoint|Supplier/.test(cmd)) {
    return "商家与准入";
  }
  if (/Listing|Clearance|Wholesale|Mixed|Category|Stock/.test(cmd)) {
    return "商品与类目";
  }
  if (/Payment|Voucher|BankReceipt|Refund|Reconcile|Invoice|WechatShipping/.test(cmd)) {
    return "财务与开票";
  }
  if (/Role|GrantRoles|UserStatus|DeleteAccount/.test(cmd)) {
    return "权限与账号";
  }
  return "交易与订单";
};

export const humanizeAuditCommand = (cmd: string): string =>
  Object.prototype.hasOwnProperty.call(AUDIT_COMMAND_LABEL, cmd)
    ? AUDIT_COMMAND_LABEL[cmd]
    : cmd;

export const humanizeAuditTarget = (targetType: string): string =>
  Object.prototype.hasOwnProperty.call(AUDIT_TARGET_LABEL, targetType)
    ? AUDIT_TARGET_LABEL[targetType]
    : targetType || "业务对象";

export { PLATFORM_PERM_GROUPS, MERCHANT_PERM_GROUPS } from "../domain/accessControl";

export const PLATFORM_PRESET_ROLE_OPTIONS = [
  {
    code: "REVIEWER",
    label: ROLE_CODE_LABEL.REVIEWER,
    desc: "负责商家准入审核、清仓与批发商品上架审核及类目维护",
  },
  {
    code: "FINANCE",
    label: ROLE_CODE_LABEL.FINANCE,
    desc: "负责收款水单核验、售后退款执行、自营开票与渠道对账",
  },
  {
    code: "SUPPORT",
    label: "售后与客服专员",
    desc: "负责全平台订单查阅跟进与买家争议售后仲裁裁决",
  },
];

export const MERCHANT_APPROVE_PRESETS = [
  "营业资质与经营类目核验一致，准予入驻开通",
  "源头生产资质及实名主体核查无误，准予开通",
  "平台自营直属主体档案核定通过",
];

export const MERCHANT_REJECT_PRESETS = [
  "营业执照影印件模糊，请重新上传清晰正本照片",
  "申请经营类目超出营业执照核准范围，请调整后重提",
  "企业名称与资质证照主体不一致，请核实后重新提交",
];

export const MERCHANT_GOV_PRESETS: Record<
  "sellerType" | "suspend" | "restore",
  string[]
> = {
  sellerType: [
    "补齐工厂产线证明材料，升级为源头工厂身份",
    "经营主体属性复核调整，更新卖家身份标识",
    "纳入平台自营供应链直管体系",
  ],
  suspend: [
    "近期订单履约异常率偏高，暂停营业限期整改",
    "营业资质临期未及时更新，临时冻结发品与接单",
    "违反平台商品信息披露规范，暂停经营配合核查",
  ],
  restore: [
    "已完成问题整改并通过复核，恢复正常经营权限",
    "已补交最新有效营业资质文件，准予恢复营业",
  ],
};

export const USER_STATUS_PRESETS: Record<"disable" | "enable", string[]> = {
  disable: [
    "账号存在异常登录或违规操作风险，临时冻结配合安全核查",
    "人员离职或岗位调整交接完成，停用平台账号登录权限",
    "违反平台账号安全与操作合规要求，执行停用处置",
  ],
  enable: [
    "安全复核与身份核验无误，恢复账号正常登录权限",
    "已完成岗位合规整改与授权复核，准予恢复启用",
  ],
};

export const CLOSE_UNPAID_PRESETS = [
  "网银流水核查无此笔汇款到账，确认未付并关闭订单释放库存",
  "买家申请取消且核实银行结算户未入账，确认关闭未付单",
  "逾付款锁定期核实无实际入账记录，执行未付关单",
];

export const REVERSE_LATE_PRESETS = [
  "订单关闭或库存释放后迟到款入账，登记全额原路冲正退回",
  "超过付款时限汇款导致订单进入付款异常，发起原路退款冲正",
  "重复或逾期转账入账，按财务异常处理规范登记退回",
];
