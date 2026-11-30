package com.yifulu.market.verification;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.cases.LegacyStockReview;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.inventory.model.aggregate.*;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class LegacyConsumedRestockTest {
    record History(String stockId, String sourceId, String lineId, String openOrderId, String keptOrderId,
            String quoteId) {}

    static History prepare(Fixture f, String orderState) {
        return prepare(f, orderState, 2, false);
    }

    static History prepare(Fixture f, String orderState, int lotUnits, boolean extraReservation) {
        return prepare(f, orderState, lotUnits, extraReservation, 1);
    }

    static History prepare(Fixture f, String orderState, int lotUnits, boolean extraReservation, int resaleQuantity) {
        var lot = f.lot("PIECE", lotUnits);
        var first = f.order(lot.id(), 1);
        f.paid(first);
        var original = refund(f, first);
        var quota = f.get(InventoryItem.class, lot.id());
        var adjust = new StockAdjust(lot.id(), quota.version(), 1, "A 已按原单实物回补");
        String key = f.key();
        var replenished = f.inventory.stock(SELLER, key, adjust);
        assertEquals(replenished, f.inventory.stock(SELLER, key, adjust));
        var second = f.order(lot.id(), 1);
        f.paid(second);
        var parcel = f.ship(second, 1);
        f.fulfill.receive(BUYER, f.key(), new Receive(parcel.id(), parcel.quantities()));
        var kept = refund(f, second);
        String quoteId = f.preview(BUYER, lot.id(), 1).id();
        String open = "";
        if (!orderState.equals("SHELF")) {
            assertTrue(Set.of("RESERVED", "PAID").contains(orderState));
            var resale = f.order(lot.id(), resaleQuantity);
            open = resale.id();
            if (orderState.equals("PAID"))
                f.paid(resale);
        }
        if (extraReservation)
            f.order(lot.id(), 1);
        // Only the old writer's refund metadata and its extra blanket credit differ. All sales,
        // intake receipts, reservations, delivery and payment facts above went through real cases.
        f.db.transact(tx -> {
            for (var id : List.of(original.id(), kept.id())) {
                var source = tx.getForUpdate(AfterSalesCase.class, id);
                var fields = fields(f, source);
                fields.remove("refundTarget");
                fields.remove("legacyRestockSource");
                tx.save(f.json.convertSnapshot(fields, AfterSalesCase.class), source.version());
            }
            var stock = tx.getForUpdate(InventoryItem.class, lot.id());
            tx.save(restoreStock(f, stock, 1), stock.version());
            return null;
        });
        return new History(lot.id(), original.id(), first.lines().get(0).lineId(), open, second.id(), quoteId);
    }

    private static InventoryItem restoreStock(Fixture f, InventoryItem stock, int oldBalance) {
        var fields = fields(f, stock);
        fields.remove("legacySnapshot");
        fields.remove("legacyStocktake");
        fields.remove("frozenLegacyRestockQuota");
        fields.put("refundRestockQuota", oldBalance);
        return f.json.convertSnapshot(fields, InventoryItem.class);
    }

    private static Map<String, Object> fields(Fixture f, com.yifulu.market.domain.shared.Aggregate aggregate) {
        var fields = new LinkedHashMap<String, Object>();
        ((Map<?, ?>) f.json.parse(f.json.encode(aggregate))).forEach((k, v) -> fields.put((String) k, v));
        fields.put("version", aggregate.version() + 1);
        return fields;
    }

    static AfterSalesCase refund(Fixture f, TradeOrder order) {
        var after = f.refund(order, 1);
        f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "核对原单"));
        var payment = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
        f.after.confirmRefund(FINANCE, f.key(), new RefundConfirm(payment.id(), f.key(), payment.amountCents()));
        return after;
    }

    private static RecordLegacyStocktake.Unit credit(AfterSalesCase source) {
        return new RecordLegacyStocktake.Unit(source.id(), source.allocation().quantities().keySet().iterator().next(),
                1, "refunded-unit", "REFUND_CREDIT");
    }

    @ParameterizedTest
    @ValueSource(strings = {"SHELF", "RESERVED", "PAID"})
    void alreadyCountedUnitCannotReleaseAnotherCredit(String orderState) {
        try (var f = new Fixture()) {
            var h = prepare(f, orderState);
            var stock = f.get(InventoryItem.class, h.stockId());
            assertTrue(f.db.readOnly(tx -> LegacyStockReview.legacyStockReviewRequired(tx, stock)).booleanValue());
            assertEquals(orderState.equals("PAID") ? 0 : 1, stock.onHand());
            assertEquals(orderState.equals("RESERVED") ? 1 : 0, stock.reserved());
            reject("LEGACY_STOCK_REVIEW_REQUIRED", () -> f.order(h.stockId(), 1));
            reject("LEGACY_STOCK_REVIEW_REQUIRED", () -> f.checkout.place(BUYER, f.key(), new PlaceOrder(h.quoteId())));
            var physical = LegacyClearanceRestockTest.photo(f, 4);
            var originalProof = f.get(AfterSalesCase.class, h.sourceId()).evidenceIds().get(0);
            reject("INVALID_RESTOCK_EVIDENCE", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(),
                    new VerifyLegacyRestockUnit(h.sourceId(), h.lineId(), 1, "A", originalProof, "原买家凭据")));
            var unit = new VerifyLegacyRestockUnit(h.sourceId(), h.lineId(), 1, "A", physical, "货架上已回补的 A");
            reject("LEGACY_STOCK_REVIEW_REQUIRED", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(), unit));
            var kept = f.get(TradeOrder.class, h.keptOrderId());
            assertFalse(f.db.readOnly(tx -> LegacyStockReview.legacyFulfillmentReviewRequired(tx, kept,
                    Set.of(h.stockId()))).booleanValue());
            var count = new RecordLegacyStocktake(h.stockId(), stock.version(), 1, physical, "实盘只有 A",
                    orderState.equals("SHELF")
                            ? List.of(new RecordLegacyStocktake.Unit(h.sourceId(), h.lineId(), 1,
                                    "A", "PREVIOUSLY_BOOKED"))
                            : List.of());
            String countKey = f.key();
            reject("FORBIDDEN", () -> f.inventory.recordLegacyStocktake(SELLER, countKey, count));
            var counted = f.inventory.recordLegacyStocktake(SUPPORT, countKey, count);
            assertEquals(counted, f.inventory.recordLegacyStocktake(SUPPORT, countKey, count));
            assertEquals(counted, f.json.decodeSnapshot(f.json.encode(counted), InventoryItem.class));
            assertFalse(counted.legacyStocktake().shortage());
            assertEquals(0, counted.legacyStocktake().releaseLimit());
            reject("LEGACY_STOCKTAKE_LIMIT", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(), unit));
            if (h.openOrderId().isEmpty()) {
                assertEquals(1, counted.available());
                reject("OUT_OF_STOCK", () -> f.order(h.stockId(), 2));
            } else {
                var existing = f.get(TradeOrder.class, h.openOrderId());
                var hold = f.get(StockReservation.class, existing.id());
                assertEquals(0, counted.available());
                assertEquals(Set.of(existing.id()), counted.legacyStocktake().pendingOrders());
                var check = new VerifyLegacyFulfillment(h.stockId(), counted.version(), existing.id(), physical,
                        "核实订单占用 A");
                String verifyKey = f.key();
                var released = f.inventory.verifyLegacyFulfillment(SUPPORT, verifyKey, check);
                assertEquals(released, f.inventory.verifyLegacyFulfillment(SUPPORT, verifyKey, check));
                assertTrue(released.legacyStocktake().pendingOrders().isEmpty());
                assertEquals(0, released.legacyStocktake().orderUnitsRemaining());
                assertEquals(existing, f.get(TradeOrder.class, existing.id()));
                assertEquals(hold, f.get(StockReservation.class, existing.id()));
            }
        }
    }

    @Test
    void shortageCannotAssignTheOnlyCountedPieceToTwoOutstandingOrders() {
        try (var f = new Fixture()) {
            var h = prepare(f, "PAID", 3, true);
            var paidOrder = f.get(TradeOrder.class, h.openOrderId());
            var funds = f.get(PaymentOrder.class, "pay_" + paidOrder.id());
            var stock = f.get(InventoryItem.class, h.stockId());
            String proof = LegacyClearanceRestockTest.photo(f, 9);
            var counted = f.inventory.recordLegacyStocktake(SUPPORT, f.key(),
                    new RecordLegacyStocktake(stock.id(), stock.version(), 1, proof, "两单只找到一件"));
            assertTrue(counted.legacyStocktake().shortage());
            assertEquals(1, counted.reserved());
            assertEquals(0, counted.available());
            assertEquals(1, counted.legacyStocktake().orderUnitsRemaining());
            assertEquals(2, counted.legacyStocktake().pendingOrders().size());
            reject("LEGACY_FULFILLMENT_REVIEW_REQUIRED", () -> f.logistics.issueWaybill(SELLER, f.key(),
                    new WaybillIssue(stock.merchantId(), paidOrder.id(), null, null, "SF")));
            var verified = f.inventory.verifyLegacyFulfillment(SUPPORT, f.key(),
                    new VerifyLegacyFulfillment(stock.id(), counted.version(), paidOrder.id(), proof, "为已付订单留件"));
            var remaining = verified.legacyStocktake().pendingOrders().iterator().next();
            reject("VERSION_CONFLICT", () -> f.inventory.verifyLegacyFulfillment(SUPPORT, f.key(),
                    new VerifyLegacyFulfillment(stock.id(), counted.version(), remaining, proof, "过期盘点版本")));
            reject("LEGACY_STOCKTAKE_LIMIT", () -> f.inventory.verifyLegacyFulfillment(SUPPORT, f.key(),
                    new VerifyLegacyFulfillment(stock.id(), verified.version(), remaining, proof, "同一盘点的第二单")));
            assertEquals(verified, f.get(InventoryItem.class, stock.id()));
            assertEquals(funds, f.get(PaymentOrder.class, funds.id()));
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {2, 3})
    void freshRefundCreditRemainsUsableAndCannotAlsoReleaseTheFrozenBalance(int lotUnits) {
        try (var f = new Fixture()) {
            var h = prepare(f, "PAID", lotUnits, false);
            var after = refund(f, f.get(TradeOrder.class, h.openOrderId()));
            var mixed = f.get(InventoryItem.class, h.stockId());
            assertEquals(lotUnits - 2, mixed.onHand());
            assertEquals(1, mixed.frozenLegacyRestockQuota());
            assertEquals(1, mixed.refundRestockQuota());
            String proof = LegacyClearanceRestockTest.photo(f, 10);
            var counted = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(mixed.id(),
                    mixed.version(), 1, proof, "唯一实物已有新退款额度", List.of(credit(after))));
            assertEquals(0, counted.legacyStocktake().releaseLimit());
            assertEquals(0, counted.onHand());
            assertEquals(1, counted.refundRestockQuota());
            var restored = f.inventory.stock(SELLER, f.key(),
                    new StockAdjust(mixed.id(), counted.version(), 1, "新退款入库"));
            assertEquals(1, restored.onHand());
            assertEquals(1, restored.frozenLegacyRestockQuota());
            reject("LEGACY_STOCKTAKE_LIMIT", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(),
                    new VerifyLegacyRestockUnit(h.sourceId(), h.lineId(), 1, "A", proof, "已经在库")));
        }
    }

    @Test
    void onlyThePhysicalSurplusCanBeReleasedOnce() {
        try (var f = new Fixture()) {
            onlyThePhysicalSurplusCanBeReleasedOnce(f);
        }
    }

    static void onlyThePhysicalSurplusCanBeReleasedOnce(Fixture f) {
        var h = prepare(f, "SHELF");
        var stock = f.get(InventoryItem.class, h.stockId());
        var proof = LegacyClearanceRestockTest.photo(f, 11);
        var source = f.db.readOnly(tx -> tx.query(AfterSalesCase.class, Repository.Query.all())).stream()
                .filter(after -> after.orderId().equals(h.keptOrderId())).findFirst().orElseThrow();
        String line = source.allocation().quantities().keySet().iterator().next();
        var oldUnit = new RecordLegacyStocktake.Unit(h.sourceId(), h.lineId(), 1, "A", "PREVIOUSLY_BOOKED");
        var returned = new RecordLegacyStocktake.Unit(source.id(), line, 1, "B", "NEW_RETURN");
        var mislabeled = new RecordLegacyStocktake.Unit(h.sourceId(), h.lineId(), 1, "A", "NEW_RETURN");
        reject("LEGACY_STOCKTAKE_LIMIT", () -> f.inventory.recordLegacyStocktake(SUPPORT, f.key(),
                new RecordLegacyStocktake(stock.id(), stock.version(), 2, proof, "只指认 A，另一件身份不明",
                        List.of(mislabeled))));
        assertEquals(stock, f.get(InventoryItem.class, stock.id()));
        var counted = f.inventory.recordLegacyStocktake(SUPPORT, f.key(),
                new RecordLegacyStocktake(stock.id(), stock.version(), 2, proof, "A 已在架，B 此次确实另行到仓",
                        List.of(oldUnit, returned)));
        assertEquals(1, counted.onHand());
        assertEquals(1, counted.legacyStocktake().releaseLimit());
        for (var wrong : List.of(new VerifyLegacyRestockUnit(h.sourceId(), h.lineId(), 1, "A", proof, "A 已入过库"),
                new VerifyLegacyRestockUnit(source.id(), line, 1, "A", proof, "B 的来源配 A 的标签"),
                new VerifyLegacyRestockUnit(h.sourceId(), h.lineId(), 1, "B", proof, "A 的来源配 B 的标签"))) {
            reject("LEGACY_STOCKTAKE_LIMIT", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(), wrong));
        }
        assertEquals(counted, f.get(InventoryItem.class, stock.id()));
        var request = new VerifyLegacyRestockUnit(source.id(), line, 1, "b", proof, "另行入库的 B");
        String key = f.key();
        var verified = f.inventory.verifyLegacyRestockUnit(SUPPORT, key, request);
        assertEquals(verified, f.inventory.verifyLegacyRestockUnit(SUPPORT, key, request));
        assertEquals(0, verified.legacyStocktake().releaseLimit());
        assertEquals(0, verified.frozenLegacyRestockQuota());
        assertEquals(1, verified.onHand());
        assertEquals(1, verified.refundRestockQuota());
        assertEquals("SUSPENDED", f.get(Listing.class, stock.id()).state());
        var absent = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(stock.id(),
                verified.version(), 1, proof, "只找到旧件 A，尚未入库的 B 不在本次清单", List.of(oldUnit)));
        reject("LEGACY_STOCKTAKE_LIMIT", () -> f.inventory.stock(SELLER, f.key(),
                new StockAdjust(stock.id(), absent.version(), 1, "A 不能兑现 B")));
        var found = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(stock.id(),
                absent.version(), 2, proof, "再次找到已核实的 B", List.of(oldUnit, returned)));
        var intake = f.inventory.stock(SELLER, f.key(), new StockAdjust(stock.id(), found.version(), 1, "B 实物入库"));
        assertEquals(2, intake.onHand());
        assertEquals(0, intake.refundRestockQuota());
        assertEquals("SUSPENDED", f.get(Listing.class, stock.id()).state());
        reject("LISTING_NOT_PUBLISHED", () -> f.order(stock.id(), 2));
        var resubmitted = f.listings.resubmitListing(SELLER, f.key(), new ListingResubmit(stock.id()));
        assertEquals("PENDING_REVIEW", resubmitted.state());
        f.listings.reviewListing(REVIEWER, f.key(), new ListingReview(stock.id(), resubmitted.contentVersion(), true,
                "逐件复核 B 的成色"));
        var resale = f.order(stock.id(), 2);
        f.paid(resale);
        assertEquals("PAID", f.get(TradeOrder.class, resale.id()).paymentState());
        assertEquals(0, f.get(InventoryItem.class, stock.id()).available());
    }

    @Test
    void reservedUnitCannotBackFreshCreditAfterRealRefundAndRecount() {
        try (var f = new Fixture()) {
            reservedUnitCannotBackFreshCreditAfterRealRefundAndRecount(f);
        }
    }

    static void reservedUnitCannotBackFreshCreditAfterRealRefundAndRecount(Fixture f) {
        var h = prepare(f, "PAID", 3, true);
        var stock = f.get(InventoryItem.class, h.stockId());
        var proof = LegacyClearanceRestockTest.photo(f, 91);
        var first = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(stock.id(),
                stock.version(), 1, proof, "一件，另有两单占用"));
        assertTrue(first.legacyStocktake().shortage());
        var order = f.get(TradeOrder.class, h.openOrderId());
        var after = refund(f, order);
        var payment = f.get(PaymentOrder.class, "pay_" + order.id());
        assertEquals(10000, payment.refundedCents());
        var credited = f.get(InventoryItem.class, stock.id());
        var counted = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(stock.id(),
                credited.version(), 1, proof, "仍只有预占的一件"));
        assertEquals(1, counted.reserved());
        assertEquals(1, counted.refundRestockQuota());
        reject("LEGACY_STOCKTAKE_LIMIT", () -> f.inventory.stock(SELLER, f.key(),
                new StockAdjust(stock.id(), counted.version(), 1, "已退款但没有第二件")));
        assertEquals("RESERVED", f.query.detail(stock.id()).get("availability"));
        reject("OUT_OF_STOCK", () -> f.order(stock.id(), 1));
        var enough = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(stock.id(),
                counted.version(), 2, proof, "预占件和退款件均在仓", List.of(credit(after))));
        var restored = f.inventory.stock(SELLER, f.key(), new StockAdjust(stock.id(), enough.version(), 1, "入库"));
        assertEquals(1, restored.available());
        assertEquals(1, restored.reserved());
        assertEquals(0, restored.refundRestockQuota());
        assertEquals(payment, f.get(PaymentOrder.class, payment.id()));
    }

    @Test
    void foundBookedUnitRestoresTheWriteDownWithoutCreatingAnAllowance() {
        try (var f = new Fixture()) {
            foundBookedUnitRestoresTheWriteDownWithoutCreatingAnAllowance(f);
        }
    }

    static void foundBookedUnitRestoresTheWriteDownWithoutCreatingAnAllowance(Fixture f) {
        var h = prepare(f, "SHELF");
        var stock = f.get(InventoryItem.class, h.stockId());
        String proof = LegacyClearanceRestockTest.photo(f, 92);
        var zero = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(stock.id(),
                stock.version(), 0, proof, "原在库 A 未找到"));
        var one = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(stock.id(),
                zero.version(), 1, proof, "只盘总数"));
        assertEquals(0, one.legacyStocktake().releaseLimit());
        var request = new VerifyLegacyRestockUnit(h.sourceId(), h.lineId(), 1, "A", proof, "不能再入账");
        reject("LEGACY_STOCKTAKE_LIMIT", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(), request));
        var recovered = new RecordLegacyStocktake.Unit(h.sourceId(), h.lineId(), 1, "A", "PREVIOUSLY_BOOKED");
        var fixed = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(stock.id(),
                one.version(), 1, proof, "核对旧回补件 A", List.of(recovered)));
        assertEquals(1, fixed.available());
        assertEquals(0, fixed.refundRestockQuota());
        assertEquals(stock.sold(), fixed.sold());
        var relabeled = new RecordLegacyStocktake.Unit(h.sourceId(), h.lineId(), 1, "A", "NEW_RETURN");
        reject("UNIQUE_CLAIM_CONFLICT", () -> f.inventory.recordLegacyStocktake(SUPPORT, f.key(),
                new RecordLegacyStocktake(stock.id(), fixed.version(), 2, proof, "同一件不能重新命名", List.of(relabeled))));
        assertEquals(fixed, f.get(InventoryItem.class, stock.id()));
    }

    @Test
    void consumedUnshippedRefundAloneDoesNotQuarantineRealStock() {
        try (var f = new Fixture()) {
            var lot = f.lot("PIECE", 1);
            var order = f.order(lot.id(), 1);
            f.paid(order);
            var original = refund(f, order);
            var stock = f.get(InventoryItem.class, lot.id());
            f.inventory.stock(SELLER, f.key(), new StockAdjust(lot.id(), stock.version(), 1, "未发件仍在仓内"));
            f.db.transact(tx -> {
                var source = tx.getForUpdate(AfterSalesCase.class, original.id());
                var old = fields(f, source);
                old.remove("refundTarget");
                old.remove("legacyRestockSource");
                tx.save(f.json.convertSnapshot(old, AfterSalesCase.class), source.version());
                var replenished = tx.getForUpdate(InventoryItem.class, lot.id());
                tx.save(restoreStock(f, replenished, 0), replenished.version());
                return null;
            });
            var restored = f.get(InventoryItem.class, lot.id());
            assertTrue(restored.legacySnapshot());
            assertFalse(f.db.readOnly(tx -> LegacyStockReview.legacyStockReviewRequired(tx, restored)).booleanValue());
            f.paid(f.order(lot.id(), 1));
            assertEquals(0, f.get(InventoryItem.class, lot.id()).available());
        }
    }

    @Test
    void zeroBalanceCannotSellDeliveredKeptUnitAgain() {
        try (var f = new Fixture()) {
            var lot = f.lot("TAKE_ALL", 2);
            var order = f.order(lot.id(), 1);
            f.paid(order);
            var parcel = f.ship(order, 1);
            f.fulfill.receive(BUYER, f.key(), new Receive(parcel.id(), parcel.quantities()));
            refund(f, order);
            f.db.transact(tx -> {
                var stock = tx.getForUpdate(InventoryItem.class, lot.id());
                var old = new InventoryItem(stock.id(), stock.version(), stock.merchantId(), 1, 0, 0, false);
                tx.save(restoreStock(f, old, 0), stock.version());
                return null;
            });
            reject("LEGACY_STOCK_REVIEW_REQUIRED", () -> f.order(lot.id(), 1));
            var stock = f.get(InventoryItem.class, lot.id());
            var corrected = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(lot.id(),
                    stock.version(), 0, LegacyClearanceRestockTest.photo(f, 8), "账面回补，实际仍由原买家留货"));
            assertEquals(0, corrected.available());
            assertTrue(corrected.legacyStocktake().pendingOrders().isEmpty());
            reject("OUT_OF_STOCK", () -> f.order(lot.id(), 1));
            assertEquals("PAID", f.get(TradeOrder.class, order.id()).paymentState());
        }
    }
}
