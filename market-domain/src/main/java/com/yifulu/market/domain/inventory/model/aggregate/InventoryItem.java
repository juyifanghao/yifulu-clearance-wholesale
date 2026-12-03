package com.yifulu.market.domain.inventory.model.aggregate;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import com.yifulu.market.domain.inventory.model.valobj.StocktakeIdentities;
import static com.yifulu.market.types.BusinessException.require;
/** onHand 是未售出的实物销售单位（包括预占），付款后 onHand 减少，sold 增加。 */
@AggregateCode("InventoryItem")
public record InventoryItem(String id, long version, String merchantId, int onHand, int reserved, int sold,
        boolean replenishable, int refundRestockQuota, int frozenLegacyRestockQuota,
        boolean legacySnapshot, LegacyStocktake legacyStocktake) implements Aggregate {
    /** Count-scoped permissions. Known identities survive recounts until they have been booked. */
    public record CountedUnits(int missingBooked, int freshIntakeLimit, Set<String> unverified, Set<String> eligible,
            Set<String> verified, Set<String> presentVerified, StocktakeIdentities identities) {
        public CountedUnits {
            require(missingBooked >= 0 && freshIntakeLimit >= 0, InventoryErrorCode.INVENTORY_INVARIANT);
            unverified = Set.copyOf(unverified);
            eligible = Set.copyOf(eligible);
            verified = Set.copyOf(verified);
            presentVerified = Set.copyOf(presentVerified);
            require(unverified.containsAll(eligible) && verified.containsAll(presentVerified)
                    && Collections.disjoint(unverified, verified), InventoryErrorCode.INVENTORY_INVARIANT);
        }

        private CountedUnits verify(String identity) {
            require(eligible.contains(identity), InventoryErrorCode.LEGACY_STOCKTAKE_LIMIT);
            var remaining = new HashSet<>(unverified);
            var candidates = new HashSet<>(eligible);
            remaining.remove(identity);
            candidates.remove(identity);
            var credited = new HashSet<>(verified);
            var present = new HashSet<>(presentVerified);
            credited.add(identity);
            present.add(identity);
            return new CountedUnits(missingBooked, freshIntakeLimit, remaining, candidates, credited, present,
                    identities);
        }

        private CountedUnits book(int quantity) {
            require(identities != null && quantity == presentVerified.size(),
                    InventoryErrorCode.LEGACY_STOCKTAKE_LIMIT);
            var outstanding = new HashSet<>(verified);
            outstanding.removeAll(presentVerified);
            return new CountedUnits(missingBooked, 0, unverified, eligible, outstanding, Set.of(),
                    identities.intake(presentVerified));
        }

        private CountedUnits depart(int namedLeft, int anonymousLeft, int writtenDown) {
            return new CountedUnits(Math.addExact(missingBooked, writtenDown), 0, unverified, eligible, verified,
                    presentVerified, identities.depart(namedLeft, anonymousLeft));
        }
    }

    public record LegacyStocktake(boolean shortage, int releaseLimit, int orderUnitsRemaining,
            Set<String> pendingOrders, CountedUnits units) {
        public LegacyStocktake(boolean shortage, int releaseLimit, int orderUnitsRemaining, Set<String> pendingOrders) {
            this(shortage, releaseLimit, orderUnitsRemaining, pendingOrders, null);
        }

        public LegacyStocktake {
            require(releaseLimit >= 0 && orderUnitsRemaining >= 0, InventoryErrorCode.INVENTORY_INVARIANT);
            pendingOrders = Set.copyOf(pendingOrders);
            // Snapshots from the total-only writer cannot authorize a named release.
            releaseLimit = units == null ? 0 : Math.min(releaseLimit, units.eligible().size());
        }

        public boolean requiresRecount() {
            return units == null || units.identities() == null;
        }

        private LegacyStocktake withUnits(CountedUnits next) {
            return new LegacyStocktake(shortage, releaseLimit, orderUnitsRemaining, pendingOrders, next);
        }

        public LegacyStocktake clearOrder(String id, int quantity) {
            var pending = new HashSet<>(pendingOrders);
            pending.remove(id);
            return new LegacyStocktake(shortage, releaseLimit, orderUnitsRemaining - quantity, pending, units);
        }
    }

    public InventoryItem(String id, long version, String merchantId, int onHand, int reserved, int sold,
            boolean replenishable, int refundRestockQuota, int frozenLegacyRestockQuota) {
        this(id, version, merchantId, onHand, reserved, sold, replenishable, refundRestockQuota,
                frozenLegacyRestockQuota, frozenLegacyRestockQuota > 0, null);
    }

    public InventoryItem recordStocktake(int correctedOnHand, LegacyStocktake count) {
        return new InventoryItem(id, version + 1, merchantId, correctedOnHand, reserved, sold, replenishable,
                refundRestockQuota, frozenLegacyRestockQuota, legacySnapshot, count);
    }
    public InventoryItem {
        require(onHand >= 0 && reserved >= 0 && reserved <= onHand && sold >= 0
                && frozenLegacyRestockQuota >= 0 && (!replenishable || frozenLegacyRestockQuota == 0)
                && refundRestockQuota >= 0 && (long) refundRestockQuota + frozenLegacyRestockQuota <= sold,
                InventoryErrorCode.INVENTORY_INVARIANT);
    }
    public InventoryItem(String id, long version, String merchantId, int onHand, int reserved, int sold,
            boolean replenishable) {
        this(id, version, merchantId, onHand, reserved, sold, replenishable, 0);
    }
    public InventoryItem(String id, long version, String merchantId, int onHand, int reserved, int sold,
            boolean replenishable, int refundRestockQuota) {
        this(id, version, merchantId, onHand, reserved, sold, replenishable, refundRestockQuota, 0);
    }
    public InventoryItem verifyLegacyRestockUnit(String identity) {
        require(!replenishable && frozenLegacyRestockQuota > 0, InventoryErrorCode.NO_FROZEN_CLEARANCE_ALLOWANCE);
        var count = legacyStocktake;
        if (count != null) {
            require(!count.shortage() && count.releaseLimit() > 0, InventoryErrorCode.LEGACY_STOCKTAKE_LIMIT);
            count = new LegacyStocktake(false, count.releaseLimit() - 1, count.orderUnitsRemaining(),
                    count.pendingOrders(), count.units().verify(identity));
        }
        return new InventoryItem(id, version + 1, merchantId, onHand, reserved, sold, false,
                refundRestockQuota + 1, frozenLegacyRestockQuota - 1, legacySnapshot, count);
    }
    public Set<String> stocktakeSaleCandidates() {
        return legacyStocktake == null || legacyStocktake.requiresRecount()
                ? Set.of()
                : legacyStocktake.units().identities().saleCandidates();
    }

    public boolean conditionReviewPending() {
        return legacyStocktake != null && !legacyStocktake.requiresRecount()
                && legacyStocktake.units().identities().conditionReviewPending();
    }

    public InventoryItem approveRecoveredCondition() {
        var units = legacyStocktake.units();
        var approved = new CountedUnits(units.missingBooked(), units.freshIntakeLimit(), units.unverified(),
                units.eligible(), units.verified(), units.presentVerified(), units.identities().approveCondition());
        return recordStocktake(onHand, legacyStocktake.withUnits(approved));
    }

    public int available() {
        return conditionReviewPending() || legacyStocktake != null && legacyStocktake.requiresRecount()
                ? 0
                : onHand - reserved;
    }
    public InventoryItem reserve(int qty) {
        Checks.qty(qty);
        require(available() >= qty, InventoryErrorCode.OUT_OF_STOCK);
        return new InventoryItem(id, version + 1, merchantId, onHand, Math.addExact(reserved, qty), sold,
                replenishable, refundRestockQuota, frozenLegacyRestockQuota, legacySnapshot, legacyStocktake);
    }
    public InventoryItem release(int qty) {
        Checks.qty(qty);
        require(reserved >= qty, InventoryErrorCode.RESERVATION_MISMATCH);
        var count = legacyStocktake;
        int withheld = 0;
        if (count != null && !count.requiresRecount()) {
            int anonymous = count.units().identities().anonymousReserved();
            withheld = Math.min(qty, anonymous);
            count = count.withUnits(count.units().depart(onHand - anonymous, anonymous - withheld, withheld));
        }
        return new InventoryItem(id, version + 1, merchantId, onHand - withheld, reserved - qty, sold, replenishable,
                refundRestockQuota, frozenLegacyRestockQuota, legacySnapshot, count);
    }
    public InventoryItem confirm(int qty) {
        Checks.qty(qty);
        require(reserved >= qty, InventoryErrorCode.RESERVATION_MISMATCH);
        var count = legacyStocktake;
        if (count != null && !count.requiresRecount()) {
            int anonymousLeft = Math.min(count.units().identities().anonymousReserved(), reserved - qty);
            count = count.withUnits(count.units().depart(onHand - qty - anonymousLeft, anonymousLeft, 0));
        }
        return new InventoryItem(id, version + 1, merchantId, onHand - qty, reserved - qty, Math.addExact(sold, qty),
                replenishable, refundRestockQuota, frozenLegacyRestockQuota, legacySnapshot, count);
    }
    public InventoryItem recordRefundAllowance(int qty) {
        Checks.qty(qty);
        int nextQuota = Math.addExact(refundRestockQuota, qty);
        require((long) nextQuota + frozenLegacyRestockQuota <= sold, InventoryErrorCode.SOLD_QUANTITY_MISMATCH);
        var count = legacyStocktake;
        return new InventoryItem(id, version + 1, merchantId, onHand, reserved, sold, replenishable, nextQuota,
                frozenLegacyRestockQuota, legacySnapshot, count);
    }
    public InventoryItem adjust(int delta) {
        require(delta != 0, InventoryErrorCode.ZERO_ADJUSTMENT);
        if (!replenishable) {
            if (delta > 0) {
                require(delta <= refundRestockQuota, InventoryErrorCode.CLEARANCE_CANNOT_REPLENISH);
                int updated = Math.addExact(onHand, delta);
                require(updated <= 1_000_000, InventoryErrorCode.STOCK_LIMIT);
                var count = legacyStocktake;
                if (count != null) {
                    require(count.units() != null, InventoryErrorCode.LEGACY_STOCKTAKE_LIMIT);
                    count = new LegacyStocktake(count.shortage(), count.releaseLimit(), count.orderUnitsRemaining(),
                            count.pendingOrders(), count.units().book(delta));
                }
                return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold - delta, false,
                        refundRestockQuota - delta, frozenLegacyRestockQuota, legacySnapshot, count);
            }
            int updated = Math.addExact(onHand, delta);
            require(updated >= reserved, InventoryErrorCode.CANNOT_REMOVE_RESERVED_STOCK);
            var count = legacyStocktake;
            if (count != null && !count.requiresRecount()) {
                int anonymous = count.units().identities().anonymousReserved();
                count = count.withUnits(count.units().depart(updated - anonymous, anonymous, 0));
            }
            return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold, false, refundRestockQuota,
                    frozenLegacyRestockQuota, legacySnapshot, count);
        }
        int updated = Math.addExact(onHand, delta);
        require(updated >= reserved, InventoryErrorCode.CANNOT_REMOVE_RESERVED_STOCK);
        require(updated <= 1_000_000, InventoryErrorCode.STOCK_LIMIT);
        int consumedQuota = delta > 0 ? Math.min(delta, refundRestockQuota) : 0;
        return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold - consumedQuota, true,
                refundRestockQuota - consumedQuota);
    }
}
