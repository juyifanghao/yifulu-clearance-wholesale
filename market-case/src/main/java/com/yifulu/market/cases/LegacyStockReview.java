package com.yifulu.market.cases;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.StocktakeIdentities;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.operations.model.aggregate.Records.ReviewRecord;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.*;
import java.util.function.Consumer;
import static com.yifulu.market.types.BusinessException.require;

/** Historical grants had order-line quantities, but positive adjustments had no source-unit identity. */
public final class LegacyStockReview {
    private LegacyStockReview() {
    }

    private static <T extends Aggregate> void visitPages(ReadRepository tx, Class<T> type, String merchant,
            String state, Consumer<List<T>> visitor) {
        String cursor = null;
        do {
            var rows = tx.query(type, new Repository.Query(null, merchant, state, cursor, 200));
            if (!rows.isEmpty())
                visitor.accept(rows);
            cursor = rows.size() == 200 ? rows.get(rows.size() - 1).id() : null;
        } while (cursor != null);
    }

    public static boolean legacyStockReviewRequired(ReadRepository tx, InventoryItem item) {
        if (item.replenishable() || !item.legacySnapshot())
            return false;
        if (item.legacyStocktake() != null)
            return item.legacyStocktake().shortage() || item.legacyStocktake().requiresRecount();
        return pausedStockIds(tx, List.of(item)).contains(item.id());
    }

    /** Uses the caller's read snapshot. Only unresolved legacy stock on this page needs historical evidence. */
    public static Set<String> pausedStockIds(ReadRepository tx, Collection<InventoryItem> items) {
        var paused = new HashSet<String>();
        var unresolved = new HashMap<String, List<InventoryItem>>();
        for (var item : items) {
            if (item.replenishable() || !item.legacySnapshot())
                continue;
            if (item.legacyStocktake() == null)
                unresolved.computeIfAbsent(item.merchantId(), ignored -> new ArrayList<>()).add(item);
            else if (item.legacyStocktake().shortage() || item.legacyStocktake().requiresRecount())
                paused.add(item.id());
        }
        unresolved.forEach((merchant, stocks) -> {
            var histories = new HashMap<String, HistoricalGrants>();
            for (var item : stocks)
                histories.put(item.id(), new HistoricalGrants());
            loadMerchantHistory(tx, merchant, histories);
            for (var item : stocks)
                if (histories.get(item.id()).requiresReview(item))
                    paused.add(item.id());
        });
        return Set.copyOf(paused);
    }

    private static void loadMerchantHistory(ReadRepository tx, String merchant,
            Map<String, HistoricalGrants> histories) {
        visitPages(tx, AfterSalesCase.class, merchant, "REFUNDED", sources -> {
            var refunds = tx.findAll(RefundOrder.class,
                    sources.stream().map(source -> "refund_" + source.id()).toList());
            var confirmed = sources.stream().filter(source -> {
                var refund = refunds.get("refund_" + source.id());
                return refund != null && refund.state().equals("SUCCEEDED") && source.id().equals(refund.afterSalesId())
                        && source.orderId().equals(refund.orderId()) && merchant.equals(refund.merchantId());
            }).toList();
            var orders = tx.findAll(TradeOrder.class, confirmed.stream().map(AfterSalesCase::orderId).toList());
            for (var source : confirmed) {
                var order = orders.get(source.orderId());
                require(order != null, "NOT_FOUND");
                if (!order.scene().equals("CLEARANCE") || !merchant.equals(order.merchantId()))
                    continue;
                source.allocation().quantities().forEach((line, quantity) -> {
                    var history = histories.get(order.line(line).stockId());
                    if (history != null)
                        history.record(source, order, line, quantity);
                });
            }
        });
        if (histories.values().stream().noneMatch(history -> history.possiblyKept || history.kept > 0))
            return;
        visitPages(tx, ReviewRecord.class, merchant, "LEGACY_RESTOCK_UNIT_VERIFIED", reviews -> {
            for (var review : reviews) {
                var history = histories.get(review.targetId());
                if (history != null && review.targetType().equals("InventoryItem"))
                    history.verified++;
            }
        });
        var keptStocks = new HashSet<String>();
        histories.forEach((id, history) -> {
            if (history.kept > 0)
                keptStocks.add(id);
        });
        if (keptStocks.isEmpty())
            return;
        visitPages(tx, StockReservation.class, merchant, "CONFIRMED", holds -> {
            var orderIds = holds.stream().filter(hold -> !Collections.disjoint(hold.quantities().keySet(), keptStocks))
                    .map(StockReservation::id).toList();
            var orders = tx.findAll(TradeOrder.class, orderIds);
            for (var hold : holds) {
                if (Collections.disjoint(hold.quantities().keySet(), keptStocks))
                    continue;
                var order = orders.get(hold.id());
                require(order != null, "NOT_FOUND");
                for (var line : order.lines()) {
                    if (keptStocks.contains(line.stockId()) && hold.quantities().containsKey(line.stockId()))
                        histories.get(line.stockId()).nonRefunded += line.quantity()
                                - order.refundBudget().paidQty().getOrDefault(line.lineId(), 0);
                }
            }
        });
    }

    private static final class HistoricalGrants {
        long granted;
        long verified;
        long nonRefunded;
        long kept;
        boolean possiblyKept;

        void record(AfterSalesCase source, TradeOrder order, String line, int quantity) {
            boolean refundOnly = source.type().equals("REFUND_ONLY");
            if (source.legacyRestockSource()) {
                granted += quantity;
                if (refundOnly && order.shipped().getOrDefault(line, 0) > 0
                        && order.refundBudget().paidQty().getOrDefault(line, 0) > order.refundBudget()
                                .unshippedRefundedQty().getOrDefault(line, 0))
                    possiblyKept = true;
            }
            if (refundOnly) {
                var target = source.refundTarget();
                if (order.received().getOrDefault(line, 0) == order.line(line).quantity())
                    kept += quantity;
                else if (target != null)
                    kept += target.postReceipt().getOrDefault(line, 0) + target.inTransit().getOrDefault(line, 0);
            }
        }

        boolean requiresReview(InventoryItem item) {
            // Spent credits leave no balance. Confirmed sales minus refunds plus proven kept goods
            // gives a lower bound for sold after subtracting independently verified returns.
            return (kept > 0 && nonRefunded + kept - verified > item.sold())
                    || (possiblyKept && granted > item.frozenLegacyRestockQuota() + verified);
        }
    }

    public static int legacyRestockReleaseLimit(ReadRepository tx, InventoryItem item) {
        if (legacyStockReviewRequired(tx, item))
            return 0;
        var count = item.legacyStocktake();
        return count == null
                ? item.frozenLegacyRestockQuota()
                : Math.min(item.frozenLegacyRestockQuota(), count.releaseLimit());
    }

    static void requireSaleAllowed(ReadRepository tx, InventoryItem item) {
        require(!legacyStockReviewRequired(tx, item), "LEGACY_STOCK_REVIEW_REQUIRED");
    }

    private static boolean openLine(TradeOrder order, String stockId) {
        return Set.of("PENDING_PAYMENT", "CLOSING", "ACTIVE").contains(order.state())
                && order.lines().stream()
                        .anyMatch(line -> line.stockId().equals(stockId)
                                && line.quantity() > (long) order.received().getOrDefault(line.lineId(), 0)
                                        + order.refundBudget().unshippedRefundedQty().getOrDefault(line.lineId(), 0)
                                        + order.refundBudget().inTransitRefundedQty().getOrDefault(line.lineId(), 0));
    }

    private static boolean requiresOrderReview(ReadRepository tx, TradeOrder order, InventoryItem item) {
        if (!openLine(order, item.id()))
            return false;
        var count = item.legacyStocktake();
        return count == null ? legacyStockReviewRequired(tx, item) : count.pendingOrders().contains(order.id());
    }

    public static boolean legacyFulfillmentReviewRequired(ReadRepository tx, TradeOrder order, Set<String> stockIds) {
        if (!order.scene().equals("CLEARANCE"))
            return false;
        return stockIds.stream().anyMatch(id -> requiresOrderReview(tx, order, tx.get(InventoryItem.class, id)));
    }

    public static void requireFulfillmentAllowed(Repository tx, TradeOrder order, Set<String> stockIds) {
        if (!order.scene().equals("CLEARANCE"))
            return;
        for (String id : new TreeSet<>(stockIds))
            require(!requiresOrderReview(tx, order, tx.getForUpdate(InventoryItem.class, id)),
                    "LEGACY_FULFILLMENT_REVIEW_REQUIRED");
    }

    static int warehouseDemand(TradeOrder order, String stockId) {
        int total = 0;
        for (var line : order.lines()) {
            if (!line.stockId().equals(stockId))
                continue;
            String id = line.lineId();
            boolean pickup = order.delivery().method() == DeliveryMethod.PICKUP;
            int leftWarehouse = (pickup ? order.received() : order.shipped()).getOrDefault(id, 0);
            total = Math.addExact(total, Math.max(0, line.quantity() - leftWarehouse
                    - order.refundBudget().unshippedRefundedQty().getOrDefault(id, 0)
                    - (pickup ? order.refundBudget().inTransitRefundedQty().getOrDefault(id, 0) : 0)));
        }
        return total;
    }

    static void requireIndependentCounter(ReadRepository tx, InventoryItem stock, String operator) {
        String cursor = null;
        do {
            var ownOrders = tx.query(TradeOrder.class,
                    new Repository.Query(operator, stock.merchantId(), null, cursor, 200));
            for (var order : ownOrders)
                require(order.lines().stream().noneMatch(line -> line.stockId().equals(stock.id())),
                        "SELF_ARBITRATION_FORBIDDEN");
            cursor = ownOrders.size() == 200 ? ownOrders.get(ownOrders.size() - 1).id() : null;
        } while (cursor != null);
    }

    record Manifest(Set<String> newReturns, Set<String> verifiedReturns, Set<String> fresh,
            Set<String> booked, Set<String> historicalIntakes, Set<String> originals, int ambiguousReturns) {}

    static InventoryItem count(ReadRepository tx, InventoryItem item, int countedOnHand, Manifest manifest,
            com.yifulu.market.types.Codec codec) {
        require(countedOnHand >= 0 && countedOnHand <= 1_000_000, "INVALID_STOCK_COUNT");
        var prior = item.legacyStocktake();
        require(prior != null || legacyStockReviewRequired(tx, item), "NO_LEGACY_STOCK_REVIEW");
        var pending = new TreeSet<String>();
        long[] paidAtWarehouse = {0};
        long[] pendingDemand = {0};
        var currentOrders = new TreeSet<String>();
        int identified = manifest.booked().size() + manifest.originals().size() + manifest.fresh().size()
                + manifest.verifiedReturns().size() + manifest.newReturns().size();
        boolean recheckCommitments = countedOnHand > identified || manifest.originals().stream()
                .anyMatch(id -> id.startsWith("U:"));
        visitPages(tx, TradeOrder.class, item.merchantId(), null, orders -> orders.forEach(order -> {
            if (!order.scene().equals("CLEARANCE") || !openLine(order, item.id()))
                return;
            currentOrders.add(order.id());
            int needed = warehouseDemand(order, item.id());
            if (prior == null || recheckCommitments || prior.pendingOrders().contains(order.id())) {
                pending.add(order.id());
                pendingDemand[0] += needed;
            }
            if (order.paymentState().equals("PAID"))
                paidAtWarehouse[0] += needed;
        }));
        var priorUnits = prior == null ? null : prior.units();
        var unverified = new HashSet<>(manifest.newReturns());
        if (priorUnits != null)
            unverified.addAll(priorUnits.unverified());
        var verified = priorUnits == null ? Set.<String>of() : priorUnits.verified();
        int missing = priorUnits == null ? 0 : priorUnits.missingBooked();
        if (prior != null && priorUnits == null) {
            // Recover write-downs recorded by the previous total-only writer.
            long[] writtenDown = {0};
            visitPages(tx, ReviewRecord.class, item.merchantId(), "LEGACY_STOCKTAKE_RECORDED", reviews -> {
                for (var review : reviews) {
                    if (review.targetType().equals("InventoryItem") && review.targetId().equals(item.id())
                            && codec.parse(review.snapshotJson()) instanceof Map<?, ?> snapshot
                            && snapshot.get("priorOnHand") instanceof Number before
                            && snapshot.get("correctedOnHand") instanceof Number after)
                        writtenDown[0] += before.longValue() - after.longValue();
                }
            });
            missing = Math.toIntExact(writtenDown[0]);
        }
        int booked = Math.addExact(item.onHand(), missing);
        var ledger = priorUnits == null ? null : priorUnits.identities();
        if (ledger == null) {
            long[] confirmedSales = {0};
            visitPages(tx, StockReservation.class, item.merchantId(), "CONFIRMED", holds -> {
                for (var hold : holds)
                    confirmedSales[0] += hold.quantities().getOrDefault(item.id(), 0);
            });
            var lot = tx.get(ClearanceLot.class, item.id());
            ledger = StocktakeIdentities.initial(booked, (int) Math.max(0L, lot.sellableUnits() - confirmedSales[0]));
        }
        var named = new TreeSet<>(manifest.booked());
        named.addAll(manifest.originals());
        var presentCredits = new TreeSet<>(manifest.verifiedReturns());
        presentCredits.addAll(manifest.fresh());
        var outstanding = new TreeSet<>(verified);
        outstanding.addAll(manifest.fresh());
        require(outstanding.size() <= item.refundRestockQuota(), "LEGACY_STOCKTAKE_LIMIT");
        // A missing A is a book loss. A separately identified return B is physically here,
        // but neither saleable nor available for a buyer's commitment before its intake.
        int general = countedOnHand - manifest.newReturns().size() - presentCredits.size();
        require(named.size() <= general && named.size() <= booked, "LEGACY_STOCKTAKE_LIMIT");
        boolean shortage = general < paidAtWarehouse[0] + item.reserved();
        require(named.isEmpty() || named.size() <= general - paidAtWarehouse[0], "LEGACY_STOCKTAKE_LIMIT");
        // onHand already contains reserved. Count an anonymous reservation alongside a named shelf
        // unit only if there is both a separate physical piece and a separate existing book unit.
        long separate = Math.min(booked - named.size(), general - paidAtWarehouse[0] - named.size());
        int anonymousHolds = (int) Math.max(0, Math.min(item.reserved(), separate));
        int corrected = Math.max(item.reserved(), named.size() + anonymousHolds);
        var history = new HistoricalGrants();
        loadMerchantHistory(tx, item.merchantId(), Map.of(item.id(), history));
        long spent = Math.max(0L, history.granted - item.frozenLegacyRestockQuota() - history.verified);
        var countedReturns = new TreeSet<>(manifest.newReturns());
        countedReturns.addAll(presentCredits);
        for (String unit : manifest.booked())
            if (ledger.bookedReturns().contains(unit))
                countedReturns.add(unit);
        ledger = ledger.recount(named, manifest.originals(), manifest.historicalIntakes(), spent,
                corrected - named.size(), countedReturns);
        int limit = manifest.newReturns().size();
        require(limit <= item.frozenLegacyRestockQuota()
                && (manifest.ambiguousReturns() == 0 || ledger.historicalIntakes().size() >= spent),
                "LEGACY_STOCKTAKE_LIMIT");
        require(!shortage || limit + presentCredits.size() == 0, "LEGACY_STOCKTAKE_LIMIT");
        long commitments = paidAtWarehouse[0] + item.reserved();
        if (shortage) {
            pending.addAll(currentOrders);
            pendingDemand[0] = commitments;
        }
        int orderCapacity = (int) Math.max(0, Math.min(pendingDemand[0],
                general - (commitments - pendingDemand[0]) - (corrected - item.reserved())));
        var units = new InventoryItem.CountedUnits(booked - corrected, 0, unverified,
                manifest.newReturns(), outstanding, presentCredits, ledger);
        return item.recordStocktake(corrected,
                new InventoryItem.LegacyStocktake(shortage, limit, orderCapacity, pending, units));
    }
}
