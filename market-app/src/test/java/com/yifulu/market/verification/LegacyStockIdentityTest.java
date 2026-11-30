package com.yifulu.market.verification;

import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.api.dto.RecordLegacyStocktake.OriginalUnit;
import com.yifulu.market.api.dto.RecordLegacyStocktake.Unit;
import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.api.dto.VerifyLegacyRestockUnit;
import com.yifulu.market.api.dto.VerifyLegacyFulfillment;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.*;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.operations.model.aggregate.Records.ReviewRecord;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.Repository;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class LegacyStockIdentityTest {
    record Shelf(Fixture f, LegacyConsumedRestockTest.History history, String photo, ClearanceLot lot) {
        static Shelf prepare(Fixture f, int size) {
            var history = LegacyConsumedRestockTest.prepare(f, "SHELF", size, false);
            return new Shelf(f, history, LegacyClearanceRestockTest.photo(f, 97),
                    f.get(ClearanceLot.class, history.stockId()));
        }
        InventoryItem stock() {
            return f.get(InventoryItem.class, lot.id());
        }
        InventoryItem count(int quantity, List<Unit> refunds, List<OriginalUnit> originals) {
            return f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(lot.id(),
                    stock().version(), quantity, photo, "核对货架、原单与独立实物标签", refunds, originals));
        }
        Unit oldA() {
            return new Unit(history.sourceId(), history.lineId(), 1, "A", "PREVIOUSLY_BOOKED");
        }
        Unit newB() {
            var source = f.db.readOnly(tx -> tx.query(AfterSalesCase.class, Repository.Query.all())).stream()
                    .filter(after -> after.orderId().equals(history.keptOrderId())).findFirst().orElseThrow();
            return new Unit(source.id(), source.allocation().quantities().keySet().iterator().next(), 1, "B",
                    "NEW_RETURN");
        }
        OriginalUnit original(int ordinal, String tag, String disposition, String receipt) {
            return new OriginalUnit(lot.assets().get(0).assetRef(), ordinal, tag, receipt, disposition, true);
        }
    }

    private static void sellAndDeliver(Fixture f, String id) {
        var sale = f.order(id, 1);
        f.paid(sale);
        var parcel = f.ship(sale, 1);
        f.fulfill.receive(BUYER, f.key(), new Receive(parcel.id(), parcel.quantities()));
    }

    private static AfterSalesCase refundInspectedReturn(Fixture f, TradeOrder sale, String tag) {
        String line = sale.lines().get(0).lineId();
        var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(sale.id(), "RETURN_REFUND", Map.of(line, 1),
                false, "退回本单实物 " + tag, List.of(f.proof(BUYER, "AFTERSALES").id())));
        f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意本单退回"));
        f.after.returnGoods(BUYER, f.key(), new ReturnGoods(after.id(), "物流", "R-" + tag));
        f.after.inspect(SELLER, f.key(), new ReturnInspect(after.id(), "核对退回标签 " + tag));
        var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
        f.after.confirmRefund(FINANCE, f.key(), new RefundConfirm(refund.id(), f.key(), refund.amountCents()));
        return after;
    }

    @Test
    void historicalResaleDoesNotConsumeTheOriginalSerialTwice() {
        try (var f = new Fixture()) {
            originalAfterResale(f);
        }
    }

    static void originalAfterResale(Fixture f) {
        var history = LegacyConsumedRestockTest.prepare(f, "PAID", 3, false);
        var shelf = new Shelf(f, history, LegacyClearanceRestockTest.photo(f, 61),
                f.get(ClearanceLot.class, history.stockId()));
        var sale = f.get(TradeOrder.class, history.openOrderId());
        var counted = shelf.count(1, List.of(), List.of());
        f.inventory.verifyLegacyFulfillment(SUPPORT, f.key(), new VerifyLegacyFulfillment(history.stockId(),
                counted.version(), sale.id(), shelf.photo(), "核实已付订单实物"));
        var parcel = f.ship(sale, 1);
        f.fulfill.receive(BUYER, f.key(), new Receive(parcel.id(), parcel.quantities()));
        shelf.count(0, List.of(), List.of());
        var c = shelf.original(3, "C", "ORIGINAL_UNSOLD", f.proof(SUPPORT, "WAREHOUSE_RECEIPT").id());
        var restored = shelf.count(1, List.of(), List.of(c));
        assertEquals(1, restored.available());
        assertEquals(0, restored.refundRestockQuota());
        assertEquals(1, restored.frozenLegacyRestockQuota());
        reject("LEGACY_STOCKTAKE_LIMIT", () -> shelf.count(2, List.of(shelf.oldA()), List.of(c)));
        sellAndDeliver(f, history.stockId());
        reject("LEGACY_STOCKTAKE_LIMIT", () -> shelf.count(1, List.of(), List.of(c)));
        reject("LEGACY_STOCKTAKE_LIMIT", () -> shelf.count(1, List.of(shelf.oldA()), List.of()));
    }

    @Test
    void automaticSettlementAndLaterAttributionCreditOnlyTheirOwnUnits() {
        try (var f = new Fixture()) {
            splitCredit(f);
        }
    }

    static void splitCredit(Fixture f) {
        var history = LegacyConsumedRestockTest.prepare(f, "PAID", 6, false, 3);
        var shelf = new Shelf(f, history, LegacyClearanceRestockTest.photo(f, 62),
                f.get(ClearanceLot.class, history.stockId()));
        var order = f.get(TradeOrder.class, history.openOrderId());
        String line = order.lines().get(0).lineId();
        var held = shelf.count(3, List.of(), List.of());
        f.inventory.verifyLegacyFulfillment(SUPPORT, f.key(), new VerifyLegacyFulfillment(history.stockId(),
                held.version(), order.id(), shelf.photo(), "核实三件"));
        f.ship(order, 1);
        var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY", Map.of(line, 2),
                false, "两件待退款", List.of(f.proof(BUYER, "AFTERSALES").id()), "PRE_RECEIPT", null));
        f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
        var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
        f.db.transact(tx -> {
            var source = tx.getForUpdate(AfterSalesCase.class, after.id());
            var old = new TreeMap<String, Object>();
            ((Map<?, ?>) f.json.parse(f.json.encode(source))).forEach((key, value) -> old.put((String) key, value));
            old.remove("refundTarget");
            old.remove("legacyRestockSource");
            old.remove("settledUnshippedByLine");
            old.put("version", source.version() + 1);
            tx.save(f.json.convertSnapshot(old, AfterSalesCase.class), source.version());
            return null;
        });
        f.after.confirmRefund(FINANCE, f.key(), new RefundConfirm(refund.id(), f.key(), refund.amountCents()));
        var payment = f.get(PaymentOrder.class, "pay_" + order.id());
        assertEquals(Map.of(line, 1), f.get(AfterSalesCase.class, after.id()).settledUnshippedByLine());
        var first = new Unit(after.id(), line, 1, "F1", "REFUND_CREDIT");
        var second = new Unit(after.id(), line, 2, "F2", "REFUND_CREDIT");
        assertEquals(1, shelf.stock().refundRestockQuota());
        reject("INVALID_RESTOCK_EVIDENCE", () -> shelf.count(2, List.of(second), List.of()));
        var found = shelf.count(2, List.of(first), List.of());
        var booked = f.inventory.stock(SELLER, f.key(),
                new StockAdjust(history.stockId(), found.version(), 1, "入库第一件"));
        assertEquals(0, booked.refundRestockQuota());
        var command = new AttributeRefundSource(after.id(), line, "UNSHIPPED", 1, after.evidenceIds().get(0), "核实第二件");
        String key = f.key();
        var attributed = f.after.attributeRefundSource(SUPPORT, key, command);
        assertEquals(attributed, f.after.attributeRefundSource(SUPPORT, key, command));
        assertEquals(Map.of(line, 1), attributed.settledUnshippedByLine());
        assertEquals(1, shelf.stock().refundRestockQuota());
        reject("INVALID_RESTOCK_EVIDENCE", () -> shelf.count(2, List.of(first), List.of()));
        var prior = new Unit(after.id(), line, 1, "F1", "PREVIOUSLY_BOOKED");
        var next = shelf.count(2, List.of(prior, second), List.of());
        var done = f.inventory.stock(SELLER, f.key(), new StockAdjust(history.stockId(), next.version(), 1, "入库第二件"));
        assertEquals(2, done.onHand());
        assertEquals(0, done.refundRestockQuota());
        assertEquals(1, done.frozenLegacyRestockQuota());
        assertEquals(payment, f.get(PaymentOrder.class, payment.id()));
    }

    @Test
    void anotherPaidOrdersInspectedReturnCannotBorrowTheRecoveredTag() {
        try (var f = new Fixture()) {
            var shelf = Shelf.prepare(f, 3);
            var lot = shelf.lot();
            var receipt = f.proof(SUPPORT, "WAREHOUSE_RECEIPT");
            shelf.count(0, List.of(), List.of());
            var c = shelf.original(3, "C", "ORIGINAL_UNSOLD", receipt.id());
            shelf.count(1, List.of(), List.of(c));
            var saleC = f.order(lot.id(), 1);
            f.paid(saleC);
            var shipment = f.ship(saleC, 1);
            f.fulfill.receive(BUYER, f.key(), new Receive(shipment.id(), shipment.quantities()));
            var u = shelf.original(1, "WH-U", "SOURCE_UNRESOLVED", receipt.id());
            shelf.count(1, List.of(), List.of(u));
            var submission = f.listings.resubmitListing(SELLER, f.key(), new ListingResubmit(lot.id()));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReview(lot.id(), submission.contentVersion(), true, "复核找回件"));
            sellAndDeliver(f, lot.id());
            var after = refundInspectedReturn(f, saleC, "C");
            var line = saleC.lines().get(0).lineId();
            reject("INVALID_RESTOCK_EVIDENCE", () -> shelf.count(1,
                    List.of(new Unit(after.id(), line, 1, "WH-U", "REFUND_CREDIT")), List.of()));
            var correct = shelf.count(1, List.of(new Unit(after.id(), line, 1, "C", "REFUND_CREDIT")), List.of());
            assertEquals(0, correct.legacyStocktake().releaseLimit());
            var booked = f.inventory.stock(SELLER, f.key(), new StockAdjust(lot.id(), correct.version(), 1, "按原标签入库"));
            assertEquals(1, booked.onHand());
            assertEquals(1, booked.frozenLegacyRestockQuota());
        }
    }

    @Test
    void reservationCandidatesAreAnImmutableSnapshotAndOldRowsDefaultToEmpty() {
        try (var f = new Fixture()) {
            var tags = new HashSet<>(Set.of("candidate"));
            var byStock = new HashMap<String, Set<String>>();
            byStock.put("stock", tags);
            var now = f.time.instant();
            var hold = new StockReservation("order", 0, "buyer", "merchant", Map.of("stock", 1), now, "RESERVED",
                    byStock);
            byStock.clear();
            tags.clear();
            for (var snapshot : List.of(hold, hold.confirm(), hold.release(), hold.extendDeadline(now.plusSeconds(60))))
                assertEquals(Map.of("stock", Set.of("candidate")), snapshot.stocktakeCandidates());
            var old = new HashMap<>((Map<?, ?>) f.json.parse(f.json.encode(hold)));
            old.remove("stocktakeCandidates");
            assertTrue(f.json.convertSnapshot(old, StockReservation.class).stocktakeCandidates().isEmpty());
        }
    }

    @Test
    void inspectedReturnOfRecoveredUnitUsesOnlyItsNewOrderCredit() {
        try (var f = new Fixture()) {
            resaleReturn(f);
        }
    }

    static void resaleReturn(Fixture f) {
        var shelf = Shelf.prepare(f, 2);
        var lot = shelf.lot();
        shelf.count(0, List.of(), List.of());
        var u = shelf.original(1, "WH-U", "SOURCE_UNRESOLVED", f.proof(SUPPORT, "WAREHOUSE_RECEIPT").id());
        shelf.count(1, List.of(), List.of(u));
        var decision = f.listings.resubmitListing(SELLER, f.key(), new ListingResubmit(lot.id()));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ListingReview(lot.id(), decision.contentVersion(), true, "核对 WH-U"));
        f.time.add(1);
        var sale = f.order(lot.id(), 1);
        var hold = f.get(StockReservation.class, sale.id());
        assertEquals(shelf.stock().stocktakeSaleCandidates(), hold.stocktakeCandidates().get(lot.id()));
        f.paid(sale);
        assertEquals(hold.stocktakeCandidates(), f.get(StockReservation.class, sale.id()).stocktakeCandidates());
        var shipment = f.ship(sale, 1);
        f.fulfill.receive(BUYER, f.key(), new Receive(shipment.id(), shipment.quantities()));
        String line = sale.lines().get(0).lineId();
        f.time.add(2);
        var after = refundInspectedReturn(f, sale, "WH-U");
        var funds = f.get(PaymentOrder.class, "pay_" + sale.id());
        assertEquals(1, shelf.stock().refundRestockQuota());
        assertEquals(1, shelf.stock().frozenLegacyRestockQuota());
        var credit = new Unit(after.id(), line, 1, "WH-U", "REFUND_CREDIT");
        var oldReturn = shelf.newB();
        reject("UNIQUE_CLAIM_CONFLICT", () -> shelf.count(1, List.of(new Unit(oldReturn.afterSalesId(),
                oldReturn.lineId(), 1, "WH-U", "NEW_RETURN")), List.of()));
        var counted = shelf.count(1, List.of(credit), List.of());
        assertEquals(0, counted.onHand());
        assertEquals(0, counted.legacyStocktake().releaseLimit());
        var restored = f.inventory.stock(SELLER, f.key(), new StockAdjust(lot.id(), counted.version(), 1, "本次逐件验收入库"));
        assertEquals(1, restored.onHand());
        assertEquals(0, restored.refundRestockQuota());
        assertEquals(1, restored.frozenLegacyRestockQuota());
        reject("INVALID_RESTOCK_EVIDENCE", () -> shelf.count(1, List.of(credit), List.of()));
        reject("LEGACY_STOCKTAKE_LIMIT", () -> shelf.count(1, List.of(shelf.newB()), List.of()));
        reject("LEGACY_STOCKTAKE_LIMIT", () -> shelf.count(1, List.of(), List.of(u)));
        var booked = new Unit(after.id(), line, 1, "WH-U", "PREVIOUSLY_BOOKED");
        assertEquals(1, shelf.count(1, List.of(booked), List.of()).onHand());
        assertEquals(funds, f.get(PaymentOrder.class, funds.id()));
    }

    @Test
    void unresolvedUnitCannotConsumeAnIndependentModernRefundCredit() {
        try (var f = new Fixture()) {
            var h = LegacyConsumedRestockTest.prepare(f, "PAID", 3, false);
            var lot = f.get(ClearanceLot.class, h.stockId());
            var shelf = new Shelf(f, h, LegacyClearanceRestockTest.photo(f, 85), lot);
            var paid = f.get(TradeOrder.class, h.openOrderId());
            var after = LegacyConsumedRestockTest.refund(f, paid);
            var funds = f.get(PaymentOrder.class, "pay_" + paid.id());
            shelf.count(0, List.of(), List.of());
            var u = shelf.original(1, "WH-U", "SOURCE_UNRESOLVED", f.proof(SUPPORT, "WAREHOUSE_RECEIPT").id());
            shelf.count(1, List.of(), List.of(u));
            String line = paid.lines().get(0).lineId();
            var credit = new Unit(after.id(), line, 1, "WH-F", "REFUND_CREDIT");
            reject("UNIQUE_CLAIM_CONFLICT",
                    () -> shelf.count(1, List.of(new Unit(after.id(), line, 1, "wh-u", "REFUND_CREDIT")), List.of()));
            reject("LEGACY_STOCKTAKE_LIMIT", () -> shelf.count(1, List.of(credit), List.of()));
            assertEquals(1, shelf.stock().refundRestockQuota());
            var separate = shelf.count(2, List.of(credit), List.of(u));
            var intake = f.inventory.stock(SELLER, f.key(),
                    new StockAdjust(lot.id(), separate.version(), 1, "另有具名退款件"));
            assertEquals(2, intake.onHand());
            assertEquals(0, intake.available());
            assertEquals(0, intake.refundRestockQuota());
            assertEquals(1, intake.frozenLegacyRestockQuota());
            reject("INVALID_RESTOCK_EVIDENCE", () -> shelf.count(2, List.of(credit), List.of(u)));
            assertEquals(funds, f.get(PaymentOrder.class, funds.id()));
        }
    }

    @Test
    void historicalFiveAndSixFieldFingerprintsRemainIdentical() {
        try (var f = new Fixture()) {
            var unit = new Unit("refund", "line", 1, "A", "PREVIOUSLY_BOOKED");
            var legacy = new TreeMap<String, Object>(Map.of("stockId", "lot", "expectedVersion", 4L,
                    "countedOnHand", 1, "physicalEvidenceId", "photo", "reason", "count"));
            var empty = new RecordLegacyStocktake("lot", 4, 1, "photo", "count", List.of(), List.of());
            assertEquals(f.s.security.hash(f.json.encode(legacy)),
                    f.s.security.hash(f.json.encode(empty.fingerprintFields())));
            legacy.put("units", List.of(unit));
            var named = new RecordLegacyStocktake("lot", 4, 1, "photo", "count", List.of(unit));
            assertEquals(f.s.security.hash(f.json.encode(legacy)),
                    f.s.security.hash(f.json.encode(named.fingerprintFields())));
        }
    }

    @Test
    void separatelyCountedReservationAndRecoveredUnitKeepTheirOwnCapacity() {
        try (var f = new Fixture()) {
            var h = LegacyConsumedRestockTest.prepare(f, "RESERVED", 3, false);
            var lot = f.get(ClearanceLot.class, h.stockId());
            var shelf = new Shelf(f, h, LegacyClearanceRestockTest.photo(f, 67), lot);
            shelf.count(0, List.of(), List.of());
            var unknown = shelf.original(3, "WH-C", "SOURCE_UNRESOLVED", f.proof(SUPPORT, "WAREHOUSE_RECEIPT").id());
            var counted = shelf.count(2, List.of(), List.of(unknown));
            assertEquals(2, counted.onHand());
            assertEquals(1, counted.reserved());
            assertEquals(0, counted.available());
            assertEquals(Set.of(h.openOrderId()), counted.legacyStocktake().pendingOrders());
            assertEquals(1, counted.legacyStocktake().orderUnitsRemaining());
            var submission = f.listings.resubmitListing(SELLER, f.key(), new ListingResubmit(lot.id()));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReview(lot.id(), submission.contentVersion(), true, "逐件核实成色"));
            assertEquals(1, shelf.stock().available());
            assertEquals(Set.of(h.openOrderId()), shelf.stock().legacyStocktake().pendingOrders());
            f.pay.cancel(BUYER, f.key(), new OrderId(h.openOrderId()));
            assertEquals(1, shelf.stock().onHand());
            assertEquals(1, shelf.stock().available());
            assertEquals(1, shelf.stock().legacyStocktake().units().missingBooked());
        }
    }

    @Test
    void countedReservationCancellationDoesNotReleaseAnonymousStockForSale() {
        try (var f = new Fixture()) {
            var h = LegacyConsumedRestockTest.prepare(f, "RESERVED");
            var stock = f.get(InventoryItem.class, h.stockId());
            var counted = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(h.stockId(),
                    stock.version(), 1, LegacyClearanceRestockTest.photo(f, 76), "只见预占件，尚未辨认"));
            assertEquals(Set.of(h.openOrderId()), counted.legacyStocktake().pendingOrders());
            f.pay.cancel(BUYER, f.key(), new OrderId(h.openOrderId()));
            var cancelled = f.get(InventoryItem.class, stock.id());
            assertEquals(0, cancelled.reserved());
            assertEquals(0, cancelled.onHand());
            assertEquals(1, cancelled.legacyStocktake().units().missingBooked());
            reject("OUT_OF_STOCK", () -> f.order(stock.id(), 1));
        }
    }

    @Test
    void missingAAndDeliveredBSettleIndependently() {
        try (var f = new Fixture()) {
            missingAAndDeliveredBSettleIndependently(f);
        }
    }

    static void missingAAndDeliveredBSettleIndependently(Fixture f) {
        var shelf = Shelf.prepare(f, 2);
        var b = shelf.newB();
        var refunded = f.get(PaymentOrder.class, "pay_" + shelf.history().keptOrderId());
        shelf.count(0, List.of(), List.of());
        var counted = shelf.count(1, List.of(b), List.of());
        assertEquals(1, counted.legacyStocktake().units().missingBooked());
        assertEquals(1, counted.legacyStocktake().releaseLimit());
        assertEquals(0, counted.available());
        reject("INVALID_RESTOCK_EVIDENCE", () -> shelf.count(1,
                List.of(new Unit(b.afterSalesId(), b.lineId(), 1, "B", "PREVIOUSLY_BOOKED")), List.of()));
        var verified = f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(), new VerifyLegacyRestockUnit(
                b.afterSalesId(), b.lineId(), 1, b.physicalUnitRef(), shelf.photo(), "核对已交付后真正退回的 B"));
        assertEquals(1, verified.refundRestockQuota());
        var repeated = shelf.count(1, List.of(b), List.of());
        assertEquals(0, repeated.legacyStocktake().releaseLimit());
        f.inventory.stock(SELLER, f.key(), new StockAdjust(shelf.lot().id(), repeated.version(), 1, "B 入库"));
        var submitted = f.listings.resubmitListing(SELLER, f.key(), new ListingResubmit(shelf.lot().id()));
        reject("LISTING_NOT_PUBLISHED", () -> f.order(shelf.lot().id(), 1));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ListingReview(submitted.id(), submitted.contentVersion(), true, "复核 B 成色"));
        sellAndDeliver(f, shelf.lot().id());
        var recovered = shelf.count(1, List.of(shelf.oldA()), List.of());
        assertEquals(1, recovered.available());
        assertEquals(0, recovered.legacyStocktake().units().missingBooked());
        assertEquals(0, recovered.refundRestockQuota());
        assertEquals(0, recovered.frozenLegacyRestockQuota());
        assertEquals(1, shelf.count(1, List.of(shelf.oldA()), List.of()).available());
        reject("LEGACY_STOCKTAKE_LIMIT", () -> shelf.count(1,
                List.of(new Unit(b.afterSalesId(), b.lineId(), 1, "B", "PREVIOUSLY_BOOKED")), List.of()));
        assertEquals(refunded, f.get(PaymentOrder.class, refunded.id()));
    }

    @Test
    void originalStockUsesReceiptAndPhysicalSerialWithoutRefundingOrReactivatingASoldSerial() {
        try (var f = new Fixture()) {
            originalStock(f);
        }
    }

    static void originalStock(Fixture f) {
        var shelf = Shelf.prepare(f, 3);
        var lot = shelf.lot();
        shelf.count(0, List.of(), List.of());
        assertEquals(0, shelf.count(1, List.of(), List.of()).available());
        var receipt = f.proof(SUPPORT, "WAREHOUSE_RECEIPT");
        var c = shelf.original(3, "C", "ORIGINAL_UNSOLD", receipt.id());
        reject("INVALID_RESTOCK_EVIDENCE", () -> shelf.count(1, List.of(), List.of(
                shelf.original(3, "C", "ORIGINAL_UNSOLD", lot.disclosure().images().get(0)))));
        reject("INVALID_RESTOCK_EVIDENCE", () -> shelf.count(1, List.of(), List.of(
                new OriginalUnit(c.assetRef(), 3, "C", receipt.id(), null, true))));
        reject("INVALID_RESTOCK_EVIDENCE", () -> shelf.count(1, List.of(), List.of(
                new OriginalUnit(c.assetRef(), 3, "C", receipt.id(), "ORIGINAL_UNSOLD", false))));
        reject("INVALID_RESTOCK_EVIDENCE", () -> shelf.count(1, List.of(), List.of(
                shelf.original(3, "C", "ORIGINAL_UNSOLD", f.proof(ADMIN, "WAREHOUSE_RECEIPT").id()))));
        reject("NOT_FOUND", () -> f.evidenceCases.publicProductEvidence(lot.id(), receipt.id()));
        var result = shelf.count(1, List.of(), List.of(c));
        assertEquals(1, result.available());
        assertEquals(1, result.legacyStocktake().units().missingBooked());
        assertEquals(0, result.refundRestockQuota());
        assertEquals(1, result.frozenLegacyRestockQuota());
        assertEquals(1, shelf.count(1, List.of(), List.of(c)).available());
        reject("UNIQUE_CLAIM_CONFLICT",
                () -> shelf.count(1, List.of(), List.of(shelf.original(3, "other", "ORIGINAL_UNSOLD", receipt.id()))));
        sellAndDeliver(f, lot.id());
        reject("LEGACY_STOCKTAKE_LIMIT", () -> shelf.count(1, List.of(), List.of(c)));
        reject("LEGACY_STOCKTAKE_LIMIT",
                () -> shelf.count(1, List.of(), List.of(shelf.original(2, "C2", "ORIGINAL_UNSOLD", receipt.id()))));
        assertEquals(1, shelf.count(1, List.of(shelf.oldA()), List.of()).available());
    }

    @Test
    void unresolvedUnitHasSeparateEvidenceAndNeedsANewConditionDecision() {
        try (var f = new Fixture()) {
            unresolvedUnit(f);
        }
    }

    static void unresolvedUnit(Fixture f) {
        var shelf = Shelf.prepare(f, 2);
        var lot = shelf.lot();
        var receipt = f.proof(SUPPORT, "WAREHOUSE_RECEIPT");
        var u = shelf.original(1, "WH-01", "SOURCE_UNRESOLVED", receipt.id());
        shelf.count(0, List.of(), List.of());
        f.listings.suspendListing(SELLER, f.key(), new ListingSuspend(lot.id(), "先前已在准备送审"));
        var old = f.listings.resubmitListing(SELLER, f.key(), new ListingResubmit(lot.id()));
        var oldDecision = new ListingReview(lot.id(), old.contentVersion(), true, "先前准备的审核");
        var held = shelf.count(1, List.of(), List.of(u));
        assertEquals(1, held.onHand());
        assertEquals(0, held.available());
        assertTrue(held.conditionReviewPending());
        assertEquals(0, held.refundRestockQuota());
        assertEquals(0, held.legacyStocktake().releaseLimit());
        assertEquals("SUSPENDED", f.get(Listing.class, lot.id()).state());
        var submitted = f.listings.resubmitListing(SELLER, f.key(), new ListingResubmit(lot.id()));
        assertTrue(submitted.contentVersion() > old.contentVersion());
        reject("CONTENT_VERSION_CONFLICT", () -> f.listings.reviewListing(REVIEWER, f.key(), oldDecision));
        assertEquals(0, shelf.count(1, List.of(), List.of(u)).available());
        reject("LISTING_NOT_PUBLISHED", () -> f.order(lot.id(), 1));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ListingReview(lot.id(), submitted.contentVersion(), false, "要求补查成色"));
        assertEquals(0, shelf.stock().available());
        f.listings.resubmitListing(SELLER, f.key(), new ListingResubmit(lot.id()));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ListingReview(lot.id(), submitted.contentVersion(), true, "已复核本次 WH-01 实物成色"));
        assertEquals(1, shelf.stock().available());
        assertEquals(1, shelf.count(1, List.of(), List.of(u)).available());
        var b = shelf.newB();
        reject("UNIQUE_CLAIM_CONFLICT", () -> shelf.count(1,
                List.of(new Unit(b.afterSalesId(), b.lineId(), 1, "WH-01", "NEW_RETURN")), List.of()));
        reject("LEGACY_STOCKTAKE_LIMIT", () -> shelf.count(1, List.of(b), List.of()));
        reject("LEGACY_STOCKTAKE_LIMIT", () -> shelf.count(1, List.of(shelf.oldA()), List.of()));
        var both = shelf.count(2, List.of(b), List.of(u));
        assertEquals(1, both.available());
        assertEquals(1, both.legacyStocktake().releaseLimit());
        assertEquals(1, shelf.count(1, List.of(b), List.of()).legacyStocktake().releaseLimit());
        var audits = f.db.readOnly(tx -> tx.query(ReviewRecord.class, Repository.Query.all()));
        assertTrue(audits.stream()
                .anyMatch(row -> row.targetId().equals(lot.id()) && row.snapshotJson().contains("SOURCE_UNRESOLVED")
                        && row.snapshotJson().contains(receipt.id()) && row.snapshotJson().contains(shelf.photo())
                        && row.snapshotJson().contains("WH-01")));
    }

    @Test
    void allOriginalAssetsAndSerialsAreRequiredForOneTakeAllUnit() {
        try (var f = new Fixture()) {
            var lot = f.lot("TAKE_ALL", 2);
            // Never-sold lot with a pre-existing count/write-down snapshot. No order or refund is fabricated.
            f.db.transact(tx -> {
                var stock = tx.getForUpdate(InventoryItem.class, lot.id());
                tx.save(new InventoryItem(stock.id(), stock.version() + 1, stock.merchantId(), 1, 0, 0, false,
                        0, 0, true, new InventoryItem.LegacyStocktake(false, 0, 0, Set.of())), stock.version());
                return null;
            });
            var shelf = new Shelf(f, null, LegacyClearanceRestockTest.photo(f, 88), lot);
            shelf.count(0, List.of(), List.of());
            var receipt = f.proof(SUPPORT, "WAREHOUSE_RECEIPT");
            var all = new ArrayList<OriginalUnit>();
            for (var row : lot.assets())
                for (int i = 1; i <= row.quantity(); i++)
                    all.add(new OriginalUnit(row.assetRef(), i, row.assetRef() + "-" + i, receipt.id(),
                            "ORIGINAL_UNSOLD", true));
            reject("INVALID_RESTOCK_EVIDENCE", () -> shelf.count(1, List.of(), all.subList(1, all.size())));
            var recovered = shelf.count(1, List.of(), all);
            assertEquals(1, recovered.onHand());
            assertEquals(0, recovered.refundRestockQuota());
            sellAndDeliver(f, lot.id());
            reject("LEGACY_STOCKTAKE_LIMIT", () -> shelf.count(1, List.of(), all));
        }
    }
}
