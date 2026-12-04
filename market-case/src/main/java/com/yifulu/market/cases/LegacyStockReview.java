package com.yifulu.market.cases;

import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.StocktakeIdentities;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.time.Instant;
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
        loadRefundedAfterSalesHistory(tx, merchant, histories);
        if (histories.values().stream()
                .noneMatch(history -> history.possiblyKept || history.kept > 0 || history.originalSales != null))
            return;
        loadVerifiedRestockReviews(tx, merchant, histories);
        var stocksWithSales = new HashSet<String>();
        histories.forEach((id, history) -> {
            if (history.kept > 0 || history.originalSales != null)
                stocksWithSales.add(id);
        });
        if (stocksWithSales.isEmpty())
            return;
        loadConfirmedSalesHistory(tx, merchant, histories, stocksWithSales);
    }

    private static void loadRefundedAfterSalesHistory(
            ReadRepository tx, String merchant, Map<String, HistoricalGrants> histories) {
        visitPages(tx, AfterSalesCase.class, merchant, "REFUNDED", sources -> {
            var refunds = tx.findAll(RefundOrder.class,
                    sources.stream().map(source -> "refund_" + source.id()).toList());
            var confirmed = sources.stream().filter(source -> {
                var refund = refunds.get("refund_" + source.id());
                return refund != null && refund.stateEnum() == RefundOrderState.SUCCEEDED
                        && source.id().equals(refund.afterSalesId())
                        && source.orderId().equals(refund.orderId()) && merchant.equals(refund.merchantId());
            }).toList();
            var orders = tx.findAll(TradeOrder.class, confirmed.stream().map(AfterSalesCase::orderId).toList());
            for (var source : confirmed) {
                var order = orders.get(source.orderId());
                require(order != null, CommonErrorCode.NOT_FOUND);
                if (order.sceneEnum() != MarketScene.CLEARANCE || !merchant.equals(order.merchantId()))
                    continue;
                source.allocation().quantities().forEach((line, quantity) -> {
                    var history = histories.get(order.line(line).stockId());
                    if (history != null)
                        history.record(source, order, line, quantity,
                                refunds.get("refund_" + source.id()).confirmedAt());
                });
            }
        });
    }

    private static void loadVerifiedRestockReviews(
            ReadRepository tx, String merchant, Map<String, HistoricalGrants> histories) {
        visitPages(tx, ReviewRecord.class, merchant, "LEGACY_RESTOCK_UNIT_VERIFIED", reviews -> {
            for (var review : reviews) {
                var history = histories.get(review.targetId());
                if (history != null && review.targetType().equals("InventoryItem"))
                    history.verified++;
            }
        });
    }

    private static void loadConfirmedSalesHistory(
            ReadRepository tx,
            String merchant,
            Map<String, HistoricalGrants> histories,
            Set<String> stocksWithSales) {
        visitPages(tx, StockReservation.class, merchant, "CONFIRMED", holds -> {
            var orderIds = holds.stream()
                    .filter(hold -> !Collections.disjoint(hold.quantities().keySet(), stocksWithSales))
                    .map(StockReservation::id).toList();
            var orders = tx.findAll(TradeOrder.class, orderIds);
            for (var hold : holds) {
                if (Collections.disjoint(hold.quantities().keySet(), stocksWithSales))
                    continue;
                var order = orders.get(hold.id());
                require(order != null, CommonErrorCode.NOT_FOUND);
                recordConfirmedOrderSales(order, hold, histories, stocksWithSales);
            }
        });
    }

    private static void recordConfirmedOrderSales(
            TradeOrder order,
            StockReservation hold,
            Map<String, HistoricalGrants> histories,
            Set<String> stocksWithSales) {
        for (var line : order.lines()) {
            if (!stocksWithSales.contains(line.stockId()) || !hold.quantities().containsKey(line.stockId()))
                continue;
            var history = histories.get(line.stockId());
            int refunded = order.refundBudget().paidQty().getOrDefault(line.lineId(), 0);
            history.nonRefunded += line.quantity() - refunded;
            if (history.originalSales != null) {
                history.originalSales.confirmed += line.quantity();
                if (refunded == 0)
                    history.originalSales.sales.merge(order.createdAt(), (long) line.quantity(), Math::addExact);
            }
        }
    }

    private static final class HistoricalGrants {
        long granted;
        long verified;
        long nonRefunded;
        long kept;
        boolean possiblyKept;

        OriginalSales originalSales;

        void record(AfterSalesCase source, TradeOrder order, String line, int quantity, Instant confirmedAt) {
            boolean refundOnly = source.typeEnum().isRefundOnly();
            if (source.legacyRestockSource()) {
                granted += quantity;
                if (originalSales != null && confirmedAt != null
                        && (!refundOnly || order.shipped().getOrDefault(line, 0) == 0))
                    originalSales.returns.merge(confirmedAt, (long) quantity, Math::addExact);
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
        require(!legacyStockReviewRequired(tx, item), InventoryErrorCode.LEGACY_STOCK_REVIEW_REQUIRED);
    }

    private static boolean openLine(TradeOrder order, String stockId) {
        return (order.stateEnum().isPayableWindow() || order.stateEnum().isActive())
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
        if (order.sceneEnum() != MarketScene.CLEARANCE)
            return false;
        return stockIds.stream().anyMatch(id -> requiresOrderReview(tx, order, tx.get(InventoryItem.class, id)));
    }

    public static void requireFulfillmentAllowed(Repository tx, TradeOrder order, Set<String> stockIds) {
        if (order.sceneEnum() != MarketScene.CLEARANCE)
            return;
        for (String id : new TreeSet<>(stockIds))
            require(!requiresOrderReview(tx, order, tx.getForUpdate(InventoryItem.class, id)),
                    InventoryErrorCode.LEGACY_FULFILLMENT_REVIEW_REQUIRED);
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
                        CommonErrorCode.SELF_ARBITRATION_FORBIDDEN);
            cursor = ownOrders.size() == 200 ? ownOrders.get(ownOrders.size() - 1).id() : null;
        } while (cursor != null);
    }

    record Manifest(Set<String> newReturns, Set<String> verifiedReturns, Set<String> fresh,
            Set<String> booked, Set<String> historicalIntakes, Set<String> originals, int ambiguousReturns,
            Map<String, String> inspectedReturns) {}

    // Quantity-only reservations have no original serial. A later sale can use an already
    // booked return once. This ceiling only admits a separately evidenced original asset.
    private static final class OriginalSales {
        long confirmed;
        final NavigableMap<Instant, Long> returns = new TreeMap<>();
        final NavigableMap<Instant, Long> sales = new TreeMap<>();

        int capacity(int batchSize, long spent) {
            long possibleResales = 0;
            long ready = 0;
            var remaining = returns.entrySet().iterator();
            var next = remaining.hasNext() ? remaining.next() : null;
            for (var sale : sales.entrySet()) {
                while (next != null && !next.getKey().isAfter(sale.getKey())) {
                    ready += next.getValue();
                    next = remaining.hasNext() ? remaining.next() : null;
                }
                long used = Math.min(ready, sale.getValue());
                possibleResales += used;
                ready -= used;
            }
            return Math.toIntExact(Math.max(0L, batchSize - confirmed + Math.min(spent, possibleResales)));
        }
    }

    private record WarehouseCommitments(
            Set<String> currentOrders,
            Set<String> pendingOrders,
            long pendingDemand,
            long paidAtWarehouse) {}

    private record IdentityLedgerContext(int booked, long spent, StocktakeIdentities ledger) {}

    static InventoryItem count(ReadRepository tx, InventoryItem item, int countedOnHand, Manifest manifest,
            com.yifulu.market.types.Codec codec) {
        require(countedOnHand >= 0 && countedOnHand <= 1_000_000, InventoryErrorCode.INVALID_STOCK_COUNT);
        var prior = item.legacyStocktake();
        require(prior != null || legacyStockReviewRequired(tx, item), InventoryErrorCode.NO_LEGACY_STOCK_REVIEW);
        WarehouseCommitments commitments = scanWarehouseCommitments(tx, item, countedOnHand, manifest, prior);
        var priorUnits = prior == null ? null : prior.units();
        var unverified = new HashSet<>(manifest.newReturns());
        if (priorUnits != null)
            unverified.addAll(priorUnits.unverified());
        var verified = priorUnits == null ? Set.<String>of() : priorUnits.verified();
        int missing = recoverMissingBookedUnits(tx, item, prior, priorUnits, codec);
        int booked = Math.addExact(item.onHand(), missing);
        IdentityLedgerContext ledgerContext = resolveIdentityLedger(tx, item, manifest, priorUnits, booked);
        return reconcileCountedStocktake(
                item, countedOnHand, manifest, commitments, unverified, verified, ledgerContext);
    }

    private static WarehouseCommitments scanWarehouseCommitments(
            ReadRepository tx,
            InventoryItem item,
            int countedOnHand,
            Manifest manifest,
            InventoryItem.LegacyStocktake prior) {
        var pending = new TreeSet<String>();
        long[] paidAtWarehouse = {0};
        long[] pendingDemand = {0};
        var currentOrders = new TreeSet<String>();
        int identified = manifest.booked().size() + manifest.originals().size() + manifest.fresh().size()
                + manifest.verifiedReturns().size() + manifest.newReturns().size();
        boolean recheckCommitments = countedOnHand > identified || manifest.originals().stream()
                .anyMatch(id -> id.startsWith("U:"));
        visitPages(tx, TradeOrder.class, item.merchantId(), null, orders -> orders.forEach(order -> {
            if (order.sceneEnum() != MarketScene.CLEARANCE || !openLine(order, item.id()))
                return;
            currentOrders.add(order.id());
            int needed = warehouseDemand(order, item.id());
            if (prior == null || recheckCommitments || prior.pendingOrders().contains(order.id())) {
                pending.add(order.id());
                pendingDemand[0] += needed;
            }
            if (order.paymentStateEnum() == OrderPaymentState.PAID)
                paidAtWarehouse[0] += needed;
        }));
        return new WarehouseCommitments(currentOrders, pending, pendingDemand[0], paidAtWarehouse[0]);
    }

    private static int recoverMissingBookedUnits(
            ReadRepository tx,
            InventoryItem item,
            InventoryItem.LegacyStocktake prior,
            InventoryItem.CountedUnits priorUnits,
            com.yifulu.market.types.Codec codec) {
        if (prior == null || priorUnits != null)
            return priorUnits == null ? 0 : priorUnits.missingBooked();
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
        return Math.toIntExact(writtenDown[0]);
    }

    private static IdentityLedgerContext resolveIdentityLedger(
            ReadRepository tx,
            InventoryItem item,
            Manifest manifest,
            InventoryItem.CountedUnits priorUnits,
            int booked) {
        var ledger = priorUnits == null ? null : priorUnits.identities();
        var history = new HistoricalGrants();
        boolean newOriginal = manifest.originals().stream().anyMatch(id -> id.startsWith("O:"))
                && (ledger == null || !ledger.originals().containsAll(manifest.originals()));
        if (ledger == null || newOriginal)
            history.originalSales = new OriginalSales();
        loadMerchantHistory(tx, item.merchantId(), Map.of(item.id(), history));
        long spent = Math.max(0L, history.granted - item.frozenLegacyRestockQuota() - history.verified);
        if (history.originalSales != null) {
            var lot = tx.get(ClearanceLot.class, item.id());
            int capacity = history.originalSales.capacity(lot.sellableUnits(), spent);
            ledger = ledger == null ? StocktakeIdentities.initial(booked, capacity) : ledger.allowOriginals(capacity);
        }
        return new IdentityLedgerContext(booked, spent, ledger);
    }

    private static InventoryItem reconcileCountedStocktake(
            InventoryItem item,
            int countedOnHand,
            Manifest manifest,
            WarehouseCommitments commitments,
            Set<String> unverified,
            Set<String> verified,
            IdentityLedgerContext ledgerContext) {
        int booked = ledgerContext.booked();
        long paidAtWarehouse = commitments.paidAtWarehouse();
        var named = new TreeSet<>(manifest.booked());
        named.addAll(manifest.originals());
        var presentCredits = new TreeSet<>(manifest.verifiedReturns());
        presentCredits.addAll(manifest.fresh());
        var outstanding = new TreeSet<>(verified);
        outstanding.addAll(manifest.fresh());
        require(outstanding.size() <= item.refundRestockQuota(), InventoryErrorCode.LEGACY_STOCKTAKE_LIMIT);
        // A missing A is a book loss. A separately identified return B is physically here,
        // but neither saleable nor available for a buyer's commitment before its intake.
        int general = countedOnHand - manifest.newReturns().size() - presentCredits.size();
        require(named.size() <= general && named.size() <= booked, InventoryErrorCode.LEGACY_STOCKTAKE_LIMIT);
        boolean shortage = general < paidAtWarehouse + item.reserved();
        require(named.isEmpty() || named.size() <= general - paidAtWarehouse,
                InventoryErrorCode.LEGACY_STOCKTAKE_LIMIT);
        // onHand already contains reserved. Count an anonymous reservation alongside a named shelf
        // unit only if there is both a separate physical piece and a separate existing book unit.
        long separate = Math.min(booked - named.size(), general - paidAtWarehouse - named.size());
        int anonymousHolds = (int) Math.max(0, Math.min(item.reserved(), separate));
        int corrected = Math.max(item.reserved(), named.size() + anonymousHolds);
        var countedReturns = new TreeSet<>(manifest.newReturns());
        countedReturns.addAll(presentCredits);
        for (String unit : manifest.booked())
            if (ledgerContext.ledger().bookedReturns().contains(unit))
                countedReturns.add(unit);
        var ledger = ledgerContext.ledger().recount(named, manifest.originals(), manifest.historicalIntakes(),
                ledgerContext.spent(), corrected - named.size(), countedReturns, manifest.inspectedReturns());
        int limit = manifest.newReturns().size();
        require(limit <= item.frozenLegacyRestockQuota()
                && (manifest.ambiguousReturns() == 0 || ledger.historicalIntakes().size() >= ledgerContext.spent()),
                InventoryErrorCode.LEGACY_STOCKTAKE_LIMIT);
        require(!shortage || limit + presentCredits.size() == 0, InventoryErrorCode.LEGACY_STOCKTAKE_LIMIT);
        long totalCommitments = paidAtWarehouse + item.reserved();
        var pending = new TreeSet<>(commitments.pendingOrders());
        long pendingDemand = commitments.pendingDemand();
        if (shortage) {
            pending.addAll(commitments.currentOrders());
            pendingDemand = totalCommitments;
        }
        int orderCapacity = (int) Math.max(0, Math.min(pendingDemand,
                general - (totalCommitments - pendingDemand) - (corrected - item.reserved())));
        var units = new InventoryItem.CountedUnits(booked - corrected, 0, unverified,
                manifest.newReturns(), outstanding, presentCredits, ledger);
        return item.recordStocktake(corrected,
                new InventoryItem.LegacyStocktake(shortage, limit, orderCapacity, pending, units));
    }
}
