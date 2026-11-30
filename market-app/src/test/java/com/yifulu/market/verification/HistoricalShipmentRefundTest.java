package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.operations.model.aggregate.Records.ReviewRecord;
import com.yifulu.market.domain.operations.model.aggregate.Records.OutboxEvent;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class HistoricalShipmentRefundTest {
    record History(TradeOrder order, String line, String otherLine, Shipment first, Shipment second, String afterId) {}
    static History prepare(Fixture f, boolean twoParcels) {
        return prepare(f, twoParcels, 4);
    }
    private static History prepare(Fixture f, boolean twoParcels, int ordered) {
        return prepare(f, twoParcels, ordered, 0, false);
    }
    private static History prepare(Fixture f, boolean twoParcels, int ordered, int beforeOpen, boolean delayedFact) {
        String item = f.offer(1, 1, 10).id();
        String other = f.offer(1, 1, 10).id();
        var preview = f.checkout.preview(BUYER, f.key(), new Commands.Preview(List.of(
                new Commands.Selection(item, ordered, ""), new Commands.Selection(other, 1, "")), delivery("SHIP")));
        var order = f.checkout.place(BUYER, f.key(), new PlaceOrder(preview.id()));
        f.paid(order);
        String line = order.lines().stream().filter(l -> l.listingId().equals(item)).findFirst().orElseThrow().lineId();
        String otherLine = order.lines().stream().filter(l -> !l.lineId().equals(line)).findFirst().orElseThrow()
                .lineId();
        var first = f.fulfill.ship(SELLER, f.key(), new Ship(order.id(), Map.of(line, twoParcels ? 2 : 4, otherLine, 1),
                "顺丰", "HISTORY-FIRST", "", null));
        f.time.add(delayedFact ? 5 : 0);
        var occurredAt = f.time.instant();
        f.time.add(delayedFact ? 5 : 0);
        var second = twoParcels
                ? f.fulfill.ship(SELLER, f.key(), new Ship(order.id(), Map.of(line, 2),
                        "顺丰", "HISTORY-SECOND", "", null))
                : first;
        f.time.add(beforeOpen);
        var selected = delayedFact ? first : second;
        var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY", Map.of(line, 1),
                false, "运输损坏", List.of(f.proof(BUYER, "AFTERSALES").id()), "PRE_RECEIPT", selected.id()));
        f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
        var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
        f.after.confirmRefund(FINANCE, f.key(),
                new RefundConfirm(refund.id(), "HIST-" + f.key(), refund.amountCents(),
                        delayedFact ? occurredAt : null));
        removeParcelAttribution(f, selected.id());
        return new History(f.get(TradeOrder.class, order.id()), line, otherLine, first, second, after.id());
    }

    private static void removeParcelAttribution(Fixture f, String parcelId) {
        f.db.transact(tx -> {
            var parcel = tx.getForUpdate(Shipment.class, parcelId);
            var json = new TreeMap<String, Object>();
            ((Map<?, ?>) f.json.parse(f.json.encode(parcel))).forEach((k, v) -> json.put((String) k, v));
            assertNotNull(json.remove("inTransitRefunded"));
            json.put("state", parcel.received().isEmpty() ? "SHIPPED" : "PARTIALLY_RECEIVED");
            json.put("version", parcel.version() + 1);
            tx.save(f.json.decodeSnapshot(f.json.encode(json), Shipment.class), parcel.version());
            return null;
        });
    }

    static void removeCaseFields(Fixture f, History h, String... fields) {
        removeCaseFields(f, h.afterId(), fields);
    }
    static void removeCaseFields(Fixture f, String id, String... fields) {
        rewriteCase(f, id, row -> {
            for (String field : fields)
                assertNotNull(row.remove(field));
        });
    }

    private static void rewriteCase(Fixture f, String id, java.util.function.Consumer<Map<String, Object>> change) {
        f.db.transact(tx -> {
            var after = tx.getForUpdate(AfterSalesCase.class, id);
            var row = new TreeMap<String, Object>();
            ((Map<?, ?>) f.json.parse(f.json.encode(after))).forEach((k, v) -> row.put((String) k, v));
            change.accept(row);
            row.put("version", after.version() + 1);
            tx.save(f.json.convertSnapshot(row, AfterSalesCase.class), after.version());
            return null;
        });
    }

    // This fixture retained the event-time candidate set, but neither a buyer selection nor a booking.
    static void omitBindings(Fixture f, String afterId) {
        rewriteCase(f, afterId, row -> {
            assertNotNull(row.remove("refundTarget"));
            var fact = new TreeMap<String, Object>();
            ((Map<?, ?>) row.get("parcelRefundFact")).forEach((key, value) -> fact.put((String) key, value));
            assertNotNull(fact.put("bookedByParcel", Map.of()));
            row.put("parcelRefundFact", fact);
        });
    }

    private static Map<?, ?> options(Fixture f, History h) {
        var page = f.query.list(SUPPORT, "aftersales", "platform", null, null, null, "REFUNDED", h.order().id(), true);
        var row = (Map<?, ?>) page.items().get(0);
        return (Map<?, ?>) row.get("_historicalShipmentOptions");
    }
    private static void rejectParcel(Fixture f, History h, Shipment parcel) {
        reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED", () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                new AttributeHistoricalRefund(parcel.id(), h.line(), 1, "复核此包的发货凭证")));
    }

    @Test
    void laterParcelCannotTakeTheRefundEvenAtTheSameInstantAndMayReceiveItsOwnGoods() {
        for (int delay : List.of(0, 120)) {
            try (var f = new Fixture()) {
                var h = prepare(f, true, 5);
                omitBindings(f, h.afterId());
                f.time.add(delay);
                var later = f.fulfill.ship(SELLER, f.key(), new Ship(h.order().id(), Map.of(h.line(), 1),
                        "顺丰", "LATER", "", null));
                var before = f.get(TradeOrder.class, h.order().id());
                assertEquals(Map.of(h.line(), Map.of(h.first().id(), 1, h.second().id(), 1)), options(f, h));
                rejectParcel(f, h, later);
                assertEquals(before, f.get(TradeOrder.class, before.id()));
                assertEquals(later, f.get(Shipment.class, later.id()));
                f.fulfill.receive(BUYER, f.key(), new Receive(later.id(), Map.of(h.line(), 1)));
                var cmd = new AttributeHistoricalRefund(h.first().id(), h.line(), 1, "旧包承运回单与原退款一致");
                String key = f.key();
                var updated = f.fulfill.attributeHistoricalRefund(SUPPORT, key, cmd);
                assertEquals(updated, f.fulfill.attributeHistoricalRefund(SUPPORT, key, cmd));
                assertEquals(before.refundBudget(), f.get(TradeOrder.class, before.id()).refundBudget());
                assertEquals(Map.of(), options(f, h));
            }
        }
    }

    @Test
    void legacyRecordUsesStrictCreationEvidenceAndKeepsAnUnorderedTieUnresolved() {
        for (int beforeOpen : List.of(0, 10)) {
            try (var f = new Fixture()) {
                var h = prepare(f, true, 5, beforeOpen, false);
                removeCaseFields(f, h, "refundTarget", "parcelRefundFact");
                f.time.add(120);
                var later = f.fulfill.ship(SELLER, f.key(), new Ship(h.order().id(), Map.of(h.line(), 1),
                        "顺丰", "LATE-OLD", "", null));
                rejectParcel(f, h, later);
                var eligible = beforeOpen == 0 ? Map.of() : Map.of(h.first().id(), 1, h.second().id(), 1);
                assertEquals(Map.of(h.line(), eligible), options(f, h));
                if (beforeOpen == 0) {
                    rejectParcel(f, h, h.first());
                    reject("HISTORICAL_SHIPMENT_REVIEW_REQUIRED", () -> f.fulfill.receive(BUYER, f.key(),
                            new Receive(h.second().id(), Map.of(h.line(), 1))));
                    f.fulfill.receive(BUYER, f.key(), new Receive(h.first().id(), Map.of(h.otherLine(), 1)));
                } else {
                    f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                            new AttributeHistoricalRefund(h.second().id(), h.line(), 1, "旧运单与渠道时间相符"));
                    assertEquals(Map.of(), options(f, h));
                }
                f.fulfill.receive(BUYER, f.key(), new Receive(later.id(), Map.of(h.line(), 1)));
            }
        }
    }

    @Test
    void absentCreationEventsRequireTwoIndependentDocumentsAndCannotOverrideKnownTransactionOrder() {
        class HistoricalStore extends MemoryUnitOfWork {
            void omitDispatchEvents() {
                data.values()
                        .removeIf(row -> row instanceof OutboxEvent event && event.eventType().equals("GoodsShipped"));
            }
        }
        var db = new HistoricalStore();
        try (var f = new Fixture(db)) {
            var h = prepare(f, true, 5);
            removeCaseFields(f, h, "parcelRefundFact", "refundTarget");
            var later = f.fulfill.ship(SELLER, f.key(), new Ship(h.order().id(), Map.of(h.line(), 1),
                    "顺丰", "SAME-TICK-LATER", "", null));
            db.omitDispatchEvents();
            var page = f.query.list(SUPPORT, "aftersales", "platform", null, null, null, "REFUNDED", h.order().id(),
                    true);
            var row = (Map<?, ?>) page.items().get(0);
            assertEquals(Map.of(h.line(), Map.of(h.first().id(), 1, h.second().id(), 1)),
                    row.get("_historicalShipmentEvidenceOptions"));
            assertEquals(Map.of(h.line(), Map.of()), options(f, h));
            var receipt = LegacyClearanceRestockTest.photo(f, 90);
            var waybill = LegacyClearanceRestockTest.photo(f, 91);
            var sameBytes = LegacyClearanceRestockTest.photo(f, 90);
            var foreign = f.proof(BUYER, "AFTERSALES").id();
            var wrongPurpose = f.proof(SUPPORT, "PRODUCT").id();
            String parcel = h.first().id();
            var without = new AttributeHistoricalRefund(parcel, h.line(), 1, "核对文件", h.afterId(), receipt, null);
            reject("HISTORICAL_REFUND_EVIDENCE_REQUIRED",
                    () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(), without));
            for (String invalid : List.of(sameBytes, foreign, wrongPurpose))
                reject("INVALID_ATTRIBUTION_EVIDENCE", () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                        new AttributeHistoricalRefund(parcel, h.line(), 1, "附件", h.afterId(), receipt, invalid)));
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED", () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                    new AttributeHistoricalRefund(later.id(), h.line(), 1, "双凭证", h.afterId(), receipt, waybill)));
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED", () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                    new AttributeHistoricalRefund(parcel, h.line(), 1, "他单", "unrelated-case", receipt, waybill)));
            var command = new AttributeHistoricalRefund(parcel, h.line(), 1, "已逐项核对回单及运单",
                    h.afterId(), receipt, waybill);
            String key = f.key();
            reject("FORBIDDEN", () -> f.fulfill.attributeHistoricalRefund(SELLER, key, command));
            var order = f.get(TradeOrder.class, h.order().id());
            var saved = f.fulfill.attributeHistoricalRefund(SUPPORT, key, command);
            assertEquals(saved, f.fulfill.attributeHistoricalRefund(SUPPORT, key, command));
            assertEquals(order, f.get(TradeOrder.class, order.id()));
            var records = db.readOnly(tx -> tx.query(ReviewRecord.class, Repository.Query.all())).stream()
                    .filter(review -> review.decision().equals("HISTORICAL_REFUND_ATTRIBUTED")).toList();
            assertEquals(1, records.size());
            assertEquals(SUPPORT.userId(), records.get(0).ownerId());
            var audit = (Map<?, ?>) f.json.parse(records.get(0).snapshotJson());
            assertEquals(h.afterId(), audit.get("afterSalesId"));
            assertEquals("refund_" + h.afterId(), audit.get("refundId"));
            assertEquals(h.first().trackingNo(), audit.get("trackingNo"));
            assertEquals(receipt, audit.get("refundReceiptEvidenceId"));
            assertEquals(waybill, audit.get("carrierEvidenceId"));
            rejectParcel(f, h, h.second());
            f.fulfill.receive(BUYER, f.key(), new Receive(later.id(), Map.of(h.line(), 1)));
        }
    }

    private static AfterSalesCase refund(Fixture f, TradeOrder order, String pool, String parcel) {
        var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY",
                Map.of(order.lines().get(0).lineId(), 1), false, "原退款",
                List.of(f.proof(BUYER, "AFTERSALES").id()), pool, parcel));
        f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
        var intent = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
        f.after.confirmRefund(FINANCE, f.key(), new RefundConfirm(intent.id(), "REF-" + f.key(), intent.amountCents()));
        return after;
    }

    @Test
    void separateRefundDatesAndAlreadyBookedOrNonTransitCasesPreserveEachEligibleParcel() {
        for (boolean firstMissing : List.of(false, true)) {
            for (boolean newestFirst : List.of(false, true)) {
                try (var f = new Fixture()) {
                    var order = f.order(f.offer(1, 1, 12).id(), 8);
                    f.paid(order);
                    String line = order.lines().get(0).lineId();
                    var a = f.ship(order, 2);
                    var d = f.ship(order, 1);
                    f.fulfill.receive(BUYER, f.key(), new Receive(a.id(), Map.of(line, 1)));
                    var received = refund(f, order, "POST_RECEIPT", null);
                    var unshipped = refund(f, order, "PRE_RECEIPT", null);
                    f.time.add(10);
                    var first = refund(f, order, "PRE_RECEIPT", a.id());
                    var b = f.ship(order, 1);
                    f.time.add(10);
                    var second = refund(f, order, "PRE_RECEIPT", b.id());
                    var c = f.ship(order, 1);
                    for (var settled : List.of(received, unshipped, first, second))
                        removeCaseFields(f, settled.id(), "parcelRefundFact");
                    if (firstMissing)
                        removeParcelAttribution(f, a.id());
                    removeParcelAttribution(f, b.id());
                    var before = f.get(TradeOrder.class, order.id());
                    var instructions = new ArrayList<AttributeHistoricalRefund>();
                    if (firstMissing)
                        instructions
                                .add(new AttributeHistoricalRefund(a.id(), line, 1, "第一笔原运单", first.id(), null, null));
                    instructions.add(new AttributeHistoricalRefund(b.id(), line, 1, "第二笔原运单", second.id(), null, null));
                    if (newestFirst)
                        Collections.reverse(instructions);
                    for (var unrelated : List.of(received, unshipped, first))
                        reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED",
                                () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                                        new AttributeHistoricalRefund(b.id(), line, 1, "不能错用其他退款", unrelated.id(), null,
                                                null)));
                    reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED",
                            () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                                    new AttributeHistoricalRefund(c.id(), line, 1, "后生成的包裹", second.id(), null, null)));
                    reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED",
                            () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                                    new AttributeHistoricalRefund(d.id(), line, 1, "原单已选另一包", first.id(), null, null)));
                    for (var cmd : instructions)
                        f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(), cmd);
                    assertEquals(before, f.get(TradeOrder.class, order.id()));
                    assertEquals(1, f.get(Shipment.class, b.id()).inTransitRefunded().get(line));
                    assertEquals(1, f.get(Shipment.class, a.id()).inTransitRefunded().get(line));
                    assertEquals(0,
                            f.get(Shipment.class, d.id()).inTransitRefunded().getOrDefault(line, 0));
                }
            }
        }
    }

    @Test
    void anUnboundEarlierRefundStillAllowsBothEarlierParcelsAlongsideALaterBoundRefund() {
        try (var f = new Fixture()) {
            var order = f.order(f.offer(1, 1, 8).id(), 3);
            f.paid(order);
            String line = order.lines().get(0).lineId();
            var a = f.ship(order, 1);
            var d = f.ship(order, 1);
            f.time.add(10);
            var first = refund(f, order, "PRE_RECEIPT", a.id());
            var b = f.ship(order, 1);
            var second = refund(f, order, "PRE_RECEIPT", b.id());
            removeCaseFields(f, first.id(), "refundTarget", "parcelRefundFact");
            removeParcelAttribution(f, a.id());
            removeParcelAttribution(f, b.id());
            var rows = f.query.list(SUPPORT, "aftersales", "platform", null, null, null, "REFUNDED", order.id(), true);
            for (Object raw : rows.items()) {
                var row = (Map<?, ?>) raw;
                var allowed = first.id().equals(row.get("id")) ? Map.of(a.id(), 1, d.id(), 1) : Map.of(b.id(), 1);
                assertEquals(Map.of(line, allowed), row.get("_historicalShipmentOptions"));
            }
            var before = f.get(TradeOrder.class, order.id());
            f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                    new AttributeHistoricalRefund(d.id(), line, 1, "已核对第一笔原运单", first.id(), null, null));
            f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                    new AttributeHistoricalRefund(b.id(), line, 1, "已核对第二笔原运单", second.id(), null, null));
            assertEquals(before, f.get(TradeOrder.class, order.id()));
            assertTrue(f.get(Shipment.class, a.id()).inTransitRefunded().isEmpty());
        }
    }

    @Test
    void legacySourceReviewReceiptsExcludeBothTheUnshippedCaseAndTheAlreadyAttributedParcel() {
        try (var f = new Fixture()) {
            var history = HistoricalRefundSourceTest.prepare(f, 4, 2);
            String line = history.line();
            var first = history.cases().get(0);
            var second = history.cases().get(1);
            f.after.attributeRefundSource(SUPPORT, f.key(), history.command(0, "UNSHIPPED"));
            f.after.attributeRefundSource(SUPPORT, f.key(), history.command(1, history.parcel().id()));
            for (var after : List.of(first, second))
                removeCaseFields(f, after.id(), "parcelRefundFact");
            var nextParcel = f.ship(history.order(), 1);
            var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(history.order().id(), "REFUND_ONLY",
                    Map.of(line, 1), false, "核实后一笔", List.of(f.proof(BUYER, "AFTERSALES").id()),
                    "PRE_RECEIPT", nextParcel.id()));
            f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
            // The fixture originally paid by WeChat; settle through its verified channel query.
            var port = new WechatVerification.FakePort();
            var pay = new com.yifulu.market.cases.PaymentCases(f.s, port,
                    com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository::new);
            var wx = new com.yifulu.market.cases.WechatPaymentCases(f.s, pay, f.after, port);
            var payment = history.payment();
            port.fact = WechatVerification.fact(f, payment);
            port.refund = new com.yifulu.market.domain.payment.adapter.port.WechatPayPort.RefundFact(
                    payment.merchantId(),
                    payment.payeeRef(), port.fact.outTradeNo(), f.s.security.hash(refund.id()).substring(0, 32),
                    port.fact.transactionId(), "WX-" + refund.id(), payment.amountCents(), refund.amountCents(),
                    "CNY", "SUCCESS", f.time.instant());
            assertEquals("SUCCEEDED", wx.executeRefund(FINANCE, refund.id()).state());
            removeParcelAttribution(f, nextParcel.id());
            var rows = f.query.list(SUPPORT, "aftersales", "platform", null, null, null, "REFUNDED",
                    history.order().id(), true).items();
            for (Object raw : rows) {
                var row = (Map<?, ?>) raw;
                if (!after.id().equals(row.get("id"))) {
                    assertEquals(Map.of(), row.get("_historicalShipmentOptions"));
                    assertEquals(Map.of(), row.get("_historicalShipmentEvidenceOptions"));
                }
            }
            var before = f.get(TradeOrder.class, history.order().id());
            f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(), new AttributeHistoricalRefund(
                    nextParcel.id(), line, 1, "对应后一笔原款", after.id(), null, null));
            assertEquals(before, f.get(TradeOrder.class, before.id()));
        }
    }

    @Test
    void aMissingCounterCanOnlyRestoreTheRetainedSelectionOrBooking() {
        for (String omitted : List.of("refundTarget", "parcelRefundFact")) {
            try (var f = new Fixture()) {
                var h = prepare(f, true, 4, 10, false);
                removeCaseFields(f, h, omitted);
                assertEquals(Map.of(h.line(), Map.of(h.second().id(), 1)), options(f, h));
                rejectParcel(f, h, h.first());
                var before = f.get(TradeOrder.class, h.order().id());
                var command = new AttributeHistoricalRefund(h.second().id(), h.line(), 1, "核对原选或原记账包");
                String key = f.key();
                var restored = f.fulfill.attributeHistoricalRefund(SUPPORT, key, command);
                assertEquals(restored, f.fulfill.attributeHistoricalRefund(SUPPORT, key, command));
                assertEquals(Map.of(h.line(), 1), restored.inTransitRefunded());
                assertTrue(f.get(Shipment.class, h.first().id()).inTransitRefunded().isEmpty());
                assertEquals(before, f.get(TradeOrder.class, before.id()));
            }
        }
    }

    @Test
    void backdatedPaymentAndLegacySourceReviewBothExcludeFutureParcels() {
        for (boolean selected : List.of(true, false)) {
            for (boolean historicalPending : selected ? List.of(false) : List.of(false, true)) {
                try (var f = new Fixture()) {
                    var order = f.order(f.offer(1, 1, 6).id(), 3);
                    var payment = f.paid(order);
                    String line = order.lines().get(0).lineId();
                    var a = f.ship(order, 1);
                    var c = f.ship(order, 1);
                    f.time.add(5);
                    var occurred = f.time.instant();
                    f.time.add(5);
                    var later = f.ship(order, 1);
                    f.time.add(5);
                    var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY",
                            Map.of(line, 1), false, "原回单", List.of(f.proof(BUYER, "AFTERSALES").id()),
                            "PRE_RECEIPT", later.id()));
                    f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
                    var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
                    if (!selected)
                        removeCaseFields(f, after.id(), "refundTarget");
                    var confirm = new RefundConfirm(refund.id(), "LATE", refund.amountCents(), occurred);
                    String key = f.key();
                    var saved = f.after.confirmRefund(FINANCE, key, confirm);
                    assertEquals(saved, f.after.confirmRefund(FINANCE, key, confirm));
                    var current = f.get(TradeOrder.class, order.id());
                    assertEquals(1, current.refundBudget().pendingQuantity(line));
                    assertEquals(refund.amountCents(), current.refundBudget().refunded());
                    if (historicalPending) {
                        // Old source snapshots included parcels present at confirmation. Rebuild that row
                        // and omit the later fact codec so the read and write must date the original receipt.
                        var budget = current.refundBudget();
                        var previous = new RefundBudget(
                                budget.heldQty(), budget.paidQty(), budget.heldCents(), budget.paidCents(),
                                budget.freightHeld(), budget.freightPaid(), budget.unshippedRefundedQty(),
                                budget.inTransitRefundedQty(), Map.of(after.id(), Map.of(line,
                                        new RefundBudget.PendingLine(1,
                                                Map.of(a.id(), 1, c.id(), 1, later.id(), 1)))));
                        f.db.transact(tx -> {
                            tx.save(current.budget(previous), current.version());
                            return null;
                        });
                        removeCaseFields(f, after.id(), "parcelRefundFact");
                    }
                    var row = (Map<?, ?>) f.query.list(SUPPORT, "aftersales", "platform", null, null, null,
                            "REFUNDED", order.id(), true).items().get(0);
                    assertEquals(Map.of(line, selected ? Map.of() : Map.of(a.id(), 1, c.id(), 1)),
                            row.get("_refundSourceOptions"));
                    var wrong = new AttributeRefundSource(after.id(), line, later.id(), 1,
                            after.evidenceIds().get(0), "原回单");
                    reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED",
                            () -> f.after.attributeRefundSource(SUPPORT, f.key(), wrong));
                    var earlier = new AttributeRefundSource(after.id(), line, a.id(), 1,
                            after.evidenceIds().get(0), "原售后与运单一致");
                    if (selected) {
                        reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED",
                                () -> f.after.attributeRefundSource(SUPPORT, f.key(), earlier));
                    } else {
                        f.after.attributeRefundSource(SUPPORT, f.key(), earlier);
                        assertEquals(Map.of(line, 1), f.get(Shipment.class, a.id()).inTransitRefunded());
                    }
                    assertTrue(f.get(Shipment.class, later.id()).inTransitRefunded().isEmpty());
                    assertEquals(1, f.fulfill.receive(BUYER, f.key(), new Receive(later.id(), Map.of(line, 1)))
                            .received().get(line));
                    assertEquals(refund.amountCents(), f.get(PaymentOrder.class, payment.id()).refundedCents());
                }
            }
        }
    }

    @Test
    void providerOccurrencePrecedesTheSecondParcelEvenWhenConfirmationSeesBoth() {
        try (var f = new Fixture()) {
            var h = prepare(f, true, 5, 5, true);
            assertEquals(Map.of(h.line(), Map.of(h.first().id(), 1)), options(f, h));
            rejectParcel(f, h, h.second());
            f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                    new AttributeHistoricalRefund(h.first().id(), h.line(), 1, "核对发生时已发出的包裹"));
            assertEquals(Map.of(), options(f, h));
        }
    }

    @Test
    void ambiguousHistoryFreezesOnlyTheAffectedLineUntilIndependentAttribution() {
        try (var f = new Fixture()) {
            var history = prepare(f, true);
            omitBindings(f, history.afterId());
            var first = history.first();
            var second = history.second();
            String line = history.line();
            var pending = new Receive(first.id(), Map.of(line, 1));
            reject("HISTORICAL_SHIPMENT_REVIEW_REQUIRED", () -> f.fulfill.receive(BUYER, f.key(), pending));
            var evidence = List.of(f.proof(BUYER, "AFTERSALES").id());
            reject("HISTORICAL_SHIPMENT_REVIEW_REQUIRED", () -> f.after.open(BUYER, f.key(),
                    new AfterSalesOpen(history.order().id(), "REFUND_ONLY", Map.of(line, 1), false, "途中破损", evidence,
                            "PRE_RECEIPT", first.id())));
            f.fulfill.receive(BUYER, f.key(), new Receive(first.id(), Map.of(history.otherLine(), 1)));
            var expectedOrder = f.get(TradeOrder.class, history.order().id());
            var command = new AttributeHistoricalRefund(second.id(), line, 1, "经承运回单与旧退款核对");
            String key = f.key();
            reject("FORBIDDEN", () -> f.fulfill.attributeHistoricalRefund(SELLER, key, command));
            var updated = f.fulfill.attributeHistoricalRefund(SUPPORT, key, command);
            assertEquals(updated, f.fulfill.attributeHistoricalRefund(SUPPORT, key, command));
            assertEquals(expectedOrder, f.get(TradeOrder.class, expectedOrder.id()));
            assertEquals(Map.of(line, 1), updated.inTransitRefunded());
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED",
                    () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(), command));
            var reviews = f.db.readOnly(tx -> tx.query(ReviewRecord.class, Repository.Query.all()));
            assertEquals(1,
                    reviews.stream()
                            .filter(r -> r.targetId().equals(second.id()) && r.ownerId().equals(SUPPORT.userId())
                                    && r.reason().equals(command.reason()))
                            .count());
            f.fulfill.receive(BUYER, f.key(), new Receive(first.id(), Map.of(line, 2)));
            f.fulfill.receive(BUYER, f.key(), new Receive(second.id(), Map.of(line, 1)));
            assertEquals("COMPLETED", f.get(TradeOrder.class, expectedOrder.id()).state());
        }
    }
    @Test
    void outstandingUnshippedUnitCannotBypassAmbiguousHistoricalParcelAttribution() {
        try (var f = new Fixture()) {
            var h = prepare(f, true, 5);
            omitBindings(f, h.afterId());
            assertEquals(4, h.order().shipped().get(h.line()));
            var evidence = List.of(f.proof(BUYER, "AFTERSALES").id());
            String key = f.key();
            var request = new AfterSalesOpen(h.order().id(), "REFUND_ONLY", Map.of(h.line(), 1), false,
                    "未发部分退款", evidence, "PRE_RECEIPT", null);
            reject("HISTORICAL_SHIPMENT_REVIEW_REQUIRED", () -> f.after.open(BUYER, key, request));
            reject("HISTORICAL_SHIPMENT_REVIEW_REQUIRED", () -> f.after.open(BUYER, f.key(),
                    new AfterSalesOpen(h.order().id(), "REFUND_ONLY", Map.of(h.line(), 1), false, "未发部分退款", evidence)));
            assertEquals(h.order(), f.get(TradeOrder.class, h.order().id()));

            f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(),
                    new AttributeHistoricalRefund(h.second().id(), h.line(), 1, "已核对原包裹"));
            var accepted = f.after.open(BUYER, key, request);
            assertEquals(Map.of(h.line(), 1), accepted.refundTarget().unshipped());
            assertTrue(accepted.refundTarget().inTransit().isEmpty());
        }
    }
    @Test
    void soleOutstandingParcelCanReceiveOnlyItsHistoricalNetQuantity() {
        try (var f = new Fixture()) {
            var history = prepare(f, false);
            reject("OVER_RECEIPT", () -> f.fulfill.receive(BUYER, f.key(),
                    new Receive(history.first().id(), Map.of(history.line(), 4))));
            var receipt = f.fulfill.receive(BUYER, f.key(),
                    new Receive(history.first().id(), Map.of(history.line(), 3)));
            assertEquals(Map.of(history.line(), 1), receipt.inTransitRefunded());
        }
    }
}
