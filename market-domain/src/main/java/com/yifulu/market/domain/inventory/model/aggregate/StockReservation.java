package com.yifulu.market.domain.inventory.model.aggregate;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.inventory.model.valobj.StockReservationState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;
/** 一订单一预占清单；TAKE_ALL 的对应库存单位为 1 个固定批次，不是剩余件数。 */
@AggregateCode("StockReservation")
public record StockReservation(String id, long version, String ownerId, String merchantId,
        Map<String, Integer> quantities, Instant expiresAt, String state,
        Map<String, Set<String>> stocktakeCandidates) implements Aggregate {
    public StockReservation(String id, long version, String ownerId, String merchantId,
            Map<String, Integer> quantities, Instant expiresAt, String state) {
        this(id, version, ownerId, merchantId, quantities, expiresAt, state, Map.of());
    }

    public StockReservation {
        quantities = Collections.unmodifiableMap(new TreeMap<>(quantities));
        var candidates = new TreeMap<String, Set<String>>();
        if (stocktakeCandidates != null)
            stocktakeCandidates.forEach((stockId, identities) -> candidates.put(stockId, Set.copyOf(identities)));
        require(quantities.keySet().containsAll(candidates.keySet()), InventoryErrorCode.RESERVATION_MISMATCH);
        stocktakeCandidates = Map.copyOf(candidates);
        require(!quantities.isEmpty(), InventoryErrorCode.EMPTY_RESERVATION);
        quantities.values().forEach(com.yifulu.market.types.Checks::qty);
        state = StockReservationState.parse(state).name();
    }
    public StockReservationState stateEnum() {
        return StockReservationState.parse(state);
    }
    public boolean isReserved() {
        return stateEnum().isReserved();
    }
    public boolean isConfirmed() {
        return stateEnum().isConfirmed();
    }
    public boolean isReleased() {
        return stateEnum().isReleased();
    }
    public boolean isTerminal() {
        return stateEnum().isTerminal();
    }
    public StockReservation confirm() {
        require(isReserved(), InventoryErrorCode.RESERVATION_NOT_ACTIVE);
        return new StockReservation(id, version + 1, ownerId, merchantId, quantities, expiresAt,
                StockReservationState.CONFIRMED.name(), stocktakeCandidates);
    }
    public StockReservation release() {
        require(isReserved(), InventoryErrorCode.RESERVATION_NOT_ACTIVE);
        return new StockReservation(id, version + 1, ownerId, merchantId, quantities, expiresAt,
                StockReservationState.RELEASED.name(), stocktakeCandidates);
    }
    public StockReservation extendDeadline(Instant candidateExpiresAt) {
        require(isReserved(), InventoryErrorCode.RESERVATION_NOT_ACTIVE);
        com.yifulu.market.types.Checks.notNull(candidateExpiresAt, "EXPIRES_AT");
        if (!candidateExpiresAt.isAfter(expiresAt))
            return this;
        return new StockReservation(id, version + 1, ownerId, merchantId, quantities, candidateExpiresAt, state,
                stocktakeCandidates);
    }
}
