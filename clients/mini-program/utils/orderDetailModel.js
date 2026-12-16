/** @module orderDetailModel
 * 订单详情页视图组装：支付结果与对公收款户、银行水单、包裹签收与物流轨迹、开票表单与请求载荷。
 */
const { label, shortId, state, timeText } = require("./format");
const { receiptQuantities } = require("./receipt");
const {
  validateInvoiceHeader,
  decorateProfile,
  decorateOrderInvoice,
  supportsOnlineInvoicing,
  summarizeTaxPolicy,
} = require("./invoice");
const {
  calcOrderHeldRefundCents, decoratePayment, decorateShipment,
  decorateOrderDetail, calcAfterSalesAmountText,
} = require("./orderView");

const SANDBOX_BANK_PAYEE = {
  accountName: "浙江易富路自营供应链有限公司（演示沙箱户）",
  bankBranch: "招商银行杭州萧山支行（模拟）",
  accountNo: "5719 0000 8888 0001",
  simulated: true,
};

/**
 * 装饰订单包裹并计算每包累计签收净量、自提待核销件数与历史退款阻塞状态。
 * @param {any} order
 * @param {any[]} rawShipments
 */
function buildOrderShipments(order, rawShipments) {
  const orderShipments = (rawShipments || [])
    .filter((x) => x.orderId === order.id)
    .map(decorateShipment);
  for (const parcel of orderShipments) {
    const receipt = receiptQuantities(order, orderShipments, parcel);
    parcel.receiptCumulative = receipt.cumulative;
    parcel.canReceive =
      parcel.method === "SHIP" && Object.keys(receipt.cumulative).length > 0;
    parcel.pickupQty =
      calcOrderHeldRefundCents(order) > 0
        ? 0
        : Object.entries(receipt.cumulative).reduce(
            (sum, [line, qty]) => sum + qty - (parcel.received?.[line] ?? 0),
            0,
          );
    parcel.awaitingRefundReview = receipt.blocked.length > 0;
  }
  return orderShipments;
}

/**
 * 比较两条水单的展示优先级：SUBMITTED 优先于非 SUBMITTED；同级按 submittedAt 降序，同时间戳按 version 降序。
 * @param {any} candidate
 * @param {any} current
 * @returns {boolean}
 */
function shouldPreferVoucher(candidate, current) {
  if (!current) return true;
  const candSub = candidate.state === "SUBMITTED";
  const curSub = current.state === "SUBMITTED";
  if (candSub !== curSub) return candSub;
  const candTime = String(candidate.submittedAt || "");
  const curTime = String(current.submittedAt || "");
  if (candTime !== curTime) return candTime > curTime;
  return Number(candidate.version || 0) > Number(current.version || 0);
}

/** 从当前支付单关联的银行水单中挑选展示用的最新水单并清洗驳回原因。 @param {any[]} allVouchers @param {string} paymentId */
function pickLatestVoucher(allVouchers, paymentId) {
  const matchedVouchers = (allVouchers || []).filter((v) => v && v.paymentId === paymentId);
  let picked = null;
  for (const v of matchedVouchers) {
    if (shouldPreferVoucher(v, picked)) picked = v;
  }
  if (!picked) return null;
  const cleanReason =
    String(picked.bankReference || "").replace(/^REJECT:\s*/i, "").trim() ||
    "请核实转账流水后重新上传清晰回单";
  return Object.assign({}, picked, {
    rejectReason: cleanReason,
    submittedText: timeText(picked.submittedAt),
  });
}

/** 解析对公收款专户披露信息；生产模式缺失配置时返回 null，绝不回落演示沙箱户。 @param {boolean} bankEnabled @param {any} health @param {boolean} isLiveMode */
function resolveBankPayee(bankEnabled, health, isLiveMode) {
  if (!bankEnabled) return null;
  if (health && health.bankPayee && health.bankPayee.accountName) return health.bankPayee;
  return !isLiveMode ? Object.assign({}, SANDBOX_BANK_PAYEE) : null;
}

const MOBILE_BANK_FLOOR_CENTS = 200000;

/**
 * 判断订单是否已绑定对公银行转账支付通道（例如由 PC 端创建的 BANK 支付单）。
 * @param {any} payment
 * @returns {boolean}
 */
function hasExistingBankPayment(payment) {
  return Boolean(payment && payment.channel === "BANK");
}

/**
 * 移动端对公转账最低金额门槛校验（#703）：
 * 仅对尚无 BANK 支付单的新增移动端发起强制要求 >= ¥2,000（200,000 分），
 * 对已有 BANK 通道的订单不拦截水单上传与收款专户展示。
 * @param {any} order
 * @param {any} payment
 * @returns {boolean}
 */
function isMobileBankFloorBlocked(order, payment) {
  if (hasExistingBankPayment(payment)) return false;
  return Number((order && order.totalCents) || 0) < MOBILE_BANK_FLOOR_CENTS;
}

/** 组装订单详情页主视图 `setData` 补丁。 @param {{ order: any, health: any, shipments: any[], payments: any[], aftersales: any[], invoices: any[], invoiceProfiles: any[], invoiceLoadError: string, vouchers: any[], merchantSellerType: string, shopServicePhone: string, shopTaxPolicy?: any, canRequestOnlineInvoice?: boolean, taxPolicySummary?: string }} input */
function buildOrderDetailState(input) {
  const o = input.order;
  const h = input.health || {};
  const simulator = Boolean(h.wechatPaySimulator || h.wechatPayMode === "SIMULATOR");
  const orderShipments = buildOrderShipments(o, input.shipments);
  const rawPayment = (input.payments || []).find((x) => x.orderId === o.id) || null;
  const latestVoucher =
    rawPayment && rawPayment.channel === "BANK"
      ? pickLatestVoucher(input.vouchers, rawPayment.id)
      : null;
  const existingBankPayment = hasExistingBankPayment(rawPayment);
  const bankFloorBlocked = isMobileBankFloorBlocked(o, rawPayment);
  const isBankEligible =
    existingBankPayment || input.merchantSellerType === "SELF_OPERATED";
  const bankEnabled =
    Boolean(h.bankTransfer) && isBankEligible && !bankFloorBlocked;
  const isLiveMode = Boolean(h.liveMode);
  const bankPayee = resolveBankPayee(bankEnabled, h, isLiveMode);
  const rawInvoice = (input.invoices || []).find((x) => x.orderId === o.id) || null;
  const activeProfiles = (input.invoiceProfiles || [])
    .filter((x) => x.state === "ACTIVE")
    .map(decorateProfile);
  const refunds = (input.aftersales || [])
    .filter((x) => x.orderId === o.id)
    .map((x) =>
      Object.assign({}, x, {
        shortNo: "#" + shortId(x.id),
        stateText: state(x.state),
        typeText: x.type ? label("aftersalesType", x.type) : "",
        amountText: calcAfterSalesAmountText(x),
      }),
    );

  return {
    order: decorateOrderDetail(o, orderShipments),
    shipments: orderShipments,
    payment: decoratePayment(rawPayment),
    latestVoucher,
    bankPayee,
    refunds,
    invoice: decorateOrderInvoice(rawInvoice, o),
    invoiceProfiles: activeProfiles,
    invoiceLoadError: input.invoiceLoadError,
    merchantSellerType: input.merchantSellerType,
    shopServicePhone: input.shopServicePhone,
    shopTaxPolicy: input.shopTaxPolicy || null,
    canRequestOnlineInvoice: Boolean(
      input.canRequestOnlineInvoice != null
        ? input.canRequestOnlineInvoice
        : supportsOnlineInvoicing(input.shopTaxPolicy, input.merchantSellerType),
    ),
    taxPolicySummary:
      input.taxPolicySummary ||
      summarizeTaxPolicy(input.shopTaxPolicy, input.merchantSellerType),
    logisticsTrackingConfigured: Boolean(h.logisticsTrackingConfigured),
    liveMode: isLiveMode,
    bank: bankEnabled,
    // 演示模拟通道独立展示，绝不触发 wx.requestPayment，也不冒充真实微信收银台。
    simulator,
    wechat: Boolean(h.wechatPayments) && !simulator,
  };
}

/**
 * 格式化物流轨迹查询成功响应。
 * @param {any} res
 */
function buildTrackingSuccess(res) {
  const provider = (res && res.provider) || "";
  return {
    loading: false,
    provider,
    isSimulator: provider === "SIMULATOR",
    stateText: label("trackingState", (res && res.state) || "UNKNOWN"),
    fetchedText: timeText(res && res.fetchedAt),
    events: ((res && res.events) || []).map((ev) => ({
      timeText: timeText(ev.time),
      status: ev.status || "",
      description: ev.description || "",
      location: ev.location || "",
    })),
    error: "",
  };
}

/**
 * 格式化物流轨迹查询失败/未配置降级状态。
 * @param {any} err
 */
function buildTrackingError(err) {
  return {
    loading: false,
    provider: "",
    stateText: "",
    fetchedText: "",
    events: [],
    error:
      err && err.code === "LOGISTICS_TRACKING_NOT_CONFIGURED"
        ? "当前环境暂未开通实时物流轨迹查询，请复制运单号前往快递官网查询"
        : (err && err.message) || "暂无法获取物流轨迹，请稍后重试",
  };
}

/**
 * 将微信原生抬头选择结果合并至当前开票表单，非企业抬头自动回落普通发票。
 * @param {any} currentForm
 * @param {any} res
 */
function mergeWechatInvoiceTitle(currentForm, res) {
  const isEnterprise = String(res.type) === "0" || Boolean(res.taxNumber);
  const curType = (currentForm && currentForm.invoiceType) || "NORMAL";
  const invoiceType =
    curType === "SPECIAL" && isEnterprise ? "SPECIAL" : "NORMAL";
  return Object.assign({}, currentForm, {
    invoiceType,
    buyerKind: isEnterprise ? "ENTERPRISE" : "PERSONAL",
    title: res.title || "",
    taxId: res.taxNumber || "",
    bankName: res.bankName || "",
    bankAccount: res.bankAccount || "",
    registerAddress: res.companyAddress || "",
    registerPhone: res.telephone || "",
  });
}

/**
 * 合并订单快照与店铺接口返回的卖家主体类型与客服电话。
 * @param {any} order
 * @param {any} shop
 */
function resolveShopMeta(order, shop) {
  let merchantSellerType = (order && order.sellerType) || "";
  let shopServicePhone = "";
  let shopTaxPolicy = null;
  if (shop) {
    if (!merchantSellerType) merchantSellerType = shop.sellerType || "";
    shopServicePhone = shop.servicePhone || "";
    if (shop.taxPolicy) shopTaxPolicy = shop.taxPolicy;
  }
  const canRequestOnlineInvoice = supportsOnlineInvoicing(
    shopTaxPolicy,
    merchantSellerType,
  );
  const taxPolicySummary = summarizeTaxPolicy(shopTaxPolicy, merchantSellerType);
  return {
    merchantSellerType,
    shopServicePhone,
    shopTaxPolicy,
    canRequestOnlineInvoice,
    taxPolicySummary,
  };
}

/**
 * 不可变更新指定包裹的物流轨迹状态映射。
 * @param {Record<string, any>} map
 * @param {string} shipmentId
 * @param {any} entry
 */
function withTrackingEntry(map, shipmentId, entry) {
  return Object.assign({}, map, { [shipmentId]: entry });
}

/**
 * 校验并构造 `invoice.request` 命令载荷。
 * @param {string} orderId
 * @param {string} selectedProfileId
 * @param {any} invoiceForm
 * @returns {{ ok: boolean, payload?: Record<string, any>, error?: string }}
 */
function buildInvoiceRequestPayload(orderId, selectedProfileId, invoiceForm) {
  const selected = selectedProfileId || "__INLINE__";
  if (selected !== "__INLINE__") {
    return {
      ok: true,
      payload: { orderId, profileId: selected },
    };
  }
  const f = invoiceForm || {};
  const hint = validateInvoiceHeader(f);
  if (hint) {
    return { ok: false, error: hint };
  }
  return {
    ok: true,
    payload: {
      orderId,
      profileId: "",
      invoiceType: f.invoiceType,
      buyerKind: f.buyerKind,
      title: String(f.title || "").trim(),
      taxId: String(f.taxId || "").trim(),
      email: String(f.email || "").trim(),
      bankName: String(f.bankName || "").trim(),
      bankAccount: String(f.bankAccount || "").trim(),
      registerAddress: String(f.registerAddress || "").trim(),
      registerPhone: String(f.registerPhone || "").trim(),
    },
  };
}

/**
 * 解析并行拉取的发票与抬头 `Promise.allSettled` 结果，单点失败不阻塞订单详情加载。
 * @param {PromiseSettledResult<any>} invEntry
 * @param {PromiseSettledResult<any>} profEntry
 */
function unpackSettledInvoiceData(invEntry, profEntry) {
  const invoices =
    invEntry && invEntry.status === "fulfilled" && Array.isArray(invEntry.value)
      ? invEntry.value
      : [];
  const invoiceProfiles =
    profEntry &&
    profEntry.status === "fulfilled" &&
    Array.isArray(profEntry.value)
      ? profEntry.value
      : [];
  const invoiceLoadError =
    invEntry && invEntry.status === "rejected"
      ? (invEntry.reason && invEntry.reason.message) ||
        "电子发票状态加载失败，请点击重试"
      : "";
  return { invoices, invoiceProfiles, invoiceLoadError };
}

/**
 * 切换发票类型；专票强制锁定为企业抬头。
 * @param {any} currentForm
 * @param {string} invoiceType
 */
function applyInvoiceType(currentForm, invoiceType) {
  const nextType = invoiceType || "NORMAL";
  return Object.assign({}, currentForm, {
    invoiceType: nextType,
    buyerKind:
      nextType === "SPECIAL" ? "ENTERPRISE" : currentForm.buyerKind,
  });
}

/**
 * 切换抬头主体；专票模式下拒绝切换为个人并返回 null。
 * @param {any} currentForm
 * @param {string} buyerKind
 */
function applyBuyerKind(currentForm, buyerKind) {
  const nextKind = buyerKind || "ENTERPRISE";
  if (currentForm.invoiceType === "SPECIAL" && nextKind !== "ENTERPRISE") {
    return null;
  }
  return Object.assign({}, currentForm, { buyerKind: nextKind });
}

/**
 * 将订单行降级下载后的临时缩略图路径回填至指定行（仅重试一次）。
 * @param {any} order
 * @param {string} lineId
 * @param {string} tempPath
 */
function patchOrderLineThumb(order, lineId, tempPath) {
  if (!order || !Array.isArray(order.lines)) return null;
  const nextLines = order.lines.map((ln) =>
    ln.lineId === lineId && !ln._thumbRetried
      ? Object.assign({}, ln, { thumb: tempPath, _thumbRetried: true })
      : ln,
  );
  return Object.assign({}, order, { lines: nextLines });
}

/** @param {any} pre */
function buildWechatPayParams(pre) {
  return {
    timeStamp: pre.timeStamp,
    nonceStr: pre.nonceStr,
    package: pre.packageValue,
    signType: pre.signType,
    paySign: pre.paySign,
  };
}

/** @param {any[]} shipments @param {string} shipmentId */
function findOrderShipment(shipments, shipmentId) {
  return Array.isArray(shipments) ? shipments.find((x) => x && x.id === shipmentId) || null : null;
}

/** @param {any} order @param {string} lineId */
function findOrderLine(order, lineId) {
  return order && Array.isArray(order.lines) ? order.lines.find((x) => x && x.lineId === lineId) || null : null;
}

/**
 * 根据微信客户端调起结果与服务端 `/api/wechat/query` 权威查单结果决定最终收口动作。
 * 绝不自行改写订单为已支付；仅依据服务端返回的 `state === "SUCCEEDED"` 判定支付已确认。
 * @param {{ cancelled: boolean, error: any }} clientOutcome
 * @param {any} queriedPayment
 * @param {any} queryError
 * @returns {{ action: "SUCCEEDED" | "CANCELLED" | "OK" | "ERROR", error?: any }}
 */
function resolveWechatPayOutcome(clientOutcome, queriedPayment, queryError) {
  if (queriedPayment && queriedPayment.state === "SUCCEEDED") return { action: "SUCCEEDED" };
  if (clientOutcome.error && !clientOutcome.cancelled) return { action: "ERROR", error: clientOutcome.error };
  if (queryError) return { action: "ERROR", error: queryError };
  if (clientOutcome.cancelled) return { action: "CANCELLED" };
  return { action: "OK" };
}

/** @param {any} err @returns {boolean} */
function isWechatPayCancelError(err) {
  return String((err && err.errMsg) || "").toLowerCase().includes("cancel");
}

/**
 * 对公水单提交前置校验：校验备注长度（<= 500）与已绑定通道，避免触发无效的 payment.create("BANK")。
 * @param {string} rawNote
 * @param {any} payment
 * @returns {{ ok: boolean, note?: string, error?: string }}
 */
function validateBankVoucherSubmission(rawNote, payment) {
  const note = String(rawNote || "").trim();
  if (note.length > 500) {
    return { ok: false, error: "付款户名与转账备注不能超过 500 个字符" };
  }
  if (payment && payment.channel !== "BANK") {
    return { ok: false, error: "当前订单已使用其他付款方式，无法上传转账凭证" };
  }
  return { ok: true, note };
}

module.exports = {
  MOBILE_BANK_FLOOR_CENTS,
  hasExistingBankPayment,
  isMobileBankFloorBlocked,
  buildOrderShipments,
  shouldPreferVoucher,
  pickLatestVoucher,
  resolveBankPayee,
  resolveShopMeta,
  unpackSettledInvoiceData,
  buildOrderDetailState,
  withTrackingEntry,
  buildTrackingSuccess,
  buildTrackingError,
  mergeWechatInvoiceTitle,
  applyInvoiceType,
  applyBuyerKind,
  buildInvoiceRequestPayload,
  patchOrderLineThumb,
  buildWechatPayParams,
  findOrderShipment,
  findOrderLine,
  resolveWechatPayOutcome,
  isWechatPayCancelError,
  validateBankVoucherSubmission,
};
