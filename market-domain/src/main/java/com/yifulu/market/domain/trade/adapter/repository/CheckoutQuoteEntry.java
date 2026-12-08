package com.yifulu.market.domain.trade.adapter.repository;

import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.types.Checks;
import java.time.Instant;

/** 结算预览快照分页只读条目（携带消费转单状态与创建时间游标字段）。 */
public record CheckoutQuoteEntry(CheckoutQuote quote, String consumedOrderId, Instant createdAt) {
    public CheckoutQuoteEntry {
        Checks.notNull(quote, "CHECKOUT_QUOTE");
        Checks.notNull(createdAt, "CREATED_AT");
    }

    /** 判断该结算快照是否已被消费转单。 */
    public boolean isConsumed() {
        return consumedOrderId != null && !consumedOrderId.isBlank();
    }
}
