package com.yifulu.market.domain.inventory.model.aggregate;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 一订单一预占清单；TAKE_ALL 的对应库存单位为 1 个固定批次，不是剩余件数。 */
@AggregateCode("StockReservation")
public record StockReservation(String id, long version, String ownerId, String merchantId,
        Map<String, Integer> quantities, Instant expiresAt, String state) implements Aggregate {
    public StockReservation {
        quantities = Collections.unmodifiableMap(new TreeMap<>(quantities));
        require(!quantities.isEmpty(), "EMPTY_RESERVATION");
        quantities.values().forEach(com.yifulu.market.types.Checks::qty);
    }
    public StockReservation confirm() {
        require(state.equals("RESERVED"), "RESERVATION_NOT_ACTIVE");
        return new StockReservation(id, version + 1, ownerId, merchantId, quantities, expiresAt, "CONFIRMED");
    }
    public StockReservation release() {
        require(state.equals("RESERVED"), "RESERVATION_NOT_ACTIVE");
        return new StockReservation(id, version + 1, ownerId, merchantId, quantities, expiresAt, "RELEASED");
    }
    public StockReservation extendDeadline(Instant candidateExpiresAt) {
        require(state.equals("RESERVED"), "RESERVATION_NOT_ACTIVE");
        com.yifulu.market.types.Checks.notNull(candidateExpiresAt, "EXPIRES_AT");
        if (!candidateExpiresAt.isAfter(expiresAt))
            return this;
        return new StockReservation(id, version + 1, ownerId, merchantId, quantities, candidateExpiresAt, state);
    }
}
