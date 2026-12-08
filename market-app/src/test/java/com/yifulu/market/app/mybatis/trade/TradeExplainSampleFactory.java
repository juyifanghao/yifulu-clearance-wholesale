package com.yifulu.market.app.mybatis.trade;

import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.trade.AppointmentMapper;
import com.yifulu.market.infrastructure.mybatis.trade.CartMapper;
import com.yifulu.market.infrastructure.mybatis.trade.CheckoutQuoteMapper;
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

    /** 构造全部 59 条可 EXPLAIN 语句（SELECT / UPDATE / DELETE）的参数表，杜绝任何语句被静默跳过。 */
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
        putCheckoutQuoteSamples(params, anchor, cursorTime, baseNow);
        putTradeOrderSamples(params, anchor, phoneBidx, cursorTime, fromUtc, toUtc, nowUtc);
        return params;
    }

    private static void putCartSamples(
            Map<String, Object> params,
            TradeMysqlTestSupport.HighCardinalityAnchor anchor,
            LocalDateTime nowUtc) {
        String p = CartMapper.class.getName() + ".";
        params.put(p + "selectCartById", Map.of("id", anchor.cartId()));
        params.put(p + "selectCartByOwnerId", Map.of("ownerId", anchor.ownerId()));
        params.put(p + "selectItemsByCartId", Map.of("cartId", anchor.cartId()));
        params.put(p + "updateCartOptimistic", Map.of(
                "id", anchor.cartId(), "updatedAt", nowUtc, "expectedVersion", 0L));
        params.put(p + "deleteItemsByCartId", Map.of("cartId", anchor.cartId()));
    }

    private static void putQuotationSamples(
            Map<String, Object> params,
            TradeMysqlTestSupport.HighCardinalityAnchor anchor,
            LocalDateTime nowUtc) {
        String p = QuotationMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", anchor.quotationId()));
        params.put(p + "selectByIdAndMerchantId", Map.of(
                "id", anchor.quotationId(), "merchantId", anchor.merchantId()));
        params.put(p + "selectByIdAndOwnerId", Map.of(
                "id", anchor.quotationId(), "ownerId", anchor.ownerId()));
        params.put(p + "updateOptimistic", Map.of(
                "id", anchor.quotationId(),
                "goodsTotalCents", 12_000L,
                "messageEnc", "v1:k2:dummy",
                "state", QuotationState.ISSUED.name(),
                "expiresAt", nowUtc.plusDays(2),
                "orderId", "ord_exp_sample",
                "updatedAt", nowUtc,
                "expectedVersion", 0L));
        params.put(p + "consumeOptimistic", Map.of(
                "id", anchor.quotationId(),
                "goodsTotalCents", 12_000L,
                "messageEnc", "v1:k2:dummy",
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
        params.put(p + "selectByIdAndMerchantId", Map.of(
                "id", anchor.appointmentId(), "merchantId", anchor.merchantId()));
        params.put(p + "selectByIdAndOwnerId", Map.of(
                "id", anchor.appointmentId(), "ownerId", anchor.ownerId()));
        params.put(p + "updateOptimistic", Map.of(
                "id", anchor.appointmentId(),
                "requestedAt", nowUtc.plusHours(2),
                "messageEnc", "v1:k2:dummy",
                "state", AppointmentState.ACCEPTED.name(),
                "replyEnc", "v1:k2:reply",
                "updatedAt", nowUtc,
                "expectedVersion", 0L));
        params.put(p + "selectByMerchantAndState", Map.of(
                "merchantId", anchor.merchantId(), "state", AppointmentState.REQUESTED.name(), "limit", 20));
        params.put(p + "selectByMerchant", Map.of("merchantId", anchor.merchantId(), "limit", 20));
        params.put(p + "selectByOwnerAndState", Map.of(
                "ownerId", anchor.ownerId(), "state", AppointmentState.ACCEPTED.name(), "limit", 20));
        params.put(p + "selectByOwner", Map.of("ownerId", anchor.ownerId(), "limit", 20));
    }

    private static void putCheckoutQuoteSamples(
            Map<String, Object> params,
            TradeMysqlTestSupport.HighCardinalityAnchor anchor,
            LocalDateTime cursorTime,
            Instant baseNow) {
        String p = CheckoutQuoteMapper.class.getName() + ".";
        params.put(p + "selectById", Map.of("id", anchor.quoteId1()));
        params.put(p + "selectByIdAndOwnerId", Map.of(
                "id", anchor.quoteId1(), "ownerId", anchor.ownerId()));
        params.put(p + "selectByIdForUpdate", Map.of("id", anchor.quoteId1()));
        params.put(p + "selectConsumedOrderIdById", Map.of("id", anchor.quoteId1()));
        params.put(p + "selectLinesByQuoteId", Map.of("quoteId", anchor.quoteId1()));
        params.put(p + "selectLinesByQuoteIds", Map.of(
                "quoteIds", List.of(anchor.quoteId1(), anchor.quoteId2())));
        params.put(p + "selectBoundVersionsByQuoteId", Map.of("quoteId", anchor.quoteId1()));
        params.put(p + "selectBoundVersionsByQuoteIds", Map.of(
                "quoteIds", List.of(anchor.quoteId1(), anchor.quoteId2())));
        params.put(p + "markConsumedOptimistic", Map.of(
                "id", anchor.quoteId1(), "consumedOrderId", "ord_consumed_sample", "expectedVersion", 0L));
        params.put(p + "selectByOwnerFirstPage", Map.of("ownerId", anchor.ownerId(), "limit", 20));
        params.put(p + "selectByOwnerAfterCursor", Map.of(
                "ownerId", anchor.ownerId(),
                "beforeCreatedAt", cursorTime,
                "beforeId", anchor.quoteId2(),
                "limit", 20));
        params.put(p + "deleteExpiredUnconsumedBefore", Map.of(
                "cutoff", TradeMyBatisSupport.toUtcDateTime(baseNow.minus(1, ChronoUnit.HOURS)),
                "limit", 10));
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
        params.put(p + "selectBySourceQuoteId", Map.of("sourceQuoteId", anchor.sourceQuoteId1()));
        params.put(p + "selectByPhoneBidx", Map.of("phoneBidx", phoneBidx, "limit", 20));
        params.put(p + "selectLinesByOrderId", Map.of("orderId", anchor.orderId1()));
        params.put(p + "selectLinesByOrderIds", Map.of(
                "orderIds", List.of(anchor.orderId1(), anchor.orderId2())));
        params.put(p + "updateOrderOptimistic", Map.of(
                "id", anchor.orderId1(),
                "freightHeldCents", 0L,
                "freightPaidCents", 0L,
                "state", TradeOrderState.ACTIVE.name(),
                "paymentState", OrderPaymentState.PAID.name(),
                "paidAt", nowUtc,
                "expiresAt", nowUtc.plusDays(1),
                "updatedAt", nowUtc,
                "expectedVersion", 0L));
        params.put(p + "updateOrderLineLedger", Map.of(
                "line", new TradeOrderLineRow(
                        anchor.orderId1(), "line_1", "lst_1", "stk_1", 1L, "标题", 10, 10_000L,
                        "", "{}", "", FulfillmentMode.COMPANY_WAREHOUSE.name(), "", "", null,
                        0, 0, 0, 0, 0L, 0L, 0, 0)));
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
        params.put(p + "selectMerchantPaidOrdersSummary", Map.of(
                "merchantId", anchor.merchantId(),
                "fromInclusive", fromUtc,
                "toExclusive", toUtc));
        params.put(p + "selectPlatformPaidOrdersSummary", Map.of(
                "fromInclusive", fromUtc,
                "toExclusive", toUtc));
    }
}
