package com.yifulu.market.app.mybatis.trade;

import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.trade.AppointmentMapper;
import com.yifulu.market.infrastructure.mybatis.trade.BuyerAddressMapper;
import com.yifulu.market.infrastructure.mybatis.trade.BuyerFavoriteMapper;
import com.yifulu.market.infrastructure.mybatis.trade.CartItemRow;
import com.yifulu.market.infrastructure.mybatis.trade.CartMapper;
import com.yifulu.market.infrastructure.mybatis.trade.QuotationMapper;
import com.yifulu.market.infrastructure.mybatis.trade.TradeMyBatisSupport;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderLineRow;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderMapper;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 为交易与下单前链路 5 个 Mapper 的全部非 INSERT 语句构造真实 MySQL EXPLAIN 门禁样例参数。 */
public final class TradeExplainSampleFactory {
    private TradeExplainSampleFactory() {
    }

    /** 构造全部 60 条可 EXPLAIN 语句（SELECT / UPDATE / DELETE）的参数表，杜绝任何语句被静默跳过。 */
    public static Map<String, Object> buildAll(
            TradeMysqlTestSupport.HighCardinalityAnchor anchor,
            FieldCryptoSupport crypto,
            Instant baseNow) {
        var params = new LinkedHashMap<String, Object>();
        LocalDateTime nowUtc = TradeMyBatisSupport.toUtcDateTime(baseNow);
        LocalDateTime cursorTime = TradeMyBatisSupport.toUtcDateTime(baseNow.minus(10, ChronoUnit.MINUTES));
        LocalDateTime fromUtc = TradeMyBatisSupport.toUtcDateTime(anchor.windowFrom());
        LocalDateTime toUtc = TradeMyBatisSupport.toUtcDateTime(anchor.windowTo());
        String phoneBidx = crypto.blindIndex(BlindIndexScope.PHONE, anchor.receiverPhone());

        putCartSamples(params, anchor, nowUtc);
        putQuotationSamples(params, anchor, nowUtc);
        putAppointmentSamples(params, anchor, nowUtc);
        putTradeOrderSamples(params, anchor, phoneBidx, cursorTime, fromUtc, toUtc, nowUtc);
        putBuyerAddressSamples(params, anchor, nowUtc);
        putBuyerFavoriteSamples(params, anchor);
        return params;
    }

    private static void putBuyerAddressSamples(
            Map<String, Object> params,
            TradeMysqlTestSupport.HighCardinalityAnchor anchor,
            LocalDateTime nowUtc) {
        String p = BuyerAddressMapper.class.getName() + ".";
        params.put(p + "selectByOwner", Map.of("ownerId", anchor.ownerId()));
        params.put(p + "selectByIdAndOwner", Map.of("id", "addr_seed_001", "ownerId", anchor.ownerId()));
        params.put(p + "countByOwner", Map.of("ownerId", anchor.ownerId()));
        params.put(p + "updateAddressOptimistic", Map.of(
                "id", "addr_seed_001",
                "ownerId", anchor.ownerId(),
                "receiver", "张三",
                "phoneEnc", "v1:k2:probe",
                "address", "杭州市西湖区文三路1号",
                "isDefault", 1,
                "updatedAt", nowUtc,
                "expectedVersion", 0L));
        params.put(p + "clearDefaultByOwner", Map.of("ownerId", anchor.ownerId(), "excludeId", "addr_seed_001"));
        params.put(p + "markDefaultByIdAndOwner", Map.of(
                "id", "addr_seed_001", "ownerId", anchor.ownerId(), "updatedAt", nowUtc));
        params.put(p + "deleteByIdAndOwner", Map.of("id", "addr_seed_001", "ownerId", anchor.ownerId()));
        params.put(p + "deleteAllByOwner", Map.of("ownerId", anchor.ownerId()));
    }

    private static void putBuyerFavoriteSamples(
            Map<String, Object> params,
            TradeMysqlTestSupport.HighCardinalityAnchor anchor) {
        String p = BuyerFavoriteMapper.class.getName() + ".";
        params.put(p + "selectByOwner", Map.of("ownerId", anchor.ownerId()));
        params.put(p + "selectExists", Map.of("ownerId", anchor.ownerId(), "listingId", anchor.lotId()));
        params.put(p + "countByOwner", Map.of("ownerId", anchor.ownerId()));
        params.put(p + "deleteFavorite", Map.of("ownerId", anchor.ownerId(), "listingId", anchor.lotId()));
        params.put(p + "deleteByListingIds", Map.of(
                "ownerId", anchor.ownerId(), "listingIds", List.of(anchor.lotId(), "lot_seed_002")));
        params.put(p + "deleteAllByOwner", Map.of("ownerId", anchor.ownerId()));
    }

    private static void putCartSamples(
            Map<String, Object> params,
            TradeMysqlTestSupport.HighCardinalityAnchor anchor,
            LocalDateTime nowUtc) {
        String p = CartMapper.class.getName() + ".";
        params.put(p + "selectCartById", Map.of("id", anchor.cartId()));
        params.put(p + "selectCartByIdForUpdate", Map.of("id", anchor.cartId()));
        params.put(p + "selectCartByOwnerId", Map.of("ownerId", anchor.ownerId()));
        params.put(p + "selectItemsByCartId", Map.of("cartId", anchor.cartId()));
        params.put(p + "updateCartOptimistic", Map.of(
                "id", anchor.cartId(), "updatedAt", nowUtc, "expectedVersion", 0L));
        params.put(p + "updateItemsBatch", Map.of(
                "cartId", anchor.cartId(),
                "items", List.of(new CartItemRow(
                        anchor.cartId(), "lst_seed_001_a", anchor.merchantId(), 6, 2L, true, 0, nowUtc))));
        params.put(p + "deleteItemsByListingIds", Map.of(
                "cartId", anchor.cartId(),
                "listingIds", List.of("lst_seed_001_a")));
    }

    private static void putQuotationSamples(
            Map<String, Object> params,
            TradeMysqlTestSupport.HighCardinalityAnchor anchor,
            LocalDateTime nowUtc) {
        String p = QuotationMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", anchor.quotationId()));
        params.put(p + "selectByIdForUpdate", Map.of("id", anchor.quotationId()));
        params.put(p + "selectByIdAndMerchantId", Map.of(
                "id", anchor.quotationId(), "merchantId", anchor.merchantId()));
        params.put(p + "selectByIdAndOwnerId", Map.of(
                "id", anchor.quotationId(), "ownerId", anchor.ownerId()));
        params.put(p + "updateOptimistic", Map.of(
                "id", anchor.quotationId(),
                "goodsTotalCents", 12_000L,
                "message", "报价留言",
                "state", QuotationState.ISSUED.name(),
                "expiresAt", nowUtc.plusDays(2),
                "orderId", "ord_exp_sample",
                "updatedAt", nowUtc,
                "expectedVersion", 0L));
        params.put(p + "consumeOptimistic", Map.of(
                "id", anchor.quotationId(),
                "goodsTotalCents", 12_000L,
                "message", "报价留言",
                "state", QuotationState.CONSUMED.name(),
                "expiresAt", nowUtc.plusDays(2),
                "orderId", "ord_exp_consume",
                "updatedAt", nowUtc,
                "expectedVersion", 0L));
        params.put(p + "selectByOwnerAndState", Map.of(
                "ownerId", anchor.ownerId(), "state", QuotationState.ACCEPTED.name(), "limit", 20));
        params.put(p + "selectByOwner", Map.of("ownerId", anchor.ownerId(), "limit", 20));
        params.put(p + "selectByMerchantAndState", Map.of(
                "merchantId", anchor.merchantId(), "state", QuotationState.ISSUED.name(), "limit", 20));
        params.put(p + "selectByMerchant", Map.of("merchantId", anchor.merchantId(), "limit", 20));
        params.put(p + "selectByLotAndState", Map.of(
                "lotId", anchor.lotId(), "state", QuotationState.REQUESTED.name(), "limit", 20));
        params.put(p + "selectByLot", Map.of("lotId", anchor.lotId(), "limit", 20));
    }

    private static void putAppointmentSamples(
            Map<String, Object> params,
            TradeMysqlTestSupport.HighCardinalityAnchor anchor,
            LocalDateTime nowUtc) {
        String p = AppointmentMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", anchor.appointmentId()));
        params.put(p + "selectByIdForUpdate", Map.of("id", anchor.appointmentId()));
        params.put(p + "selectByIdAndMerchantId", Map.of(
                "id", anchor.appointmentId(), "merchantId", anchor.merchantId()));
        params.put(p + "selectByIdAndOwnerId", Map.of(
                "id", anchor.appointmentId(), "ownerId", anchor.ownerId()));
        params.put(p + "updateOptimistic", Map.of(
                "id", anchor.appointmentId(),
                "requestedAt", nowUtc.plusHours(2),
                "message", "看货留言",
                "state", AppointmentState.ACCEPTED.name(),
                "reply", "确认接待",
                "contactPhone", "13800138000",
                "updatedAt", nowUtc,
                "expectedVersion", 0L));
        params.put(p + "selectByMerchantAndState", Map.of(
                "merchantId", anchor.merchantId(), "state", AppointmentState.REQUESTED.name(), "limit", 20));
        params.put(p + "selectByMerchant", Map.of("merchantId", anchor.merchantId(), "limit", 20));
        params.put(p + "selectByOwnerAndState", Map.of(
                "ownerId", anchor.ownerId(), "state", AppointmentState.ACCEPTED.name(), "limit", 20));
        params.put(p + "selectByOwner", Map.of("ownerId", anchor.ownerId(), "limit", 20));
    }

    private static void putTradeOrderSamples(
            Map<String, Object> params,
            TradeMysqlTestSupport.HighCardinalityAnchor anchor,
            String phoneBidx,
            LocalDateTime cursorTime,
            LocalDateTime fromUtc,
            LocalDateTime toUtc,
            LocalDateTime nowUtc) {
        String p = TradeOrderMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", anchor.orderId1()));
        params.put(p + "selectByIdForUpdate", Map.of("id", anchor.orderId1()));
        params.put(p + "selectByIdAndMerchantId", Map.of(
                "id", anchor.orderId1(), "merchantId", anchor.merchantId()));
        params.put(p + "selectByIdAndOwnerId", Map.of(
                "id", anchor.orderId1(), "ownerId", anchor.ownerId()));
        params.put(p + "selectIdByOwnerAndPreviewId", Map.of(
                "ownerId", anchor.ownerId(), "previewId", "preview_sample_0001"));
        params.put(p + "selectAnyOrderIdByListingId", Map.of("listingId", anchor.lotId()));
        params.put(p + "selectByPhoneBidx", Map.of("phoneBidx", phoneBidx, "limit", 20));
        params.put(p + "selectLinesByOrderId", Map.of("orderId", anchor.orderId1()));
        params.put(p + "selectLineLedgersByOrderId", Map.of("orderId", anchor.orderId1()));
        params.put(p + "selectLinesByOrderIds", Map.of(
                "orderIds", List.of(anchor.orderId1(), anchor.orderId2())));
        params.put(p + "updateOrderOptimistic", Map.ofEntries(
                Map.entry("id", anchor.orderId1()),
                Map.entry("freightCents", 0L),
                Map.entry("totalCents", 10_000L),
                Map.entry("freightNote", ""),
                Map.entry("freightHeldCents", 0L),
                Map.entry("freightPaidCents", 0L),
                Map.entry("receiver", "收件人"),
                Map.entry("phoneEnc", "enc-phone"),
                Map.entry("phoneBidx", phoneBidx),
                Map.entry("address", "浙江省杭州市滨江区测试地址"),
                Map.entry("state", TradeOrderState.ACTIVE.name()),
                Map.entry("paymentState", OrderPaymentState.PAID.name()),
                Map.entry("paidAt", nowUtc),
                Map.entry("expiresAt", nowUtc.plusDays(1)),
                Map.entry("updatedAt", nowUtc),
                Map.entry("expectedVersion", 0L)));
        params.put(p + "updateOrderLineLedgersBatch", Map.of(
                "orderId", anchor.orderId1(),
                "lines", List.of(new TradeOrderLineRow(
                        anchor.orderId1(), "line_1", "lst_1", "stk_1", 1L, "标题", 10, 10_000L,
                        "", "{}", "", FulfillmentMode.COMPANY_WAREHOUSE.name(), "", "", null,
                        0, 0, 0, 0, 0L, 0L, 0, 0))));
        params.put(p + "selectByMerchantAndStateFirstPage", Map.of(
                "merchantId", anchor.merchantId(), "state", TradeOrderState.ACTIVE.name(), "limit", 20));
        params.put(p + "selectByMerchantAndStateAfterCursor", Map.of(
                "merchantId", anchor.merchantId(),
                "state", TradeOrderState.ACTIVE.name(),
                "beforeCreatedAt", cursorTime,
                "beforeId", anchor.orderId2(),
                "limit", 20));
        params.put(p + "selectByMerchantFirstPage", Map.of("merchantId", anchor.merchantId(), "limit", 20));
        params.put(p + "selectByMerchantAfterCursor", Map.of(
                "merchantId", anchor.merchantId(),
                "beforeCreatedAt", cursorTime,
                "beforeId", anchor.orderId2(),
                "limit", 20));
        params.put(p + "selectByOwnerAndStateFirstPage", Map.of(
                "ownerId", anchor.ownerId(), "state", TradeOrderState.ACTIVE.name(), "limit", 20));
        params.put(p + "selectByOwnerAndStateAfterCursor", Map.of(
                "ownerId", anchor.ownerId(),
                "state", TradeOrderState.ACTIVE.name(),
                "beforeCreatedAt", cursorTime,
                "beforeId", anchor.orderId2(),
                "limit", 20));
        params.put(p + "selectByOwnerFirstPage", Map.of("ownerId", anchor.ownerId(), "limit", 20));
        params.put(p + "selectByOwnerAfterCursor", Map.of(
                "ownerId", anchor.ownerId(),
                "beforeCreatedAt", cursorTime,
                "beforeId", anchor.orderId2(),
                "limit", 20));
        params.put(p + "selectByStateFirstPage", Map.of(
                "state", TradeOrderState.PENDING_PAYMENT.name(), "limit", 20));
        params.put(p + "selectByStateAfterCursor", Map.of(
                "state", TradeOrderState.PENDING_PAYMENT.name(),
                "beforeCreatedAt", cursorTime,
                "beforeId", anchor.orderId2(),
                "limit", 20));
        params.put(p + "selectExpiredPendingOrders", Map.of(
                "state", TradeOrderState.PENDING_PAYMENT.name(),
                "now", nowUtc,
                "limit", 20));
        params.put(p + "selectDueIdsByState", Map.of(
                "state", TradeOrderState.PENDING_PAYMENT.name(),
                "now", nowUtc,
                "limit", 20));
        params.put(p + "selectMerchantPaidOrdersSummary", Map.of(
                "merchantId", anchor.merchantId(),
                "fromInclusive", fromUtc,
                "toExclusive", toUtc));
        params.put(p + "selectPlatformPaidOrdersSummary", Map.of(
                "fromInclusive", fromUtc,
                "toExclusive", toUtc));
        params.put(p + "selectBuyerFrequentPurchaseListings", Map.of(
                "ownerId", anchor.ownerId(),
                "scene", "WHOLESALE",
                "limit", 20));
        params.put(p + "countBuyerFrequentPurchaseListings", Map.of(
                "ownerId", anchor.ownerId(),
                "scene", "WHOLESALE"));
        params.put(p + "selectLatestPurchasedLineSnapshots", Map.of(
                "orderIds", List.of(anchor.orderId1(), anchor.orderId2()),
                "listingIds", List.of(anchor.lotId())));
    }
}
