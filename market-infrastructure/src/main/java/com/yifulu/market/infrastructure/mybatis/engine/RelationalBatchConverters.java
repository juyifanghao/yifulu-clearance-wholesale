package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisCategoryRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisClearanceLotRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisWholesaleOfferRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.row.CategoryRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotAssetRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.ClearanceLotRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.InventoryItemRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.MixedBatchPolicyRow;
import com.yifulu.market.infrastructure.mybatis.catalog.row.WholesaleOfferRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentDispatchRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceDocumentRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.InvoiceRequestRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisAfterSalesCaseRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisFulfillmentDispatchRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisInvoiceRequestRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisShipmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentLineRow;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentRow;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserAccountRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.UserAccountRow;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantRow;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisMerchantRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisPickupPointRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisStorefrontRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisSupplierRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointEntityRow;
import com.yifulu.market.infrastructure.mybatis.merchant.StorefrontRow;
import com.yifulu.market.infrastructure.mybatis.merchant.SupplierRow;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisReconciliationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.ReconciliationRow;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentVoucherRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisRefundOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentOrderRow;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentVoucherRow;
import com.yifulu.market.infrastructure.mybatis.payment.RefundOrderRow;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisQuotationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisTradeOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.QuotationRow;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderLineRow;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderRow;
import java.util.List;
import java.util.Set;

/**
 * 批量水合行记录到领域聚合的纯转换器（直接复用各子域仓储 {@code toDomain}，确保单行与批量水合 100% 同源）。
 */
final class RelationalBatchConverters {
    private RelationalBatchConverters() {
    }

    static TradeOrder toTradeOrder(
            FieldCryptoSupport crypto, TradeOrderRow header, List<TradeOrderLineRow> lineRows) {
        return MyBatisTradeOrderRelationalRepository.toDomain(crypto, header, lineRows);
    }

    static PaymentOrder toPaymentOrder(PaymentOrderRow row) {
        return MyBatisPaymentOrderRelationalRepository.toDomain(row);
    }

    static RefundOrder toRefundOrder(RefundOrderRow row) {
        return MyBatisRefundOrderRelationalRepository.toDomain(row);
    }

    static PaymentVoucher toPaymentVoucher(PaymentVoucherRow row) {
        return MyBatisPaymentVoucherRelationalRepository.toDomain(row);
    }

    static AfterSalesCase toAfterSalesCase(AfterSalesCaseRow row, List<AfterSalesLineRow> lineRows) {
        return MyBatisAfterSalesCaseRelationalRepository.toDomain(row, lineRows);
    }

    static Shipment toShipment(FieldCryptoSupport crypto, ShipmentRow row, List<ShipmentLineRow> lineRows) {
        return MyBatisShipmentRelationalRepository.toDomain(crypto, row, lineRows);
    }

    static FulfillmentDispatch toDispatch(
            FieldCryptoSupport crypto, FulfillmentDispatchRow row, List<FulfillmentDispatchLineRow> lineRows) {
        return MyBatisFulfillmentDispatchRelationalRepository.toDomain(crypto, row, lineRows);
    }

    static PickupPoint toPickupPoint(PickupPointEntityRow row) {
        return MyBatisPickupPointRelationalRepository.toDomain(row);
    }

    static ClearanceLot toClearanceLot(ClearanceLotRow row, List<ClearanceLotAssetRow> assetRows) {
        return MyBatisClearanceLotRelationalRepository.toDomain(row, assetRows);
    }

    static WholesaleOffer toWholesaleOffer(WholesaleOfferRow row) {
        return MyBatisWholesaleOfferRelationalRepository.toDomain(row);
    }

    static InventoryItem toInventoryItem(InventoryItemRow row) {
        return new InventoryItem(
                row.id(), row.version(), row.merchantId(), row.onHand(),
                row.reserved(), row.sold(), row.replenishable(), row.refundRestockQuota());
    }

    static Category toCategory(CategoryRow row) {
        return MyBatisCategoryRelationalRepository.toDomain(row);
    }

    static MixedBatchPolicy toMixedBatchPolicy(MixedBatchPolicyRow row) {
        return new MixedBatchPolicy(
                row.id(), row.version(), row.merchantId(), row.thresholdType(),
                row.minimumValue(), row.waiveSkuMinimum(), nonNull(row.quantityUnit()), row.enabled());
    }

    static Merchant toMerchant(MerchantRow row) {
        return MyBatisMerchantRelationalRepository.toDomain(row);
    }

    static Storefront toStorefront(StorefrontRow row) {
        return MyBatisStorefrontRelationalRepository.toDomain(row);
    }

    static Supplier toSupplier(SupplierRow row, Set<String> members) {
        return MyBatisSupplierRelationalRepository.toDomain(row, members);
    }

    static UserAccount toUserAccount(UserAccountRow row) {
        return MyBatisUserAccountRelationalRepository.toDomain(row);
    }

    static Quotation toQuotation(QuotationRow row) {
        return MyBatisQuotationRelationalRepository.toDomain(row);
    }

    static InvoiceRequest toInvoiceRequest(
            FieldCryptoSupport crypto, InvoiceRequestRow row, List<InvoiceDocumentRow> docRows) {
        return MyBatisInvoiceRequestRelationalRepository.toDomain(crypto, row, docRows);
    }

    static Reconciliation toReconciliation(ReconciliationRow row) {
        return MyBatisReconciliationRelationalRepository.toDomain(row);
    }

    private static String nonNull(String value) {
        return value == null ? "" : value;
    }
}
