package com.yifulu.market.verification;

import static com.yifulu.market.verification.ApiDocumentationCatalog.*;

import java.util.*;

/**
 * 全部 162 个公开 Schema（4 个枚举 + 150 个请求/响应模型 + 8 个聚合增强视图）及全量 470 个属性字段的业务语义字典。
 */
final class ApiSchemaDocs {
    private ApiSchemaDocs() {
    }

    static void registerAll() {
        registerEnums();
        registerCommonFields();
        registerRequestSchemas();
        registerResponseAndViewSchemas();
    }

    private static void registerEnums() {
        registerEnum(
                "DeliveryMethod",
                "订单交付方式",
                "交易商品支持的履约交付方式：`SHIP` 为快递物流发运，`PICKUP` 为买家凭 8 位提货码到指定直营/商家门店自提。",
                List.of(
                        new EnumItemDoc("SHIP", "快递物流发货", "按买家收货地址通过快递或快运物流承运派送。"),
                        new EnumItemDoc("PICKUP", "线下门店自提", "买家选择商家启用中的自提网点，备货完成后凭 8 位提货码到店核销提货。")));

        registerEnum(
                "FulfillmentMode",
                "商品仓配履约模式",
                "区分商品库存与发货责任主体：`COMPANY_WAREHOUSE` 由商家自有仓或门店备货发出；`SUPPLIER_DROPSHIP` 在订单付款后拆分为隔离派单交由合作供应商一件代发。",
                List.of(
                        new EnumItemDoc("COMPANY_WAREHOUSE", "商家自有仓/门店履约", "由商家自有仓库打包快递发运，或由商家线下自提网点备货核销。"),
                        new EnumItemDoc("SUPPLIER_DROPSHIP", "合作供应商一件代发",
                                "仅支持快递发运；订单实付后自动生成脱敏供应商派单，由供应商门户或开放 API 回传运单。")));

        registerEnum(
                "MarketScene",
                "B2B 交易板块场景",
                "平台双核心交易板块：一笔订单严格归属单一板块，不可跨板块混单结算。",
                List.of(
                        new EnumItemDoc("CLEARANCE", "企业清仓板块", "面向尾货、临期或闲置企业资产，强制结构化瑕疵成色披露，支持整批一口价、按件拆零及线上议价转单。"),
                        new EnumItemDoc("WHOLESALE", "常规批发板块", "面向标准化货源 SKU，支持多规格阶梯批发价、起订量（MOQ）、加购步长、进货车与同店混批门槛。")));

        registerEnum(
                "SellerType",
                "商家卖家身份类型",
                "经平台准入审核核定的卖家商业主体标签，直接决定公开商城标签展示、对公收款专户开放边界及首期自营开票资格。",
                List.of(
                        new EnumItemDoc("SELF_OPERATED", "平台公司自营", "公司主体直营销售，支持平台统一收款专户对公转账及自营订单数电发票申请。"),
                        new EnumItemDoc("FACTORY", "源头实力工厂", "经生产制造资质核验的源头工厂入驻卖家。"),
                        new EnumItemDoc("MERCHANT", "品牌与实力商行", "经营业执照核验的批发贸易商或品牌授权经销商。")));
    }

    private static void s(String name, String title, String desc, String... overrides) {
        registerSchema(name, title, desc, mapOfPairs(overrides));
    }

    private static void registerRequestSchemas() {
        s("ApiRouterCredentials", "账号密码认证请求", "用于用户注册或账号密码登录的凭证载荷。");
        s("ApiRouterWechatCode", "微信小程序登录凭证请求", "携带微信小程序 `wx.login` 获取的一次性临时授权码。",
                "code", "微信小程序客户端新生成的临时登录授权码（一次性有效）。");
        s("ApiRouterPaymentReference", "支付单标识引用请求", "指定目标支付单 ID，用于微信预下单、主动查单或渠道关单。");
        s("ApiRouterRefundReference", "退款单标识引用请求", "指定目标退款单 ID，用于触发微信原路退款执行。");
        s("ApiRouterSimulatedPayment", "模拟微信支付结果请求（仅沙箱）", "在非生产演示沙箱中指定支付单与模拟渠道结果。",
                "outcome", "模拟渠道返回结果枚举：`SUCCESS`（支付成功）、`FAIL`（支付失败）或 `CLOSED`（已关单）。");
        s("ApiRouterAbnormalRefundResolution", "微信异常退款线下打款收口请求", "针对微信原路退款确认 `ABNORMAL`/`CLOSED` 终态异常后登记线下银行转卡打款凭证。");
        s("ApiRouterReencryptPiiRequest", "敏感聚合在线批量重加密请求", "指定单次在线 CAS 密钥轮转重加密的最大扫描批次数。");

        s("CommandsAccountDelete", "自助注销个人账号请求", "提交大写确认词以注销当前个人买家账号并吊销全部会话。");
        s("CommandsAfterSalesDispute", "售后申请平台介入申诉请求", "买家在商家初审驳回后提交申诉理由申请平台独立仲裁。");
        s("CommandsAfterSalesId", "售后单标识请求", "指定目标售后单 ID，用于买家撤回售后或基于已批准售后申请生成退款单。");
        s("CommandsAfterSalesOpen", "发起订单售后申请请求", "买家按订单行与件数提交仅退款或退货退款申请及举证材料。",
                "type", "售后类型：`REFUND_ONLY`（仅退款）或 `RETURN_REFUND`（退货退款）。");
        s("CommandsAfterSalesReview", "审核或仲裁售后单请求", "商家售后初审或平台独立客服争议裁决载荷。");
        s("CommandsAppointmentCreate", "申请清仓现场看货预约请求", "买家提交目标清仓批次、期望看货时间与联络说明。");
        s("CommandsAppointmentId", "看货预约单标识请求", "指定待取消的现场看货预约单 ID。");
        s("CommandsAppointmentReply", "商家回复现场看货预约请求", "商家确认接待或婉拒买家的看货预约并附回复说明。");
        s("CommandsAttributeHistoricalRefund", "历史多包裹在途退款包裹归属请求", "平台独立仲裁员将早期未绑定包裹的已退件数核定归属至具体包裹。");
        s("CommandsAttributeRefundSource", "历史售后退款库存来源核定请求", "平台独立仲裁员核定早期清仓售后属于未发退回或退货返仓。");
        s("CommandsBankClaim", "无水单直认对公银行进账请求", "平台财务凭真实银行进账流水号直接认领对应订单收款。");
        s("CommandsBankVerify", "核验买家对公银行水单请求", "平台财务审核买家上传的银行回单，核准实收入账或核实未到账驳回。");
        s("CommandsCartBatchChange", "多规格原子批量变更进货车请求", "单事务批量提交多个批发挂牌的数量设定、增减量或勾选状态。");
        s("CommandsCartChange", "单品变更批发进货车请求", "设定单个批发商品在进货车中的目标采购数量与结算勾选状态。");
        s("CommandsCartItemMutation", "进货车单项批量变更明细", "描述单个批发挂牌的绝对目标数量、相对增减件数或勾选状态变更。");
        s("CommandsCategorySave", "保存平台商品类目请求", "创建或更新平台标准商品类目编码、名称、层级、适用板块与启用状态。",
                "code", "商品类目唯一业务编码（大写字母与下划线，如 `APPAREL`）。");
        s("CommandsClearanceCreate", "创建企业清仓批次请求", "发布整批打包或按件拆零的清仓商品批次及完整瑕疵披露信息。");
        s("CommandsClearanceRevise", "修订企业清仓批次请求", "基于乐观锁版本号更新清仓批次标题、一口价、披露条款或履约配置。");
        s("CommandsCloseUnpaid", "核实未到账关闭超期银行支付订单请求", "财务登记银行核查凭据，确认未收款后关闭超期订单并释放库存。");
        s("CommandsCorrectTracking", "更正包裹快递单号请求", "在买家签收前更正快递承运商或运单号（每包裹限更正一次）。");
        s("CommandsDispatchShip", "供应商门户派单发货请求", "合作代发供应商针对名下派单录入物流承运商、运单号及各行实发数量。");
        s("CommandsEvidenceUpload", "上传受控业务凭证请求", "提交 Base64 文件内容、媒体类型与业务用途以生成受控凭证 ID。");
        s("CommandsExtendPickup", "延长门店自提有效期请求", "商家顺延待核销门店自提包裹的最晚提货截止时间。");
        s("CommandsInvoiceIssue", "开具并上传电子蓝票请求", "平台财务绑定电子发票 PDF 凭证并录入正式蓝字发票号码。");
        s("CommandsInvoiceMarkRedFlushed", "登记红字发票冲销完成请求", "平台财务登记因退款触发的红字冲销发票号、实际红冲金额分与凭证。");
        s("CommandsInvoiceProfileDelete", "删除买家发票抬头请求", "指定待删除的本人常用发票抬头档案 ID。");
        s("CommandsInvoiceProfileSave", "保存买家发票抬头请求", "新建或修改个人普票、企业普票或企业增值税专票抬头信息。");
        s("CommandsInvoiceReject", "驳回买家开票申请请求", "财务填写明确原因驳回抬头信息有误或不满足开票条件的申请。");
        s("CommandsInvoiceRequestCreate", "申请开具自营订单电子发票请求", "买家针对已付自营订单提交抬头信息申请开票（金额由服务端按实付净额核算）。");
        s("CommandsLatePaymentRefund", "登记已关单迟到收款冲正退款请求", "针对超期关单后才到账的迟到款生成全额冲正退款单。");
        s("CommandsListingResubmit", "重新提交商品挂牌审核请求", "商家将已修订的商品挂牌重新送交平台独立审核。");
        s("CommandsListingReview", "平台独立审核商品挂牌请求", "核对挂牌内容版本号后批准商品公开上架或填写原因驳回。");
        s("CommandsListingSuspend", "下架商品挂牌请求", "商家或平台目录管理员下架已发布挂牌并说明原因。");
        s("CommandsMemberChange", "变更商家成员预设角色请求", "为指定用户设置或清空在当前商家的预设角色列表。");
        s("CommandsMerchantApply", "提交商家入驻申请请求", "提交企业法定名称、经营类目与已上传营业资质凭证申请入驻。");
        s("CommandsMerchantRestore", "恢复已暂停商家经营请求", "平台审核员填写整改复核结论以恢复商家正常经营状态。");
        s("CommandsMerchantResubmit", "重新提交商家入驻资料请求", "入驻被驳回后更新经营类目与营业资质凭证重新提审。");
        s("CommandsMerchantReview", "平台审核商家入驻申请请求", "批准或驳回商家准入申请，并在批准时核定收款主体与卖家类型。");
        s("CommandsMerchantSellerTypeChange", "变更商家卖家身份类型请求", "平台审核员调整商家的自营/工厂/普通商行身份标签。");
        s("CommandsMerchantSuspend", "暂停商家经营资格请求", "平台风控或审核员暂停商家新交易与上架资格并登记原因。");
        s("CommandsMixedCreate", "创建同店批发混批策略请求", "配置按总件数或总金额分计算的同店跨 SKU 混批门槛与起订量豁免开关。");
        s("CommandsOrderId", "交易订单标识请求", "指定待主动取消的目标未支付订单 ID。");
        s("CommandsPaymentCreate", "创建订单支付单请求", "为待支付订单选择收款渠道（微信支付或对公银行转账）并生成支付指令单。");
        s("CommandsPickup", "门店凭提货码核销自提包裹请求", "门店核销员提交包裹 ID 与买家出示的 8 位提货码完成现场交付。",
                "code", "买家出示的 8 位数字门店自提核销码（保留前导零）。");
        s("CommandsPickupLookup", "门店提货码单步核查请求", "在本店作用域下按 8 位提货码反查待提包裹预览明细。",
                "code", "买家出示的 8 位数字门店自提核销码（保留前导零）。");
        s("CommandsPickupPointCreate", "新增门店自提网点请求", "录入自提网点名称、详细地址、联系电话与营业时间。");
        s("CommandsPickupPointUpdate", "更新门店自提网点请求", "修改既有门店自提网点联系资料、营业时间或启用状态。");
        s("CommandsPlaceOrder", "确认结算预览并创建采购订单请求", "引用服务端生成的有效结算预览 ID 原子锁库并生成正式采购订单。");
        s("CommandsPreview", "生成采购结算预览请求", "提交选购商品列表、交付方式与收货/自提信息以获取服务端权威计价预览。");
        s("CommandsQuoteId", "清仓议价单标识请求", "指定待接受或待撤回的清仓议价报价单 ID。");
        s("CommandsQuoteIssue", "商家签发清仓正式报价请求", "针对买家询价单给出正式货款总价（整数分）与报价有效期。");
        s("CommandsQuoteRequest", "买家发起清仓议价询单请求", "针对可议价清仓批次提交期望采购件数与议价说明。");
        s("CommandsReceive", "买家确认包裹收货请求", "按订单行提交当前包裹的累计实收合格件数。");
        s("CommandsReconcile", "执行资金流水窗口对账请求", "导入外部银行或微信账单流水行，与系统指定账期内的收退款事实双向核对。");
        s("CommandsRecordLegacyStocktake", "登记历史清仓实物盘点请求", "平台独立仲裁员提交实盘在库件数、盘点照片凭证及可选单件溯源明细。");
        s("CommandsRefundCancel", "取消待执行退款单请求", "独立财务取消尚未发起外部渠道打款的待处理退款单并归还预算。");
        s("CommandsRefundConfirm", "双人复核确认线下退款完成请求", "第二名独立平台财务核对并登记线下银行退款回单流水与实退金额分。");
        s("CommandsReprice", "调整批发商品阶梯价与起订门槛请求", "基于乐观锁版本更新批发 SKU 的起订量、加购步长与各档阶梯单价。");
        s("CommandsReturnGoods", "买家回填售后退货物流单号请求", "买家寄出退货商品后提交退货承运商名称与快递运单号。");
        s("CommandsReturnInspect", "商家售后退货验货请求", "商家查验退回实物成色与数量后提交验货通过或拒收说明。");
        s("CommandsRoleBindingChange", "角色授权绑定变更请求", "在平台或指定商家作用域下为用户启用或停用角色绑定。");
        s("CommandsRoleChange", "设置平台内置角色请求", "平台超级管理员更新目标账号持有的平台级内置角色集合。");
        s("CommandsRoleCreate", "创建自定义角色请求", "在平台或商家作用域下创建带唯一编码与受控权限集合的角色。",
                "code", "自定义角色在所属作用域内的唯一英文/下划线编码。");
        s("CommandsRoleUpdate", "更新自定义角色请求", "修改自定义角色显示名称、权限码列表或启用状态。");
        s("CommandsSelection", "结算预览选购商品项", "指定单条挂牌 ID、采购件数及清仓议价转单时的已接受报价单 ID。");
        s("CommandsShip", "商家创建发货包裹或备货单请求", "按订单行提交本次发货件数及快递单号或自提网点备货信息。");
        s("CommandsStatementRow", "外部资金对账单流水明细行", "导入的单条外部银行或微信收款/退款流水记录。");
        s("CommandsStockAdjust", "手工调整本地库存请求", "基于当前库存乐观锁版本提交正负库存增减量与盘点原因。");
        s("CommandsStorefrontSave", "保存商家店铺主页请求", "配置公开店铺名称、Logo 凭证、简介、客服电话与自提地址。");
        s("CommandsSupplierApiShip", "供应商外部 ERP 回调发货请求", "凭供应商 API 密钥回传派单发货承运商、运单号、外部单号与各行实发数量。");
        s("CommandsSupplierCreate", "新建合作代发供应商请求", "在商家工作台登记合作一件代发供应商名称与联络资料。");
        s("CommandsSupplierId", "合作供应商标识请求", "指定待吊销开放 API 密钥的合作供应商 ID。");
        s("CommandsSupplierMembersSet", "设置供应商门户操作成员请求", "绑定可登录 `#supplier` 门户处理该供应商派单的用户 ID 集合。");
        s("CommandsSupplierStateChange", "启停合作代发供应商请求", "切换供应商为启用（`ACTIVE`）或停用（`DISABLED`）并记录原因。",
                "state", "目标供应商状态：`ACTIVE`（启用）或 `DISABLED`（停用）。");
        s("CommandsSupplierUpdate", "修改合作代发供应商资料请求", "更新既有合作供应商名称、联系人、电话与备注。");
        s("CommandsTestPayment", "非生产测试支付确认请求", "仅在测试通道开启时模拟确认支付单实收金额与测试流水号。");
        s("CommandsUserStatusChange", "启停平台用户账号请求", "平台超级管理员启用或冻结指定用户账号并登记原因。");
        s("CommandsVerifyLegacyFulfillment", "核实历史清仓关联订单履约请求", "基于实盘凭证核销待核历史清仓订单的实物交付状态。");
        s("CommandsVerifyLegacyRestockUnit", "逐件核销历史清仓售后返仓额度请求", "凭现场验货照片与单件实物标签释放冻结的历史返仓可售额度。");
        s("CommandsVoucherSubmit", "提交对公转账银行水单请求", "关联已上传银行回单图片凭证列表并附汇款备注。");
        s("CommandsWaybillIssue", "申请电子面单取号请求", "按商家自有仓订单或供应商代发派单向指定承运商编码申请电子面单。");
        s("CommandsWechatShippingRetry", "重投微信发货信息同步单请求", "指定待重新上传至微信发货管理接口的同步记录 ID。");
        s("CommandsWholesaleCreate", "创建批发商品（SKU）请求", "提交批发商品 SPU/SKU、阶梯价、起订步长、规格属性、初始库存与履约配置。");
        s("CommandsWholesaleRevise", "修订批发商品资料请求", "基于乐观锁版本修改批发商品标题、图文详情、运费与履约信息。");

        s("ClearanceLotAssetLine", "清仓批次资产明细输入项", "录入清仓批次内包含的单类设备或尾货资产编号、名称、数量与单位。");
        s("WholesaleOfferTier", "批发阶梯单价输入项", "定义达到指定起批数量阈值时生效的单件批发价格（整数分）。");
        s("Delivery", "订单收货或门店自提交付输入", "结算预览时提交的交付方式、快递收件人地址或所选门店自提网点信息。");
        s("Disclosure", "企业清仓结构化瑕疵与交易条款披露输入", "清仓商品必填的成色等级、已知瑕疵、出厂年份、所在地、实拍图及交接售后约定。");
        s("RecordLegacyStocktakeUnit", "历史售后返仓单件盘点核实项", "记录单件历史售后实物的原售后单、订单行、件序号、实物标签及核定去向。",
                "disposition", "单件核定分类：`PREVIOUSLY_BOOKED`（已有历史入账）、`NEW_RETURN`（本次新确认返仓）或 `REFUND_CREDIT`（对应已退额度实物）。");
        s("RecordLegacyStocktakeOriginalUnit", "清仓批次原始找回件盘点核实项", "记录盘点找回批次原件的资产号、入库凭证核验结果及成色/来源判定。",
                "disposition", "找回件来源判定：`ORIGINAL_UNSOLD`（核实从未售出）或 `SOURCE_UNRESOLVED`（归属本批次但单件来源待定，须复审成色）。");
    }

    private static void registerResponseAndViewSchemas() {
        s("BuyerOrderLineResponseDTO", "买家视角订单商品行", "面向买家展示的订单行成交快照（自动剥离内部代发供应商标识与采购成本）。");
        s("FinanceOrderLineResponseDTO", "商家/平台财务视角订单商品行", "面向授权商家、管理员或平台对账角色展示的订单行（按权限包含供应商与采购成本分）。");
        s("CheckoutPreviewResponseDTO", "采购结算预览响应", "服务端权威计算的商品明细、行级计价解释、运费、总额分及绑定资源版本号快照。");
        s("LinePricingResponseDTO", "结算行计价依据明细", "逐行披露命中的阶梯阈值、单价分、同店混批豁免状态及计价规则说明。");
        s("DeliveryResponseDTO", "订单交付地址或自提网点快照", "固化在订单或预览单中的快递收件信息（平台非订单岗自动脱敏）或门店自提网点快照。");
        s("RefundBudgetResponseDTO", "订单退款预算守恒账本", "按订单行与运费维度实时记录申请冻结中及已退金额/件数，严防并发或分批超额退款。");
        s("TradeOrderResponseDTO", "买家交易订单详情响应", "买家视角完整交易订单（含订单状态、支付状态、行级已发/已收件数及退款预算）。",
                "state",
                "交易订单主状态：`PENDING_PAYMENT`（待支付）、`CLOSING`（超时关单核实中）、`ACTIVE`（已付款履约中）、`COMPLETED`（已完成）、`CANCELLED`（已取消关闭）或 `PAYMENT_EXCEPTION`（迟到收款待冲正）。");
        s("FinanceOrderResponseDTO", "商家/平台财务交易订单响应", "商家工作台与平台财务/运营视角的交易订单详情（含代发行供应商字段与脱敏控制）。",
                "state",
                "交易订单主状态：`PENDING_PAYMENT`、`CLOSING`、`ACTIVE`、`COMPLETED`、`CANCELLED` 或 `PAYMENT_EXCEPTION`。");

        s("CommandResponsesAfterSalesCase", "售后与争议单响应", "记录售后类型、申请原因、行级退货退款分摊、退货物流单号及全流程审批时间线。",
                "state",
                "售后单状态：`APPLIED`（待商家初审）、`REJECTED`（初审驳回）、`DISPUTED`（平台仲裁中）、`RETURN_REQUIRED`（待买家退货）、`RETURN_IN_TRANSIT`（退货在途待验货）、`APPROVED`（已批准待退款）、`REFUNDING`（退款执行中）、`REFUNDED`（已退款完结）或 `CLOSED`（已关闭）。",
                "type", "售后申请类型：`REFUND_ONLY`（仅退款）或 `RETURN_REFUND`（退货退款）。");
        s("CommandResponsesAllocation", "售后退款金额与件数分摊明细", "记录本笔售后在各订单行上锁定的退货件数、货款分摊金额分及退还运费金额分。");
        s("CommandResponsesAppointment", "清仓现场看货预约单响应", "记录买家看货申请留言、期望时间、商家接待回复及当前预约状态。",
                "state", "看货预约状态：`REQUESTED`（待商家回复）、`ACCEPTED`（已确认接待）、`REJECTED`（已婉拒）或 `CANCELLED`（已取消）。");
        s("CommandResponsesAssetLine", "清仓批次资产清单明细项", "清仓批次所含单类实物资产的编号、名称、数量与计量单位。");
        s("CommandResponsesCart", "批发进货车聚合响应", "买家进货车内保存的批发挂牌选购项列表及当前聚合版本号。");
        s("CommandResponsesCategory", "平台标准商品类目响应", "商品类目的编码、中文名称、父级编码、适用交易板块、排序号与启用状态。",
                "code", "商品类目唯一编码（如 `APPAREL`、`ELECTRONICS`）。");
        s("CommandResponsesClearanceLot", "企业清仓批次详情响应", "清仓批次的销售方式、一口价分、资产清单、结构化瑕疵披露及仓配履约配置。");
        s("CommandResponsesDisclosure", "企业清仓瑕疵与交易条款披露响应", "对外公示的清仓商品成色、已知瑕疵、出厂年份、所在地、实拍图及交接售后条款。");
        s("CommandResponsesEvidence", "受控业务凭证元数据响应", "上传成功后返回的凭证唯一 ID、媒体类型、业务用途、字节大小与 SHA-256 校验值。");
        s("CommandResponsesInventoryItem", "商品本地库存聚合响应", "记录在库总量、未结订单预占量、累计已售量及清仓返仓配额状态。");
        s("CommandResponsesInvoiceProfile", "买家常用发票抬头响应", "保存的个人或企业开票抬头、税号、收票邮箱及专票银行注册信息。",
                "state", "发票抬头状态：`ACTIVE`（正常可用）或 `DELETED`（已删除）。");
        s("CommandResponsesInvoiceRequest", "自营订单发票申请单命令响应", "记录订单实付净额开票申请、蓝票号码/凭证及退款触发的红冲登记状态。",
                "state",
                "发票状态：`REQUESTED`（待开票）、`ISSUED`（已开蓝票）、`REJECTED`（已驳回）、`RED_FLUSH_REQUIRED`（已退款待红冲）或 `RED_FLUSHED`（已完成红冲）。");
        s("CommandResponsesItem", "进货车商品条目快照", "进货车内单条批发商品的挂牌 ID、所属商家、数量、勾选状态及加购时所见挂牌版本。");
        s("CommandResponsesListing", "目录商品挂牌记录响应", "连接清仓批次或批发商品与公开目录的发布审核及库存关联聚合。",
                "state", "挂牌生命周期状态：`PENDING_REVIEW`（待平台审核）、`PUBLISHED`（已审核上架可售）、`REJECTED`（审核驳回）或 `SUSPENDED`（已下架）。");
        s("CommandResponsesMerchant", "入驻商家主体档案响应", "商家的法定名称、营业资质引用、卖家身份、准入状态、收款主体及成员角色映射。",
                "state", "商家经营状态：`APPLIED`（待准入审核）、`ACTIVE`（正常经营）、`REJECTED`（准入驳回）或 `SUSPENDED`（暂停经营）。");
        s("CommandResponsesMixedBatchPolicy", "店铺批发混批门槛策略响应", "定义同店混批组的门槛类型（件数/金额分）、最低达标值及是否豁免单品起订量。");
        s("CommandResponsesPaymentOrder", "交易支付指令单响应", "记录订单支付渠道、应付金额分、渠道交易流水号、付款时间及水单核验时限。",
                "state", "支付单状态：`PENDING`（待支付/待核验）、`SUCCEEDED`（确认实收成功）或 `CLOSED`（确认未付关闭或关单后迟到收款留痕）。");
        s("CommandResponsesPaymentVoucher", "对公银行转账水单凭证响应", "记录买家提交的银行回单图片凭证列表、汇款附言、财务核验人及核验状态。",
                "state", "银行水单状态：`SUBMITTED`（待财务核验）、`APPROVED`（核验实收通过）、`REJECTED`（核实未到账驳回）或 `CLOSED`（随支付单关闭）。");
        s("CommandResponsesPickupPoint", "商家线下门店自提网点响应", "门店自提网点的名称、详细地址、联系电话、营业时间与启用状态。");
        s("CommandResponsesQuotation", "清仓议价报价单响应", "记录清仓询价件数、商家签发总价分、有效期、关联成单号及议价状态。",
                "state",
                "议价单状态：`REQUESTED`（待商家报价）、`ISSUED`（商家已报价待买家确认）、`ACCEPTED`（买家已接受可转单）、`CONSUMED`（已生成正式订单）或 `WITHDRAWN`（已撤回关闭）。");
        s("CommandResponsesReconciliation", "资金流水窗口对账报告响应", "记录对账商家、账期起止、渠道、比对收退款笔数、平账状态及逐条差异说明。",
                "status", "对账结果状态：`MATCHED`（账实完全一致）或 `MISMATCH_DETECTED`（存在金额、笔数或状态差异）。");
        s("CommandResponsesRefundOrder", "订单退款单响应", "记录售后或迟到冲正退款金额分、发起人、独立复核授权人、结算渠道及渠道退款状态。",
                "state",
                "退款单状态：`REQUESTED`（待独立财务复核执行）、`EXECUTING`（渠道退款受理处理中）、`UNKNOWN`（渠道网络异常待查单核实）、`ABNORMAL`（原路退款异常待线下收口）、`SUCCEEDED`（退款确认到账）或 `CANCELLED`（未执行已取消）。");
        s("CommandResponsesRoleBinding", "用户角色授权绑定响应", "记录用户在平台或指定商家作用域下绑定的角色 ID 及启用状态。");
        s("CommandResponsesRoleDefinition", "自定义角色定义响应", "记录角色编码、中文名称、所属作用域类型及包含的受控权限码集合。",
                "code", "角色在所属作用域内的唯一标识编码。");
        s("CommandResponsesShipment", "发货包裹与自提单响应", "记录快递包裹或门店自提单的各行发货件数、累计签收件数、运单号及改单留痕。",
                "state",
                "包裹履约状态：`SHIPPED`（快递已发出在途）、`READY`（门店已备货待自提）、`PARTIALLY_RECEIVED`（部分签收）、`RECEIVED`（已全部签收/自提核销）或 `CANCELLED`（待提全额退款已取消）。");
        s("CommandResponsesStorefront", "商家公开店铺主页配置响应", "商家的店铺名称、Logo 凭证、简介、客服电话及默认自提地址。");
        s("CommandResponsesSupplier", "合作代发供应商档案响应", "商家名下代发供应商的基础联系资料、启用状态、门户成员及 API 密钥展示前缀（不含明文与哈希）。",
                "state", "合作供应商状态：`ACTIVE`（正常启用）或 `DISABLED`（已停用）。");
        s("CommandResponsesTier", "批发阶梯单价档位响应", "起批数量阈值与对应单件批发价格（整数分）。");
        s("CommandResponsesTimelineEntry", "售后审批与流转时间线节点", "按时间顺序记录售后单每次操作的角色、操作人、动作编码、目标状态与备注。");
        s("CommandResponsesUserAccount", "平台用户账号信息响应", "用户账号唯一 ID、登录名、启用状态及持有的平台级内置角色集合。");
        s("CommandResponsesWechatShippingSync", "微信支付发货信息同步单响应", "跟踪微信支付订单包裹上传微信发货管理接口的状态、重试次数、追踪号及错误信息。",
                "state",
                "微信发货同步状态：`PENDING`（待上传或退避重试）、`SYNCED`（已成功同步）、`FAILED`（暂态失败待重试）、`DEAD`（重试耗尽待人工核查）、`SKIPPED_NON_WECHAT` 或 `SKIPPED_NOT_CONFIGURED`。");
        s("CommandResponsesWholesaleOffer", "批发商品（SKU）详情响应", "批发商品的 SPU/SKU、阶梯价、起订步长、规格字典、图文详情及仓配代发配置。");

        s("ReadResponsesAfterSalesPools", "订单售后各来源池可退上限快照",
                "按后端权威策略 `RefundTargetPolicy` 实时计算的订单行级各来源池剩余可退数量（已扣除进行中售后与已退款件数）。",
                "lines", "按订单行号映射的来源池剩余可退容量字典（键为 `lineId`）。");
        s("ReadResponsesAfterSalesLinePool", "单个订单行各售后来源池可退容量明细",
                "精确披露单个订单行在整单剩余、已签收池、未发货池及各在途包裹中的可退件数上限与必选来源标记。",
                "received", "该订单行累计已确认签收或门店核销的商品件数（非负整数）。");
        s("ReadResponsesAuditEntry", "不可篡改操作审计日志条目", "每次写命令在事务内原子落库的审计记录，含命令名、操作人、目标聚合与幂等键摘要。");
        s("ReadResponsesDispatchLine", "代发派单商品明细行", "下发给合作供应商的待发商品行（供应商视角自动隐藏内部采购结算单价）。");
        s("ReadResponsesFulfillmentDispatch", "合作供应商代发派单详情", "订单付款后按代发供应商拆分生成的隔离履约单，含实时可发余量与在途待归属件数。",
                "state", "代发派单状态：`PENDING`（待发货）、`PARTIALLY_SHIPPED`（部分发货）、`SHIPPED`（已发齐）或 `CANCELLED`（未发全额退款关闭）。");
        s("ReadResponsesInboxEntry", "本地异步通知收件箱条目", "由 Outbox 可靠投递生成的用户站内业务事件通知记录。");
        s("ReadResponsesInvoice", "自营订单发票查询详情（含红蓝票归档历史）", "包含当前发票申请状态、红冲金额待核实标记及历次蓝票/红票归档文档列表。",
                "state", "发票状态：`REQUESTED`、`ISSUED`、`REJECTED`、`RED_FLUSH_REQUIRED` 或 `RED_FLUSHED`。");
        s("ReadResponsesInvoiceDocument", "归档电子发票文档条目", "单张已归档电子蓝票或红字冲销发票的票号、金额分、PDF 凭证 ID 与核验时间。");
        s("ReadResponsesLoginResult", "登录或注册会话签发响应", "包含当前用户唯一 ID、平台级角色集合及后续请求携带的 Bearer 会话令牌。");
        s("ReadResponsesOutboxEvent", "事务性可靠事件发件箱条目（仅 ADMIN）", "与领域状态同事务写入的异步领域事件记录，仅向超级管理员暴露脱敏接收人载荷。",
                "state", "发件箱投递状态：`NEW`（待投递）或 `SENT`（已完成投递）。");
        s("ReadResponsesPrepay", "微信小程序 JSAPI 调起支付参数响应", "供小程序前端直接传入 `wx.requestPayment` 的签名时间戳、随机串与预付包参数。");
        s("ReadResponsesReviewRecord", "平台准入与商品独立审核记录", "固化保存每次商家准入、卖家类型调整及商品挂牌审核的结论、原因与当时业务快照 JSON。");
        s("ReadResponsesTrackingEvent", "物流轨迹时间轴单条节点", "单次揽收、分拨中转、派件或签收事件的发生时间、所在地点、状态码与描述。");
        s("ReadResponsesTrackingResult", "包裹物流轨迹查询结果", "汇总包裹运单号、承运商编码、数据源通道、当前物流状态及轨迹节点列表。",
                "state", "物流轨迹综合状态：如 `IN_TRANSIT`（运输中）、`DELIVERED`（已签收）等网关标准状态。");
        s("ReadResponsesWaybillResult", "电子面单取号与热敏打印载荷响应", "返回外部面单网关或沙箱分配的真实运单号、面单单据 ID 及热敏标签打印原始内容。");

        s("EnrichedAFTER_SALESBuyer", "买家售后列表聚合增强视图（enrich=true）",
                "在买家售后单基础上单次批量附带关联脱敏订单摘要（`_order`）与退款单摘要（`_refund`）。");
        s("EnrichedAFTER_SALESStaff", "商家/平台售后列表聚合增强视图（enrich=true）", "在售后单基础上按商家或独立平台仲裁权限附带订单、退款单及历史包裹/盘点核查候选项。");
        s("EnrichedLISTINGSBuyer", "买家侧挂牌聚合增强视图（enrich=true）", "在挂牌记录基础上附带公开商品详情、商家名称与卖家身份标签。");
        s("EnrichedLISTINGSStaff", "商家/平台挂牌管理聚合增强视图（enrich=true）", "在挂牌记录基础上批量附带商品详情、授权库存快照、店铺状态及清仓找回件成色复审标记。");
        s("EnrichedMERCHANTSBuyer", "公开商家聚合增强视图", "在商家档案基础上附带店铺主页名称、Logo、客服电话与启用中的自提网点计数。");
        s("EnrichedMERCHANTSStaff", "平台商家治理聚合增强视图（enrich=true）", "面向平台审核员一次性返回商家准入档案、店铺配置详情及该店启用中的自提网点总数。");
        s("EnrichedQUOTESBuyer", "买家清仓议价单聚合增强视图（enrich=true）", "在议价单基础上附带对应清仓批次标题、计量单位及公开披露摘要。");
        s("EnrichedQUOTESStaff", "商家清仓议价管理聚合增强视图（enrich=true）", "面向商家报价员在议价单基础上批量附带关联清仓批次完整详情与单位。");
        s("EnrichedPAYMENTSStaff", "平台/商家收款单列表聚合增强视图（enrich=true）",
                "在支付指令单基础上单事务批量附带非敏感所属商家显示名称（`_merchantName`）与卖家身份编码（`_sellerType`），覆盖自营及停用历史商家且不暴露商家审核或 PII 字段。",
                "state", "支付单状态：`PENDING`（待支付/待核验）、`SUCCEEDED`（确认实收成功）或 `CLOSED`（确认未付关闭或关单后迟到收款留痕）。");
        s("EnrichedVOUCHERSStaff", "平台对公银行水单列表聚合增强视图（enrich=true）",
                "在对公银行转账水单基础上单事务批量附带非敏感所属商家显示名称（`_merchantName`）与卖家身份编码（`_sellerType`），不暴露商家审核或 PII 字段。",
                "state", "银行水单状态：`SUBMITTED`（待财务核验）、`VERIFIED`（核验实收通过）、`REJECTED`（核实未到账驳回）或 `CLOSED`（随支付单关闭）。");
        s("EnrichedREFUNDSStaff", "平台/商家退款执行台账聚合增强视图（enrich=true）",
                "在退款单基础上单事务批量附带非敏感所属商家显示名称（`_merchantName`）与卖家身份编码（`_sellerType`），覆盖自营及停用历史商家且不暴露商家审核或 PII 字段。",
                "state",
                "退款单状态：`REQUESTED`（待独立财务复核执行）、`EXECUTING`（渠道退款受理处理中）、`UNKNOWN`（渠道网络异常待查单核实）、`ABNORMAL`（原路退款异常待线下收口）、`SUCCEEDED`（退款确认到账）或 `CANCELLED`（未执行已取消）。");
        s("EnrichedRECONCILIATIONStaff", "平台渠道对账记录聚合增强视图（enrich=true）",
                "在对账报告基础上单事务批量附带非敏感对账商家显示名称（`_merchantName`）与卖家身份编码（`_sellerType`），覆盖自营及停用历史商家且不暴露商家审核或 PII 字段。",
                "status", "对账结果状态：`MATCHED`（账实完全一致）或 `MISMATCH_DETECTED`（存在金额、笔数或状态差异）。");
        s("EnrichedINVOICESStaff", "平台/商家自营开票列表聚合增强视图（enrich=true）",
                "在开票申请记录基础上单事务批量附带非敏感所属商家显示名称（`_merchantName`）与卖家身份编码（`_sellerType`），不暴露商家审核或 PII 字段。",
                "state",
                "发票状态：`REQUESTED`、`ISSUED`、`REJECTED`、`RED_FLUSH_REQUIRED`、`RED_FLUSH_PENDING_VERIFICATION` 或 `RED_FLUSHED`。");
        s("EnrichedROLE_BINDINGSStaff", "平台/商家角色绑定列表聚合增强视图（enrich=true）",
                "在角色绑定记录基础上单事务按页去重批量附带非 PII 成员登录账号名（`_ownerLogin`）与账号状态编码（`_ownerStatus`），仅覆盖当前已授权作用域下的绑定行且绝不暴露密码哈希、微信 OpenID、手机号或跨作用域平台角色。");
    }

    private static void f(String name, String description) {
        if (COMMON_FIELDS.put(name, description) != null) {
            throw new IllegalStateException("通用字段字典重复注册: " + name);
        }
    }

    private static void registerCommonFields() {
        // 1. 核心标识、版本与租户归属
        f("id", "当前业务聚合或资源的全局唯一主键 ID。");
        f("version", "聚合当前乐观锁版本号（从 0 递增，并发写入靠 CAS 防覆盖）。");
        f("expectedVersion", "调用方读取到的目标聚合乐观锁版本号；若服务端版本已推进则返回 `409 VERSION_CONFLICT`。");
        f("expectedContentVersion", "审核员在界面核验的商品挂牌内容版本号；若送审后商品内容或盘点版本已变更则拦截审批。");
        f("contentVersion", "商品挂牌内容修订版本号（每次修改披露、价格或盘点找回件时递增）。");
        f("listingVersion", "公开目录挂牌聚合当前的乐观锁版本号。");
        f("seenVersion", "买家将该商品加入或更新进货车时所见的商品挂牌版本号，用于结算前检测改价或改版。");
        f("lotVersion", "签发清仓报价时绑定的清仓批次版本号。");
        f("targetVersion", "生成审核记录时目标聚合所处的版本号。");
        f("aggregateVersion", "触发该领域事件时源聚合所处的版本号。");
        f("platformRevision", "当前用户平台级角色与权限的单调递增修订号。");
        f("revision", "当前用户在该商家作用域内权限绑定的单调递增修订号。");
        f("boundVersions", "结算预览生成时绑定的关键关联聚合版本号字典（键为资源标识，值为版本号，下单时逐项复核零漂移）。");

        f("ownerId", "资源归属用户账号 ID（交易单据中即为下单买家本人用户 ID）。");
        f("userId", "目标平台用户账号唯一 ID。");
        f("buyerUserId", "订单所属采购买家用户账号 ID。");
        f("actorId", "执行本次业务操作的认证账号或供应商主体标识。");
        f("actorRole", "时间线记录中操作人当时的业务角色（如 `BUYER`、`MERCHANT`、`PLATFORM`）。");
        f("merchantId", "所属入驻商家唯一作用域 ID（所有多租户商家数据均强制校验该归属）。");
        f("supplierId", "合作一件代发供应商唯一 ID。");
        f("listingId", "目录商品挂牌唯一 ID（`Listing.id`，对外浏览、加购、预览与审核统一使用此标识）。");
        f("targetId", "挂牌、审核记录、审计或收件箱所指向的目标业务聚合 ID。");
        f("targetType", "审计或审核记录指向的目标聚合类型名称（如 `MERCHANT`、`CLEARANCE_LISTING`、`WHOLESALE_LISTING`）。");
        f("aggregateId", "产生领域事件的源业务聚合唯一 ID。");
        f("aggregateType", "产生领域事件的源业务聚合类型编码。");
        f("stockId", "独立库存聚合唯一 ID（取自 `Listing.stockId()`，严禁假定其永远等于 `listingId`）。");
        f("lotId", "企业清仓批次聚合唯一 ID（`ClearanceLot.id`）。");
        f("offerId", "批发商品聚合唯一 ID（`WholesaleOffer.id`）。");
        f("spuId", "批发标准产品编码（SPU），同一款式不同颜色尺码的多规格批发商品共享同一 `spuId`。");
        f("skuCode", "商家内部商品规格编码（SKU 条码或货号）。");
        f("supplierSkuCode", "合作代发供应商侧对应的内部货号或条码（仅对授权商家、供应商与平台对账可见）。");
        f("mixedGroupId", "绑定的同店混批门槛策略组 ID；为空字符串表示不参与跨 SKU 混批。");
        f("checkoutQuoteId", "由 `checkout.preview` 生成的有效结算预览单唯一 ID。");
        f("quotationId", "清仓议价报价单唯一 ID；非议价直购时为空字符串或省略。");
        f("appointmentId", "清仓现场看货预约单唯一 ID。");
        f("orderId", "关联交易订单唯一 ID（`TradeOrder.id`）。");
        f("lineId", "交易订单内的商品明细行唯一行号（如 `\"1\"`、`\"2\"`）。");
        f("paymentId", "关联支付指令单唯一 ID（`PaymentOrder.id`）。");
        f("voucherId", "买家提交的对公银行转账水单记录唯一 ID（`PaymentVoucher.id`）。");
        f("refundId", "关联退款单唯一 ID（`RefundOrder.id`）。");
        f("afterSalesId", "关联售后与争议单唯一 ID（`AfterSalesCase.id`）。");
        f("shipmentId", "关联履约发货包裹或门店自提单唯一 ID（`Shipment.id`）。");
        f("dispatchId", "合作供应商一件代发派单唯一 ID（`FulfillmentDispatch.id`）。");
        f("waybillId", "电子面单网关返回的电子面单单据唯一标识。");
        f("syncId", "微信支付发货信息同步记录唯一 ID（格式通常为 `wxship_<shipmentId>`）。");
        f("profileId", "买家常用发票抬头档案唯一 ID；新建保存时可省略由服务端生成。");
        f("invoiceId", "自营订单电子发票申请单唯一 ID（`InvoiceRequest.id`）。");
        f("evidenceId", "通过 `evidence.upload` 上传生成的受控业务凭证文件唯一 ID。");
        f("evidenceIds", "关联的受控业务凭证文件 ID 列表（如实拍图、水单回单或售后举证图片）。");
        f("redFlushEvidenceId", "财务上传的红字冲销电子发票 PDF 凭证 ID（可选）。");
        f("refundReceiptEvidenceId", "核定历史多包裹退款归属时提交的原退款银行/渠道回单凭证 ID。");
        f("carrierEvidenceId", "核定历史多包裹退款归属时提交的承运商退回或签收物流凭证 ID。");
        f("physicalEvidenceId", "平台仲裁员现场实盘清仓库存时本人上传的实物盘点照片凭证 ID。");
        f("originalEvidenceId", "清仓批次找回件核对时引用的原始仓库入库单凭证 ID（`WAREHOUSE_RECEIPT` 用途）。");
        f("pickupPointId", "商家线下门店自提网点唯一 ID。");
        f("roleId", "平台或商家自定义/预设角色定义唯一 ID。");
        f("requestId", "服务端为每次 HTTP 请求生成的全局唯一追踪 ID，可用于日志检索与排障。");
        f("txOutcome",
                "服务端权威事务结果：COMMITTED（已原子提交或命中已提交幂等回执）、REJECTED（事务明确业务拒收且未落库）、UNKNOWN（结果未知，客户端必须保留原幂等键并查单或受控重试）。");
        f("replayed", "是否为同一幂等键命中历史已提交回执的幂等重放响应（true 表示重放，false 表示本次新提交）。");
        f("idempotencyKey", "本次检索对应的原始写命令 `Idempotency-Key` 幂等键。");
        f("resultId", "命中已提交回执时的目标业务聚合主键 ID（未命中回执时为 `null`）。");
        f("resultType", "命中已提交回执时的聚合类型编码（如 `ORDER`、`PAYMENT`；未命中时为 `null`）。");
        f("resultState", "命中已提交回执时结果聚合快照记录的业务状态（无状态或未命中时为 `null`）。");
        f("committedAt", "该幂等回执在服务端原子提交落库的 UTC ISO-8601 时间戳（未命中时为 `null`）。");
        f("serverNow", "服务端本次只读查询时刻的权威 UTC ISO-8601 时间戳。");
        f("quoteStatus",
                "仅在 `order.place` 未命中回执且传入 `quoteId` 时返回的结算预览单状态（`ACTIVE` / `EXPIRED_UNCLAIMED` / `CLAIMED` / `UNKNOWN`），其余场景为 `null`。");
        f("requestKey", "写命令审计日志中记录的幂等键标识或外部业务单号摘要。");

        // 2. 金额与计价字段（全部明确注明：人民币整数分）
        f("amountCents", "业务发生金额（单位：人民币整数分，大于 0）。");
        f("priceCents", "商品基准销售价格（单位：人民币整数分；整批清仓为整批一口价，按件清仓或批发为单件价）。");
        f("unitOrLotPriceCents", "清仓商品价格（单位：人民币整数分；`saleMode=TAKE_ALL` 时为整批打包总价，`PIECE` 时为单件清仓价）。");
        f("unitPriceCents", "命中的单件成交批发价或阶梯单价（单位：人民币整数分）。");
        f("goodsCents", "不含运费的商品货款金额（单位：人民币整数分）。");
        f("goodsTotalCents", "清仓议价单核定的商品货款总价（单位：人民币整数分，不含运费）。");
        f("deliveryFeeCents", "商品配置的固定物流运费金额（单位：人民币整数分，免运费为 `0`；门店自提结算时运费计 `0`）。");
        f("freightCents", "订单或分摊核定的物流运费金额（单位：人民币整数分）。");
        f("totalCents", "订单应付总金额，恒等于 `goodsCents + freightCents`（单位：人民币整数分）。");
        f("lineSubtotalCents", "进货车单行按当前选中数量与命中阶梯单价折算的货款小计（单位：人民币整数分）。");
        f("selectedGoodsCents", "该店铺分组下当前已勾选可结算商品的货款合计（单位：人民币整数分，不含运费）。");
        f("supplierCostCents", "商家与合作代发供应商约定的单件内部供货结算成本价（单位：人民币整数分；对买家与无对账权限人员严格隐藏或置 `null`）。");
        f("paidCents", "对账流水行中的实收金额，或退款预算账本中各订单行已确认退出的货款金额字典（单位：人民币整数分）。");
        f("refundedCents", "累计已确认退回买家的金额（单位：人民币整数分）。");
        f("cents", "售后单在各订单行上锁定的应退货款分摊字典（键为 `lineId`，值为人民币整数分）。");
        f("heldCents", "退款预算账本中各订单行当前被进行中售后冻结的货款金额字典（键为 `lineId`，值为人民币整数分）。");
        f("freightHeld", "退款预算账本中当前被进行中售后冻结的运费金额（单位：人民币整数分）。");
        f("freightPaid", "退款预算账本中累计已确认退还给买家的运费金额（单位：人民币整数分）。");
        f("actualRedAmountCents", "财务登记红字发票时实际冲销的含税金额（单位：人民币整数分，用于核验是否足额红冲）。");
        f("paidGmvCents", "统计窗口内按上海自然日与渠道实收时间汇总的正常成交订单实付 GMV 总额（单位：人民币整数分）。");
        f("confirmedPaymentCents", "统计窗口内全部已确认到账收款总额，含迟到收款（单位：人民币整数分）。");
        f("netPaidCents", "统计窗口内有效成交实收减去已成功退款后的净资金流入额（单位：人民币整数分）。");
        f("unitCostCents", "供应商代发对账行中的单件参考采购成本（单位：人民币整数分；未配置成本时为 `null`）。");
        f("shippedCostCents", "代发对账行按净已发件数折算的参考采购成本（单位：人民币整数分；缺单价时为 `null`）。");
        f("receivedCostCents", "代发对账行按净已签收件数折算的参考采购成本（单位：人民币整数分；缺单价时为 `null`）。");
        f("estimatedShippedCostCents", "代发对账汇总范围内全部净已发商品的参考采购总成本（单位：人民币整数分；含任一缺价行时为 `null`）。");
        f("estimatedReceivedCostCents", "代发对账汇总范围内全部净已签收商品的参考采购总成本（单位：人民币整数分；含任一缺价行时为 `null`）。");

        // 3. 数量、库存、混批与阶梯字段（整数单位）
        f("quantity", "商品采购、询价、盘点或资产明细的正整数数量（按商品计量单位计；进货车单品置 `0` 表示删除）。");
        f("delta", "库存手工调整或进货车批量变更时的正负整数增减件数。");
        f("stock", "创建批发商品时初始化的本地可售在库件数（非负整数）。");
        f("onHand", "仓库当前物理在库总件数（包含已被未完结订单锁定的预占件数，非负整数）。");
        f("reserved", "当前已被待支付或待发货订单原子预占锁定的库存件数（非负整数）。");
        f("sold", "历史累计已完成出库/核销的售出总件数（非负整数）。");
        f("available", "当前实时可供新订单购买的剩余库存件数（`onHand - reserved`，非负整数）。");
        f("replenishable", "是否允许补货增加库存（常规批发为 `true`，唯一性企业清仓批次通常为 `false`）。");
        f("refundRestockQuota", "清仓商品因售后退货已核实可重新上架恢复销售的返仓配额件数。");
        f("frozenLegacyRestockQuota", "历史遗留清仓售后中待平台独立实盘核实后才允许释放的冻结返仓件数。");
        f("countedOnHand", "平台仲裁员现场清点确认的实际仓内在库总件数（非负整数）。");
        f("releaseLimit", "当前清仓售后行最多允许核实释放的历史返仓件数上限。");
        f("minOrderQty", "单品最低起订量（MOQ，正整数；未满足同店混批豁免时单 SKU 采购量不得低于此值）。");
        f("purchaseStep", "采购数量递增步长（正整数，如整手/整箱 `5` 件一加；即使混批豁免起订量仍须满足步长倍数）。");
        f("threshold", "批发阶梯价生效的最低采购件数阈值（正整数，如满 `50` 件享二档价）。");
        f("matchedTierThreshold", "本次计价实际命中的批发阶梯起批数量阈值（未命中阶梯或清仓场景为 `0`）。");
        f("thresholdType", "同店混批门槛计算方式：`QUANTITY`（按混批组内商品总件数）或 `AMOUNT`（按混批组内商品总金额分）。");
        f("minimum", "同店混批政策要求的最低达标数值（`QUANTITY` 时为总件数，`AMOUNT` 时为人民币整数分）。");
        f("current", "买家进货车在当前混批组内已勾选商品累计达到的件数或金额分。");
        f("shortfall", "距离达成当前同店混批门槛还差的数量或金额分（已达标时为 `0`）。");
        f("quantityUnit", "按件数混批（`thresholdType=QUANTITY`）时强制统一的计量单位名称（如 `件`、`箱`）。");
        f("waiveSkuMinimum", "达成同店混批门槛且选购至少 2 个同组 SKU 时，是否豁免单个 SKU 的最低起订量（`minOrderQty`）。");
        f("skuMinimumWaived", "当前进货车分组是否已实际触发单 SKU 起订量混批豁免。");
        f("unitConflict", "进货车同混批组内是否存在计量单位不一致的商品冲突。");
        f("satisfied", "当前进货车混批组是否已满足最低混批门槛要求。");
        f("unit", "商品销售与库存计量的中文单位名称（如 `件`、`批`、`台`、`箱`）。");
        f("quantities", "按订单行号映射的正整数件数字典（键为 `lineId`，值为本次发货、售后或归属的件数）。");
        f("cumulative", "买家确认收货时按订单行提交的截至当前累计实收件数字典（键为 `lineId`，单调不减）。");
        f("shipped", "按订单行累计已发出的商品件数字典（键为 `lineId`，值为整数件数）。");
        f("received", "按订单行累计已确认签收/核销的商品件数字典（键为 `lineId`，值为整数件数）。");
        f("refunded", "代发派单中按订单行统计的归属本派单已退件数字典（键为 `lineId`）。");
        f("inTransitRefunded", "该包裹在途期间发生退货退款已核减的按行件数字典（键为 `lineId`），签收上限会自动扣除此数量。");
        f("heldQty", "退款预算账本中各订单行当前被进行中售后冻结的件数字典（键为 `lineId`）。");
        f("paidQty", "退款预算账本中各订单行累计已完成退款的件数字典（键为 `lineId`）。");
        f("frozenUnshippedQty", "退款预算账本中冻结在未发货池的按行件数字典（键为 `lineId`）。");
        f("unshippedRefundedQty", "退款预算账本中已从待发货余量中直接退掉的按行件数字典（键为 `lineId`），发货时自动扣减应发量。");
        f("frozenByShipment", "按包裹 ID 与订单行号二级映射的在途包裹冻结退货件数（防止同一包裹并发超退）。");
        f("inTransitRefundedQty", "按包裹 ID 与订单行号二级映射的已完成在途包裹退款件数。");
        f("shippableQty", "代发派单各行扣除已发、已退与冻结后当前实际可发出的剩余件数字典（或对账行中的可发件数）。");
        f("pendingUnshippedQty", "代发派单或对账行中当前处于未发货售后冻结中的件数。");
        f("pendingAttributionQty", "历史多包裹退款尚未完成具体包裹归属前暂时冻结的待核定件数。");
        f("orderedQty", "订单行原始下单采购件数。");
        f("shippedQty", "对账明细中统计的毛已发件数。");
        f("receivedQty", "对账或自提预览中统计的已签收件数。");
        f("refundedQty", "对账明细中归属该代发行的已退款件数。");
        f("netShippedQty", "扣除归属退货退款件数后的净有效发货件数。");
        f("netReceivedQty", "扣除归属退货退款件数后的净有效签收件数。");
        f("shipmentQty", "当前待核销门店自提包裹内包含的该行商品件数。");
        f("unitNumber", "订单行或清仓资产行内的从 1 开始的单件序号（用于逐件实物溯源）。");
        f("selectedCount", "进货车该店铺分组下当前已勾选的商品总行数或总件数。");
        f("rowCount", "对账报表或导入批次包含的明细总行数。");
        f("refundedOrderCount", "供应商对账范围内涉及有效代发行退款的独立订单笔数。");

        // 4. 账户、权限、商家与店铺资料
        f("login", "用户登录账号名（全局唯一）。");
        f("password", "用户登录明文密码（仅在注册/登录 HTTPS 请求体中传输，服务端绝不落库明文或回显）。");
        f("token", "服务端签发的 Bearer 会话访问令牌，后续请求置于 `Authorization: Bearer <token>`。");
        f("confirmation", "高危自助注销确认字符串，必须精确传入 `DELETE`。");
        f("enabled", "资源或账号当前是否处于启用状态（`true` 启用，`false` 停用）。");
        f("owner", "当前登录用户是否为该商家的创建者/主账号（`ownerId`）。");
        f("platformRoles", "用户持有的平台级内置角色编码列表（如 `ADMIN`、`REVIEWER`、`FINANCE`、`SUPPORT`）。");
        f("roles", "用户在目标作用域下被授予的预设角色编码集合。");
        f("permissions", "经实时聚合计算出的细粒度受控权限码集合（均源自 `PermissionCatalog`，如 `merchant.order.ship`）。");
        f("scopeType", "角色或授权绑定的作用域层级：`PLATFORM`（全平台级）或 `MERCHANT`（单商家租户级）。");
        f("scopeId", "当 `scopeType=MERCHANT` 时绑定的商家 ID；`PLATFORM` 级角色绑定为空字符串 `\"\"`。");
        f("scope", "看板或查询当前生效的数据隔离作用域（如 `platform`、`merchant`）。");
        f("workspaces", "当前登录账号有权进入的前端工作台标识列表（如 `BUYER`、`MERCHANT`、`SUPPLIER`、`PLATFORM`）。");
        f("merchants", "当前账号拥有成员身份或主账号归属的商家作用域摘要列表。");
        f("suppliers", "当前账号作为启用成员绑定的合作代发供应商作用域摘要列表。");
        f("members", "商家内部成员账号 ID 到其所持商家角色编码列表的映射字典。");
        f("memberUserIds", "绑定至该合作代发供应商门户的平台用户 ID 列表。");
        f("legalName", "企业或个体工商户营业执照登记的法定主体全称。");
        f("qualificationRef", "入驻商家上传的营业执照及相关行业资质凭证文件 ID。");
        f("selfOperated", "是否为平台公司直营主体商家（与 `sellerType == SELF_OPERATED` 同步）。");
        f("sellerType", "商家卖家身份类型（`SELF_OPERATED` 自营 / `FACTORY` 源头工厂 / `MERCHANT` 普通商行）。");
        f("payeeRef", "平台准入核定的订单合法收款主体或银行专户路由标识（严禁跨收款主体混单支付）。");
        f("shopName", "公开展示的商家店铺名称。");
        f("merchantName", "商品或订单所属商家的公开店铺名称（未配店铺名时回退法定名称）。");
        f("logoRef", "商家店铺品牌 Logo 图片凭证 ID。");
        f("intro", "商家店铺主营业务与实力简介。");
        f("servicePhone", "店铺对外公示的售后与采购咨询联系电话。");
        f("pickupAddress", "店铺主页公示的默认线下提货点概览地址。");
        f("pickupPoints", "该商家当前启用中的线下门店自提网点列表。");
        f("businessHours", "门店自提网点对外接待提货的营业时间说明（如 `周一至周六 09:00-18:00`）。");
        f("contactName", "合作供应商或业务网点的日常对接联系人姓名。");
        f("contactPhone", "门店自提网点或合作供应商的联系电话。");
        f("supplierName", "合作一件代发供应商名称。");
        f("apiKeyPrefix", "已签发供应商开放 API 密钥的可视识别前缀（不含敏感明文）。");
        f("apiKey", "新签发或轮换生成的供应商开放接口完整明文密钥（仅签发当次响应返回一次，请立即妥善保存）。");

        // 5. 商品、类目、披露、进货车与结算
        f("scene", "所属交易板块场景（`CLEARANCE` 企业清仓 / `WHOLESALE` 常规批发）。");
        f("scenes", "该商品类目允许挂载发布的交易板块集合。");
        f("category", "商品所属平台标准类目编码。");
        f("categories", "商家准入经营的商品类目编码列表，或店铺主营类目列表。");
        f("parentCode", "上级父商品类目编码；一级根类目为空字符串 `\"\"`。");
        f("sortOrder", "商品类目在前台导航中的升序排列权重整数。");
        f("name", "资源中文名称（如类目名、角色名、自提网点名、供应商名或清仓资产名称）。");
        f("title", "商品销售标题、订单行成交商品标题，或增值税发票购方抬头全称。");
        f("description", "批发商品图文规格说明，或物流轨迹节点的详细事件描述。");
        f("images", "商品实拍展示图片凭证 ID 列表（按展示顺序排列，首张作为主图）。");
        f("specs", "批发商品的规格属性键值对字典（如 `{\"颜色\": \"藏青\", \"尺码\": \"XXL\"}`）。");
        f("tiers", "按采购数量递增排列的批发阶梯单价档位列表。");
        f("saleMode", "清仓批次销售模式：`TAKE_ALL`（整批不可拆一口价打包销售）或 `PIECE`（按单件拆零销售）。");
        f("negotiable", "清仓批次是否允许买家发起线上议价询单（`true` 允许议价，`false` 仅按标价直购）。");
        f("assets", "企业清仓批次内包含的实物资产清单列表。");
        f("assetRef", "清仓批次内单类资产的内部台账编号或序列号标识。");
        f("disclosure", "企业清仓商品强制填写的结构化实物成色、瑕疵与交接条款披露对象。");
        f("disclosureSnapshot", "订单成交瞬间固化的商品公开披露或批发规格阶梯 JSON 字符串快照（商品后续改版下架不影响此历史凭证）。");
        f("condition", "清仓货物成色等级编码（如 `NEW_UNUSED` 全新尾货、`LIKE_NEW` 九五新、`GOOD` 正常使用痕迹、`DEFECTIVE` 瑕疵待修）。");
        f("defects", "清仓货物已知外观、功能或包装瑕疵的如实文字披露说明。");
        f("manufactureYear", "清仓设备或货物的出厂/生产年份（四位整数，未知时可为 `null`）。");
        f("publicLocation", "清仓货物当前存放的城市或仓库片区公开位置说明。");
        f("handoverTerms", "清仓货物提货装卸、物流费用承担与现场交接责任条款说明。");
        f("afterSalesTerms", "清仓特殊商品约定的验货期与售后退换边界说明。");
        f("policyVersion", "适用的平台清仓交易披露规范版本号。");
        f("ownershipDeclaration", "卖家对清仓处置资产合法所有权及无权利瑕疵的承诺声明。");
        f("deliveryMethods", "该商品允许买家在结算时选择的交付方式集合（`SHIP` / `PICKUP`）。");
        f("fulfillmentMode", "商品或包裹的仓配履约模式（`COMPANY_WAREHOUSE` 自有仓 / `SUPPLIER_DROPSHIP` 供应商代发）。");
        f("availability", "公开目录商品实时库存状态摘要（如 `IN_STOCK` 有货、`LOW_STOCK` 库存紧张、`OUT_OF_STOCK` 售罄）。");
        f("mixedPolicy", "公开商品详情附带的所属同店混批门槛策略详情（未参与混批时为 `null`）。");
        f("siblingSkus", "同一批发 `spuId` 下可供多规格矩阵切换批量加购的其他已上架兄弟 SKU 列表。");
        f("selected", "进货车中该商品条目是否被勾选参与本轮结算预览。");
        f("purchasable", "进货车中该商品当前是否仍处于上架有效且商家正常可结算状态。");
        f("versionChanged", "商品当前最新挂牌版本相较买家加购时所见版本是否发生过改价或内容变更。");
        f("statusCode", "进货车单行实时可售检查状态码（如 `OK`、`LISTING_UNAVAILABLE`、`OUT_OF_STOCK`、`MOQ_NOT_MET`）。");
        f("merchantActive", "所属商家当前是否处于正常可交易的 `ACTIVE` 状态。");
        f("canCheckout", "进货车该店铺分组下已勾选商品是否全部满足库存、步长与混批门槛，可直接发起结算预览。");
        f("merchantGroups", "进货车按商家自动聚合拆分的结算分组列表（遵循一单一卖家原则）。");
        f("mixedProgress", "进货车当前店铺分组内各混批组的门槛达成进度明细列表。");
        f("selections", "发起结算预览时显式提交的选购挂牌及数量列表。");
        f("fromCart", "本次结算预览是否从批发进货车发起（为 `true` 时，正式下单将在同一事务内精确扣减进货车已买数量）。");
        f("pricingBreakdown", "服务端逐行输出的计价规则命中与费用明细列表。");
        f("priceBasis", "固化在成交订单行中的可读计价依据摘要（如批发阶梯档位、混批豁免或清仓报价单号）。");
        f("ruleCode",
                "服务端计价引擎命中的规则编码（如 `WHOLESALE_TIER`、`WHOLESALE_MIXED_WAIVED`、`CLEARANCE_LOT`、`CLEARANCE_QUOTATION`）。");
        f("explanation", "服务端生成的人类可读单行计价说明文本。");

        // 6. 交付、物流、自提、支付、退款、售后与发票字段
        f("delivery", "订单或结算预览的收货与自提交付信息对象。");
        f("method", "本次订单或包裹采用的交付方式（`SHIP` 快递发货 / `PICKUP` 门店自提）。");
        f("receiver", "收货人或提货联系人姓名（无订单运营权限的平台核款角色查看时自动遮盖为 `***`）。");
        f("phone", "收货人或提货人联系电话（平台列表及非买家/非商家读者自动脱敏中间四位）。");
        f("address", "快递详细收货地址，或门店自提网点的详细街道门牌地址。");
        f("pickupPointName", "订单成交瞬间固化的所选门店自提网点名称快照。");
        f("pickupPointPhone", "订单成交瞬间固化的所选门店自提网点联系电话快照。");
        f("pickupPointHours", "订单成交瞬间固化的所选门店自提网点营业时间快照。");
        f("pickupLocation", "包裹备货存放的具体门店柜台或仓位说明。");
        f("pickupExpiresAt", "门店自提包裹的最晚提货截止时间（ISO-8601 UTC 时间；快递包裹为 `null` 或空）。");
        f("willCompleteOrder", "核销当前自提包裹后，整笔交易订单的所有商品行是否将全部完成交付。");
        f("carrier", "物流快递承运商中文名称（如 `顺丰速运`、`中通快递`）。");
        f("carrierCode", "标准快递承运商简码（如 `SF`、`ZTO`、`YTO`、`JD`），用于电子面单取号、物流轨迹查询及微信发货同步映射。");
        f("trackingNo", "快递承运商真实物流运单号。");
        f("previousCarrier", "运单更正前原录入的承运商名称（未更正过为空字符串）。");
        f("previousTrackingNo", "运单更正前原录入的快递运单号（未更正过为空字符串）。");
        f("trackingCorrectionCount", "当前包裹已执行的运单号更正次数（上限为 `1` 次）。");
        f("trackingSource",
                "运单号录入来源标识（`OPS_MANUAL` 商家手工录入、`E_WAYBILL` 电子面单取号、`SUPPLIER_PORTAL` 供应商门户、`SUPPLIER_API` 外部 ERP 回调）。");
        f("externalShipmentNo", "合作供应商外部 ERP 系统传入的唯一发货单号，用于回调接口幂等去重。");
        f("trackingSummary", "供应商代发对账行汇总的关联运单号与物流状态简述。");
        f("provider", "当前实际响应请求的物流轨迹或电子面单外部适配器标识（如 `HTTP_JSON`、`SIMULATOR`）。");
        f("printPayload", "电子面单网关返回的热敏面单打印原始模板载荷（如 ZPL 指令或云打印 JSON 字符串）。");
        f("events", "按时间排列的物流轨迹流转事件节点列表。");
        f("location", "物流轨迹节点所在的城市或分拨网点名称。");
        f("time", "物流轨迹节点在承运商侧记录的发生时间字符串。");

        f("paymentState",
                "交易订单的收款状态：`UNPAID`（未付）、`PAID`（已实付）、`CAPTURED_EXCEPTION`（关单后迟到收款待冲正）或 `REFUNDED_EXCEPTION`（迟到收款已全额冲正退回）。");
        f("outcome", "非生产沙箱模拟触发的微信支付结果编码（`SUCCESS`、`FAIL` 或 `CLOSED`）。");
        f("units", "历史清仓实物盘点时逐件登记的关联历史售后返仓单件核实明细列表（可选）。");
        f("originalUnits", "历史清仓实物盘点时登记的原始批次找回件入库凭据与来源核定明细列表（可选）。");
        f("channel", "资金支付或对账渠道：`WECHAT`（微信支付）、`BANK`（对公银行转账）或仅限非生产验证的 `TEST`。");
        f("settlementChannel", "退款单实际执行的资金结算通道（`WECHAT` 原路退回、`BANK` 银行转账/异常线下收口或仅测试环境的 `TEST`）。");
        f("providerTradeNo", "支付渠道（微信支付 `transaction_id` 或银行/测试通道）返回的唯一外部实收交易流水号。");
        f("providerRefundNo", "微信支付或银行返回的唯一外部退款流水号。");
        f("providerStatus", "外部支付渠道最近一次返回或回调的原始退款状态标识（如 `PROCESSING`、`SUCCESS`、`ABNORMAL`、`CLOSED`）。");
        f("bankReference", "平台财务核验确认的对公银行进账唯一流水号。");
        f("bankCheckReference", "财务确认超期对公订单确实未到账时登记的银行流水核查批次或凭据号。");
        f("externalReference", "线下银行退款打款完成后登记的唯一银行回单流水号。");
        f("offlineReference", "微信原路退款终态异常后，线下转卡退回买家并经双人复核登记的唯一银行打款流水号。");
        f("payerNote", "买家上传对公转账银行水单时填写的汇款户名、尾号或附言说明。");
        f("requestedBy", "发起该笔退款单的商家人员或财务人员账号 ID（双人复核时禁止同一人执行确认）。");
        f("authorizedBy", "独立复核并执行该笔退款打款的第二名平台财务人员账号 ID。");
        f("reviewedBy", "执行对公银行水单核验的平台财务人员账号 ID。");
        f("refundBudget", "固化在订单聚合内的行级与运费级退款额度守恒账本对象。");
        f("refundPool", "发起售后时指定的退款扣减池：`UNSHIPPED`（退尚未发货的商品余量）或 `SHIPPED`（退已发出的包裹商品）。");
        f("includeFreight", "发起售后申请时是否主张一并退还订单运费（受未发货状态及剩余可退运费预算约束）。");
        f("returnDisposition", "商家初审退货退款申请时的处置意见（如同意退货待寄回、仅退款豁免寄回等）。");
        f("returnCarrier", "买家退货寄回时填写的快递公司名称。");
        f("returnTracking", "买家退货寄回时填写的退货物流运单号。");
        f("allocation", "售后单在各订单行及运费上冻结/核定的退款件数与金额分摊对象。");
        f("timeline", "售后单从发起、初审、申诉、退货、验货到完结的不可篡改操作时间线列表。");
        f("legacyRestockSource", "历史清仓售后单经平台仲裁核定的库存来源类型标记。");
        f("source", "核定历史清仓售后退款来源时指定的来源池编码（`UNSHIPPED` 未发退回、`RECEIVED` 已收货退回或具体在途包裹 `shipmentId`）。");

        f("timeStamp", "微信小程序调起支付的秒级时间戳字符串。");
        f("nonceStr", "微信小程序调起支付的随机字符串。");
        f("packageValue", "微信预下单返回的 `prepay_id=...` 扩展字段值（对应 `wx.requestPayment` 的 `package` 参数）。");
        f("signType", "微信小程序支付签名算法类型（APIv3 固定为 `RSA`）。");
        f("paySign", "服务端使用商户 API 私钥对小程序调起参数计算的 Base64-RSA 签名值。");
        f("transactionId", "微信支付实收订单对应的微信侧 `transaction_id` 交易单号。");
        f("expressCompany", "映射为微信发货管理接口标准的快递公司编码（自提或虚拟发货时对应相应模式标识）。");
        f("logisticsType", "微信发货管理接口定义的物流模式枚举整数（`1` 实体快递、`4` 用户自提等）。");
        f("providerTraceId", "微信发货信息管理接口成功受理或模拟器生成的追踪回执单号。");
        f("lastError", "最近一次同步微信发货信息失败时的错误摘要（成功时为空字符串）。");
        f("attempts", "异步投递或微信发货同步累计已尝试执行的次数。");

        f("invoiceType", "发票种类：`NORMAL`（增值税电子普通发票）或 `SPECIAL`（增值税电子专用发票）。");
        f("buyerKind", "购方抬头主体类型：`ENTERPRISE`（企业/单位，必填税号）或 `PERSONAL`（个人）。");
        f("taxId", "购方纳税人识别号（统一社会信用代码，企业开票必填）。");
        f("email", "接收电子发票 PDF 交付通知的电子邮箱地址。");
        f("bankName", "购方企业开户银行名称（申请增值税专用发票时必填）。");
        f("bankAccount", "购方企业银行账号（申请增值税专用发票时必填）。");
        f("registerAddress", "购方企业税务登记注册地址（申请增值税专用发票时必填）。");
        f("registerPhone", "购方企业税务登记联系电话（申请增值税专用发票时必填）。");
        f("invoiceNo", "已开具的正式数电蓝字发票号码（全局唯一）。");
        f("issuedBy", "上传并确认开具蓝字电子发票的平台财务人员账号 ID。");
        f("rejectReason", "财务驳回开票申请时填写的具体原因说明。");
        f("redFlushInvoiceNo", "因订单退款冲销登记的正式红字发票号码。");
        f("redFlushReason", "触发发票待红冲的系统或业务原因说明（如关联订单发生退款成功）。");
        f("redFlushedBy", "完成红字发票冲销登记的平台财务人员账号 ID。");
        f("redAmountVerificationRequired", "历史无金额格式红冲记录是否仍需财务补录核实实际红冲金额是否足额。");
        f("history", "该发票申请单下历次归档的蓝票与红字冲销发票文档记录列表。");
        f("number", "归档发票文档的正式票面号码（蓝票号或红字票号）。");
        f("blueInvoiceNo", "红字冲销发票所指向冲销的原蓝字发票号码（本身为蓝票时为空）。");

        f("sourceReference", "导入外部银行或微信对账单时的批次文件名或来源流水单号引用。");
        f("entryType", "外部对账流水行类型：`PAYMENT`（收款入账）或 `REFUND`（退款支出）。");
        f("rows", "对账导入的流水行列表，或供应商代发对账报表导出的派单行明细列表。");
        f("comparedRows", "本次对账实际读取比对的外部账单总行数。");
        f("comparedPayments", "本次对账窗口内纳入核对的系统已确认收款笔数。");
        f("comparedRefunds", "本次对账窗口内纳入核对的系统已确认退款笔数。");
        f("mismatches", "对账发现的金额不符、系统多账、渠道多账或状态不一致的逐条差异描述列表（平账时为空数组）。");

        // 7. 通用状态、决策、原因、文件、时间与系统健康字段
        f("state", "当前业务单据所处的生命周期状态码。");
        f("status", "系统探针健康状态（`UP`/`DEGRADED`）、对账状态或物流事件状态标识。");
        f("code", "唯一业务编码或 8 位数字门店自提核销码。");
        f("type", "业务单据子类型标识。");
        f("approve", "审核或核验布尔结论：`true` 表示批准通过，`false` 表示驳回。");
        f("approved", "退货实物验货布尔结论：`true` 验货合格同意退款，`false` 验货不符拒收。");
        f("accept", "商家是否确认接受买家的现场看货预约（`true` 接受，`false` 婉拒）。");
        f("decision", "固化在审核记录中的审批结论（如 `APPROVED`、`REJECTED`、`SUSPENDED`、`RESTORED`）。");
        f("reason", "业务操作、审核驳回、上下架、库存调整、售后申请或账号治理的必填原因说明。");
        f("decisionReason", "商家售后初审或平台仲裁员做出的裁决理由说明。");
        f("reviewReason", "商品挂牌最近一次平台审核通过或驳回的审核意见。");
        f("note", "业务备注、核款说明、验货记录或时间线补充说明。");
        f("message", "买家清仓议价留言、看货预约说明，或标准错误响应中的简要标识。");
        f("reply", "商家对买家现场看货预约的接待时间与地点回复说明。");
        f("action", "售后时间线记录的动作类型编码（如 `OPEN`、`MERCHANT_REVIEW`、`BUYER_DISPUTE`、`PLATFORM_DECIDE`）。");
        f("targetState", "售后时间线该次动作推进到达的目标售后状态码。");
        f("command", "审计日志记录的写命令名称（如 `order.place`、`payment.verifyBank`）。");
        f("eventType", "领域事件或站内收件箱通知的事件类型编码（如 `OrderPaid`、`ShipmentCreated`）。");
        f("payload", "发件箱事件的最小化路由载荷字典（仅投影脱敏后的必要键如 `ownerId`）。");
        f("snapshotJson", "审核发生瞬间固化的目标聚合受控字段 JSON 字符串快照。");
        f("purpose",
                "上传业务凭证的受控用途分类（`QUALIFICATION`/`PRODUCT`/`PAYMENT`/`AFTERSALES`/`INVOICE`/`WAREHOUSE_RECEIPT`）。");
        f("mediaType", "上传凭证文件的标准 MIME 类型（`image/jpeg`、`image/png` 或 `application/pdf`）。");
        f("base64", "待上传文件原始字节的标准 Base64 编码字符串（不含 `data:...;base64,` 前缀）。");
        f("sizeBytes", "已存储凭证文件的精确字节大小。");
        f("sha256", "已存储凭证文件内容的十六进制 SHA-256 完整性摘要。");
        f("physicalUnitRef", "仓内单件清仓实物粘贴的唯一防伪盘点标签或机身序列号。");
        f("batchReceiptVerified", "盘点找回件是否已与原始仓库入库单据核对一致。");
        f("disposition", "历史库存盘点单件的核定分类枚举编码。");

        // 时间戳（全部为 ISO-8601 UTC 时间）
        f("createdAt", "业务单据创建时间（ISO-8601 UTC 时间戳）。");
        f("updatedAt", "业务单据最后更新时间（ISO-8601 UTC 时间戳）。");
        f("expiresAt", "单据（清仓批次、结算预览或报价单）失效截止时间（ISO-8601 UTC 时间戳）。");
        f("publishedAt", "商品挂牌最近一次审核通过上架的时间（ISO-8601 UTC 时间戳；未上架过为 `null`）。");
        f("requestedAt", "买家期望现场看货的时间或预约发起时间（ISO-8601 UTC 时间戳）。");
        f("submittedAt", "买家提交对公银行转账水单的时间（ISO-8601 UTC 时间戳）。");
        f("prepayRequestedAt", "最近一次发起微信预支付请求的时间（ISO-8601 UTC 时间戳）。");
        f("voucherDeadlineAt", "对公银行支付单允许买家上传水单的最晚截止时间（ISO-8601 UTC 时间戳）。");
        f("verificationDeadlineAt", "买家上传水单后保留订单库存等待财务核验的保护截止时间（ISO-8601 UTC 时间戳）。");
        f("paidAt", "渠道确认买家实际完成付款的时间（ISO-8601 UTC 时间戳；未付款时为 `null`）。");
        f("receivedAt", "对公银行进账单记载的实际到账时间（ISO-8601 UTC 时间戳）。");
        f("authorizedAt", "独立财务人员复核授权执行退款的时间（ISO-8601 UTC 时间戳）。");
        f("refundedAt", "线下退款打款完成或异常退款收口确认的实际退款时间（ISO-8601 UTC 时间戳）。");
        f("providerRefundedAt", "外部支付渠道确认退款成功到账的时间（ISO-8601 UTC 时间戳）。");
        f("confirmedAt", "系统最终确认退款单完结的时间（ISO-8601 UTC 时间戳）。");
        f("reviewDeadline", "当前售后阶段等待商家响应或买家退货/申诉的超时截止时间（ISO-8601 UTC 时间戳）。");
        f("issuedAt", "财务上传并开具蓝字电子发票的时间（ISO-8601 UTC 时间戳）。");
        f("redFlushedAt", "财务完成红字发票冲销登记的时间（ISO-8601 UTC 时间戳）。");
        f("registeredAt", "归档发票文档登记入库的时间（ISO-8601 UTC 时间戳）。");
        f("verifiedAt", "归档红字发票完成足额冲销核验的时间（ISO-8601 UTC 时间戳；待核验时为 `null`）。");
        f("periodStart", "资金对账窗口起始时间（ISO-8601 UTC 时间戳）。");
        f("periodEnd", "资金对账窗口截止时间（ISO-8601 UTC 时间戳）。");
        f("occurredAt", "业务事件、审计记录、时间线动作或外部流水实际发生时间（ISO-8601 UTC 时间戳）。");
        f("nextAttemptAt", "异步事件或微信发货同步下一次退避重试的计划时间（ISO-8601 UTC 时间戳）。");
        f("syncedAt", "包裹发货信息成功同步至微信支付平台的时间（ISO-8601 UTC 时间戳）。");
        f("reviewedAt", "平台审核员提交准入或商品审核结论的时间（ISO-8601 UTC 时间戳）。");
        f("fetchedAt", "服务端向物流轨迹网关抓取轨迹数据的时间（ISO-8601 UTC 时间戳）。");
        f("generatedAt", "统计看板或对账报表生成的时间（ISO-8601 UTC 时间戳）。");
        f("windowStart", "统计看板当前时间窗口的起始时间点（ISO-8601 UTC 时间戳）。");

        // 8. Enriched 增强视图下划线扩展字段与内联专用路由字段
        f("data", "业务操作成功时返回的主体响应数据载荷（严格遵循当前接口声明的模型契约）。");
        f("items", "当前页返回的业务资源记录列表，或进货车条目数组。");
        f("lines", "当前单据（订单、结算预览、派单、进货车分组或自提预览）包含的商品明细行列表。");
        f("nextCursor", "游标分页的下一页起点标识；已到达末页无更多数据时为 `null`。");
        f("summary", "供应商代发对账报表的全局件数与参考成本汇总对象。");
        f("loggedOut", "当前 Bearer 会话令牌是否已成功销毁退出。");

        f("_order", "列表 `enrich=true` 时批量附带的关联交易订单受控摘要（遵循当前读者的订单脱敏规则）。");
        f("_refund", "列表 `enrich=true` 时批量附带的关联退款单摘要（未生成退款单时为 `null`）。");
        f("_detail", "挂牌列表 `enrich=true` 时批量附带的对应清仓批次或批发商品详情。");
        f("_inventory", "挂牌管理列表 `enrich=true` 且调用方具备库存读权限时附带的实时库存聚合快照。");
        f("_merchantName", "列表 `enrich=true` 时批量附带的所属商家名称。");
        f("_merchantActive", "列表 `enrich=true` 时附带的所属商家当前是否处于 `ACTIVE` 状态。");
        f("_sellerType", "列表 `enrich=true` 时附带的所属商家卖家身份类型编码。");
        f("_ownerLogin",
                "角色绑定列表 `enrich=true` 时单事务批量附带的被授权成员登录账号名（用户档案缺失或已自主注销时为 `null`，绝不含密码哈希、手机号或微信 OpenID 等 PII）。");
        f("_ownerStatus",
                "角色绑定列表 `enrich=true` 时附带的被授权成员账号状态编码（`ACTIVE` 正常启用、`DISABLED` 管理员停用、`DELETED` 已自主注销，历史用户档案缺失时为 `null`）。");
        f("_conditionReviewRequired", "清仓挂牌是否存在盘点找回件等待审核员人工复核成色披露（为 `true` 时禁止批量一键过审）。");
        f("_storefront", "商家管理列表 `enrich=true` 时附带的店铺主页配置对象。");
        f("_shopName", "商家列表 `enrich=true` 时附带的店铺名称。");
        f("_logoRef", "商家列表 `enrich=true` 时附带的店铺 Logo 凭证 ID。");
        f("_servicePhone", "商家列表 `enrich=true` 时附带的店铺客服电话。");
        f("_pickupAddress", "商家列表 `enrich=true` 时附带的店铺默认自提地址。");
        f("_pickupPointCount", "商家列表 `enrich=true` 时按授权页精确统计的该店 `ACTIVE` 启用自提网点数量。");
        f("_lot", "清仓议价单列表 `enrich=true` 时附带的关联清仓批次公开披露或完整详情。");
        f("_lotTitle", "清仓议价单列表 `enrich=true` 时附带的清仓批次标题。");
        f("_lotUnit", "清仓议价单列表 `enrich=true` 时附带的清仓批次计量单位。");
        f("_effectiveState",
                "服务端按当前时钟与关联批次快照动态派生的有效展示状态（如已到期清仓挂牌返回 `EXPIRED`，已过期或因批次修订/下架失效的议价单返回 `EXPIRED` / `INVALIDATED`；不改写持久化 `state`）。");
        f("_expired", "服务端按当前时钟判定的到期标记（清仓挂牌已过截止时间或未成交议价单/其所属清仓批次已过期时为 `true`）。");
        f("_invalidReason",
                "清仓议价单当前失效原因编码（`EXPIRED` 报价到期、`LOT_EXPIRED` 清仓批次到期、`LOT_REVISED` 批次已修订升版、`LOT_UNAVAILABLE` 批次已下架或不可售；有效或已完结/已撤回时为 `null`）。");
        f("_actionable", "清仓议价单当前是否仍可执行下一步有效业务操作（仅在未过期且关联批次版本一致、处于在售状态且未终结时为 `true`）。");
        f("_historicalShipmentOptions", "平台独立仲裁员查询售后 `enrich=true` 时，按行返回具备确定时间顺序的可归属包裹候选项。");
        f("_historicalShipmentEvidenceOptions", "平台独立仲裁员查询售后 `enrich=true` 时，需要补充退款回单与承运凭证方可归属的包裹候选项。");
        f("_refundSourceOptions", "平台独立仲裁员核定历史售后库存来源时可选的合法来源池列表。");
        f("_legacyStockReviews", "平台独立仲裁员查询售后 `enrich=true` 时，按行返回的历史清仓实盘核查状态与待核订单列表。");
        f("countRequired", "该历史清仓库存项是否必须先执行仓内实物盘点登记（`inventory.recordLegacyStocktake`）。");
        f("pendingOrders", "该清仓库存项下尚待逐笔核实实物去向的历史关联订单 ID 列表。");

        // /api/health 与 /api/admin/* 内联字段
        f("liveMode", "当前服务是否运行在正式生产安全模式（`true` 时所有演示支付/物流/面单沙箱均强制阻断关闭）。");
        f("storageStatus", "底层持久化存储引擎（MySQL / File / Memory）实时读写探活状态（如 `UP`）。");
        f("diskStatus", "凭证文件存储目录所在磁盘读写与剩余空间健康状态（如 `UP`）。");
        f("schedulerStatus", "后台超时关单、Outbox 与渠道补偿调度器运行健康状态（如 `UP`）。");
        f("enabledScenes", "当前站点允许开展交易的板块编码列表（如 `[\"WHOLESALE\", \"CLEARANCE\"]`）。");
        f("allowedSellerTypes", "当前站点允许入驻和发布的卖家类型编码列表（Mode-A 自营试点时可收敛为 `[\"SELF_OPERATED\"]`）。");
        f("pcStorefrontEnabled", "是否启用 PC Web 免登录买家商城入口。");
        f("testPayments", "是否启用了仅限自动化测试使用的 `TEST` 支付确认通道（生产恒为 `false`）。");
        f("bankTransfer", "是否启用了对公银行转账支付通道。");
        f("bankPayee", "对外公开披露的公司对公银行收款专户抬头、开户支行与账号信息对象。");
        f("accountName", "对公银行收款账户法定户名。");
        f("bankBranch", "对公银行收款账户开户银行及支行名称。");
        f("accountNo", "对公银行收款专户账号。");
        f("simulated", "当前披露的对公收款账户信息是否为非生产演示沙箱示例账户。");
        f("wechatLogin", "是否已配置并启用微信小程序授权登录通道。");
        f("wechatPayments", "是否已启用微信支付通道（真实商户 APIv3 或非生产沙箱）。");
        f("wechatPayMode", "当前微信支付运行模式（如 `DISABLED`、`DIRECT`、`PARTNER`、`SIMULATOR`）。");
        f("wechatPaySimulator", "当前微信支付是否处于非生产沙箱模拟模式（`LIVE_MODE=true` 时恒为 `false`）。");
        f("wechatShippingUpload", "是否已启用微信支付订单发货信息同步上传功能。");
        f("wechatShippingMode", "当前微信发货信息同步运行模式（如 `DISABLED`、`WECHAT_API`、`SIMULATOR`）。");
        f("wechatShippingSimulator", "当前微信发货同步是否处于非生产沙箱模拟模式。");
        f("logisticsTrackingConfigured", "是否已配置可用的物流轨迹查询适配器。");
        f("logisticsTrackingProvider", "当前生效的物流轨迹适配器类型（如 `NONE`、`HTTP_JSON`、`SIMULATOR`）。");
        f("waybillConfigured", "是否已配置可用的电子面单取号适配器（为 `false` 时取号接口返回 `503`）。");
        f("waybillProvider", "当前生效的电子面单适配器类型（如 `NONE`、`HTTP_JSON`、`SIMULATOR`）。");

        f("expiredOrders", "本轮后台作业扫描处理的超期未付订单笔数。");
        f("deliveredEvents", "本轮后台作业从 Outbox 成功投递的异步事件条数。");
        f("wechatSweep", "本轮微信支付与原路退款在途单据主动查单补偿巡检统计。");
        f("checked", "本轮微信支付/退款补偿巡检扫描核对的单据笔数。");
        f("failures", "本轮微信支付/退款补偿巡检遇到的临时通信失败笔数。");
        f("abnormalRefunds", "本轮巡检新发现转入渠道 `ABNORMAL`/`CLOSED` 终态异常待人工线下收口的退款笔数。");
        f("wechatShippingSweep", "本轮微信发货信息上传同步队列执行统计。");
        f("synced", "本轮成功上传同步至微信发货管理接口的包裹笔数。");
        f("failed", "本轮上传微信发货管理接口失败进入退避重试的包裹笔数。");
        f("skipped", "本轮因非微信实单或未达重试时间而安全跳过的记录笔数。");

        f("sensitiveTypeCount", "纳入 AES-256-GCM 信封加密保护的敏感聚合类型总数（当前 21 类）。");
        f("activeKeyId", "当前生效用于新写入与在线轮转重加密的主密钥版本标识（`PII_ACTIVE_KEY_ID`）。");
        f("allowPlaintextRead", "当前运行实例是否允许读取历史未加密明文敏感行（`LIVE_MODE=true` 默认 `false`）。");
        f("unencryptedCount", "库内尚未完成信封加密的存量明文敏感聚合记录条数。");
        f("staleKeyCount", "库内仍使用旧版本密钥加密、待轮转至当前 `activeKeyId` 的记录条数。");
        f("fullyEncrypted", "全库敏感聚合是否已全部加密（`unencryptedCount == 0`）。");
        f("batchLimit", "本次在线重加密执行的最大扫描批次条数。");
        f("reencrypted", "本批次通过乐观锁 CAS 成功轮转重加密的记录条数。");
        f("remainingUnencrypted", "本批执行后库内剩余未加密明文敏感记录条数。");
        f("remainingStaleKey", "本批执行后库内剩余使用旧版本密钥加密的敏感记录条数。");

        // /api/dashboard 与对账报表专用字段
        f("window", "当前看板统计采用的时间窗口标识（`24h`、`7d`、`30d` 或 `all`）。");
        f("metricDefinitions", "看板各项金额与订单统计指标的计算口径文字说明字典。");
        f("paidByDay", "按上海时区自然日（`YYYY-MM-DD`）分桶统计的成交订单笔数与实付 GMV 字典。");
        f("ordersByState", "按订单当前生命周期状态分组统计的订单笔数字典。");
        f("ordersCreated", "统计窗口内新创建的采购订单总笔数。");
        f("paidOrders", "统计窗口内按渠道到账时间确认实付的正常成交订单笔数。");
        f("pendingPayments", "当前待支付指令单及存在收款异常待处理的订单总数。");
        f("pendingPaymentOrders", "当前处于 `PENDING` 待付款/待核验状态的支付单笔数。");
        f("pendingBankVouchers", "当前买家已上传银行回单、等待平台财务核验的对公水单笔数。");
        f("closingOrders", "当前处于 `CLOSING` 超期关单待核实渠道结果状态的订单笔数。");
        f("paymentExceptions", "当前存在迟到收款待冲正或异常退款待线下收口的资金异常单据笔数。");
        f("pendingRefunds", "当前尚未完结（待双人复核执行或渠道处理中）的退款单笔数。");
        f("pendingInvoices", "当前待开具蓝票、待红字冲销及待核实红冲金额的发票单总笔数。");
        f("pendingRedFlushVerifications", "其中属于历史红冲记录待财务核实红冲金额是否足额的发票单笔数。");
        f("reconciliationMismatches", "统计窗口内最新对账报告仍处于差异未平账（`MISMATCH_DETECTED`）的对账单数量。");
        f("pendingMerchantReviews", "当前等待平台审核员处理的商家入驻申请笔数。");
        f("activeMerchants", "当前处于 `ACTIVE` 正常经营状态的入驻商家总数。");
        f("suspendedMerchants", "当前处于 `SUSPENDED` 暂停经营状态的商家数量。");
        f("pendingListingReviews", "当前等待平台审核的全部商品挂牌总条数。");
        f("pendingClearanceReviews", "当前等待平台清仓审核员审核的清仓挂牌条数。");
        f("pendingWholesaleReviews", "当前等待平台批发审核员审核的批发挂牌条数。");
        f("publishedClearanceListings", "当前已公开上架销售的企业清仓挂牌总数。");
        f("publishedWholesaleListings", "当前已公开上架销售的常规批发挂牌总数。");
        f("publishedListings", "该商家当前已审核上架的商品挂牌总数。");
        f("pendingListings", "该商家当前处于待平台审核状态的商品挂牌条数。");
        f("suspendedListings", "当前已下架的商品挂牌条数。");
        f("lowStockItems", "该商家当前可售库存（`onHand - reserved`）不超过 5 件的低库存商品预警数。");
        f("pendingShipments", "该商家当前已付款但尚未全部发出的待发货订单笔数。");
        f("pendingQuotes", "该商家当前等待报价回复的清仓买家询价单笔数。");
        f("pendingAppointments", "该商家当前等待回复的清仓现场看货预约单笔数。");
        f("pendingAfterSales", "该商家当前等待初审或收货验货处理的售后单笔数。");
        f("disputedAfterSales", "当前买家已申请平台介入、等待独立仲裁员裁决的争议售后单笔数。");
        f("dispatchState", "供应商代发对账行所属派单的当前履约状态。");
        f("orderState", "供应商代发对账行关联主订单的当前状态。");
        f("wholeRemaining", "该订单行扣除进行中售后冻结与已退款件数后的整单剩余可退件数（非负整数）。");
        f("postReceiptAvailable", "该订单行已签收池（`POST_RECEIPT` 或退货退款）当前实际剩余可申请件数（已扣除进行中售后与已退款件数）。");
        f("postReceiptOccupied", "该订单行已签收商品中已被进行中售后占用或已完成退款的累计件数（非负整数）。");
        f("unshippedAvailable", "该订单行未发货池（门店自提订单含待提包裹）扣除进行中售后与冻结后当前剩余可退件数。");
        f("inTransitByShipment", "按在途快递包裹 ID 映射的剩余可退件数字典（已扣除签收、在途已退、冻结及进行中在途售后占额）。");
        f("preReceiptAutoAvailable", "选择未签收商品（`PRE_RECEIPT`）且未指定单个包裹时当前允许申请的最大可退件数（单在途包裹时含顺延额度）。");
        f("requiresPoolSelection", "是否同时存在已签收与未签收可退商品（为 `true` 时仅退款须显式指定 `refundPool` 或 `shipmentId`）。");
        f("requiresShipmentSelection", "是否存在多个仍有可退余量的在途快递包裹（为 `true` 时退在途商品须显式指定 `shipmentId`）。");
        f("preReceiptHistoricalBlocked", "是否因存在待核实的历史多包裹在途退款而暂不允许自动扣减未签收池。");
        f("blockedCode", "若该订单行当前整体禁止新增售后则返回对应业务错误码（如 `NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS`），否则为空字符串。");
    }
}
