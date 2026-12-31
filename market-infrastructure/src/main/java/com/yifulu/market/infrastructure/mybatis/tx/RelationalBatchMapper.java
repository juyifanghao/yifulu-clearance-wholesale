package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.infrastructure.mybatis.catalog.row.CategoryRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.InventoryItemRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.MixedBatchPolicyRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceRequestRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.WechatShippingSyncRow;
import com.yifulu.market.infrastructure.mybatis.identity.UserAccountRow;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantRow;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointEntityRow;
import com.yifulu.market.infrastructure.mybatis.merchant.StorefrontRow;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierRow;
import com.yifulu.market.infrastructure.mybatis.operations.ReconciliationRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentOrderRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentVoucherRow;
import com.yifulu.market.infrastructure.mybatis.payment.RefundOrderRow;
import com.yifulu.market.infrastructure.mybatis.trade.AppointmentRow;
import com.yifulu.market.infrastructure.mybatis.trade.QuotationRow;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderRow;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/**
 * 关系型批量水合受控 MyBatis Mapper（按主键集合分片 {@code IN (...)} 批量读取，消除列表与富化 N+1）。
 *
 * <p>全部语句均为受控主键或外键索引范围查询（{@code range}），严格对齐 V1 透明基线 42 表列结构，
 * 注册于 {@link MyBatisMapperRegistry#coreMappers()} 并逐一通过真实 MySQL {@code MyBatisExplainGate} 校验
 * （零 {@code ALL}、零 {@code index}）。
 */
public interface RelationalBatchMapper {

    /** 批量按主键查询交易订单主表（命中 PRIMARY；仅 phone_enc 加密）。 */
    List<TradeOrderRow> selectTradeOrdersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询支付单（命中 PRIMARY）。 */
    List<PaymentOrderRow> selectPaymentOrdersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询退款单（命中 PRIMARY）。 */
    List<RefundOrderRow> selectRefundOrdersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询对公水单主表（命中 PRIMARY；附件已内聚为 evidence_ids_json）。 */
    List<PaymentVoucherRow> selectPaymentVouchersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询售后工单主表（命中 PRIMARY；凭证与时间线已内聚为 JSON 列）。 */
    List<AfterSalesCaseRow> selectAfterSalesCasesByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询物流/自提包裹主表（命中 PRIMARY；含 P0-4 pickup_code_enc + pickup_code_hash）。 */
    List<ShipmentRow> selectShipmentsByIds(@Param("ids") List<String> ids);

    /** 按订单 ID 集合批量查询代发包裹主表（命中 ix_shipment_order_id，供供应商对账下推使用）。 */
    List<ShipmentRow> selectDropshipShipmentsByOrderIds(
            @Param("merchantId") String merchantId,
            @Param("orderIds") List<String> orderIds);

    /** 批量按主键查询供应商代发派单主表（命中 PRIMARY；仅 phone_enc 加密）。 */
    List<FulfillmentDispatchRow> selectFulfillmentDispatchesByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询卖家自提网点（命中 PRIMARY）。 */
    List<PickupPointEntityRow> selectPickupPointsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询清仓批次主表（命中 PRIMARY；含合并后的审核状态与 images_json）。 */
    List<ClearanceLotRow> selectClearanceLotsByIds(@Param("ids") List<String> ids);

    /** 批量按清仓批次 ID 查询物理资产明细子表（命中 PRIMARY）。 */
    List<ClearanceLotAssetRow> selectClearanceLotAssetsByLotIds(@Param("lotIds") List<String> lotIds);

    /** 批量按主键查询批发供货主表（命中 PRIMARY；阶梯价/图片/规格及审核状态已合并至主表）。 */
    List<WholesaleOfferRow> selectWholesaleOffersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询实物库存项（命中 PRIMARY）。 */
    List<InventoryItemRow> selectInventoryItemsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询商品类目（命中 PRIMARY；适用场景已内聚为 scenes_json）。 */
    List<CategoryRow> selectCategoriesByCodes(@Param("codes") List<String> codes);

    /** 批量按主键查询混批政策（命中 PRIMARY）。 */
    List<MixedBatchPolicyRow> selectMixedBatchPoliciesByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询商家主表（命中 PRIMARY；经营类目已内聚为 categories_json）。 */
    List<MerchantRow> selectMerchantsByIds(@Param("ids") List<String> ids);

    /** 批量按商家主键查询公开店铺资料（命中 PRIMARY）。 */
    List<StorefrontRow> selectStorefrontsByMerchantIds(@Param("ids") List<String> ids);

    /** 批量按主键查询代发供应商主表（命中 PRIMARY）。 */
    List<SupplierRow> selectSuppliersByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询用户账号（命中 PRIMARY）。 */
    List<UserAccountRow> selectUserAccountsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询清仓议价单（命中 PRIMARY）。 */
    List<QuotationRow> selectQuotationsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询清仓现场看货预约单（命中 PRIMARY）。 */
    List<AppointmentRow> selectAppointmentsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询自营开票申请主表（命中 PRIMARY；仅 bank_account_enc 加密）。 */
    List<InvoiceRequestRow> selectInvoiceRequestsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询资金对账报告主表（命中 PRIMARY；差异明细已内聚为 mismatches_json）。 */
    List<ReconciliationRow> selectReconciliationsByIds(@Param("ids") List<String> ids);

    /** 批量按主键查询微信小程序发货信息同步状态（命中 PRIMARY）。 */
    List<WechatShippingSyncRow> selectWechatShippingSyncsByIds(@Param("ids") List<String> ids);

    /** 按订单 ID 集合批量查询买家发运单（命中 ix_shipment_order_id）。 */
    List<ShipmentRow> selectShipmentsByOrderIds(
            @Param("ownerId") String ownerId,
            @Param("orderIds") List<String> orderIds);

    /** 按订单 ID 集合批量查询买家支付单（命中 ix_payment_order_order_id）。 */
    List<PaymentOrderRow> selectPaymentOrdersByOrderIds(
            @Param("ownerId") String ownerId,
            @Param("orderIds") List<String> orderIds);

    /** 按支付单 ID 集合批量查询买家水单（命中 ix_payment_voucher_payment）。 */
    List<PaymentVoucherRow> selectPaymentVouchersByPaymentIds(
            @Param("ownerId") String ownerId,
            @Param("paymentIds") List<String> paymentIds);

    /** 按订单 ID 集合批量查询买家开票申请（命中 uk_invoice_request_order）。 */
    List<InvoiceRequestRow> selectInvoiceRequestsByOrderIds(
            @Param("ownerId") String ownerId,
            @Param("orderIds") List<String> orderIds);
}
