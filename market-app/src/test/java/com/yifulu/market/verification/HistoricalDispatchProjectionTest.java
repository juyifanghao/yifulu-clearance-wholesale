package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class HistoricalDispatchProjectionTest {
    private static String offer(Fixture f, String supplier) {
        var offer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(f.merchant.id(),
                f.key(), f.key(), "代发商品", "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 500)),
                "", Set.of(DeliveryMethod.SHIP), 0, "说明", List.of(f.proof(SELLER, "PRODUCT").id()), 10,
                Map.of(), "SUPPLIER_DROPSHIP", supplier, "SKU", 200L));
        f.listings.reviewListing(REVIEWER, f.key(), new ListingReview(offer.id(), offer.version(), true, "通过"));
        return offer.id();
    }

    private static FulfillmentDispatch legacySnapshot(Fixture f, String id) {
        return f.db.transact(tx -> {
            var current = tx.getForUpdate(FulfillmentDispatch.class, id);
            var wire = new TreeMap<String, Object>();
            ((Map<?, ?>) f.json.parse(f.json.encode(current))).forEach((k, v) -> wire.put((String) k, v));
            assertFalse(((Map<?, ?>) wire.remove("refunded")).isEmpty());
            wire.put("version", current.version() + 1);
            var legacy = f.json.decodeSnapshot(f.json.encode(wire), FulfillmentDispatch.class);
            tx.save(legacy, current.version());
            return legacy;
        });
    }

    @Test
    void paidButUnattributedRefundRestrictsOnlyCandidateSourcesAndIsReadOnly() {
        try (var f = new Fixture()) {
            var supplier = f.suppliers.create(SELLER, f.key(), new SupplierCreate(f.merchant.id(), "甲厂", "", "", ""));
            var session = f.identity.register("pending_dispatch_supplier", "SafePass_123456!");
            var member = new Actor(session.userId());
            f.suppliers.setMembers(SELLER, f.key(), new SupplierMembersSet(supplier.id(), Set.of(member.userId())));
            var order = f.order(offer(f, supplier.id()), 6);
            f.paid(order);
            String line = order.lines().get(0).lineId();
            var dispatch = (FulfillmentDispatch) f.query.list(member, "dispatches", "supplier", null,
                    supplier.id(), null, null).items().get(0);
            var parcel = f.fulfill.dispatchShip(member, f.key(), new DispatchShip(dispatch.id(), Map.of(line, 3),
                    "顺丰", "SF", "SF-PENDING"));
            f.fulfill.receive(BUYER, f.key(), new Receive(parcel.id(), Map.of(line, 1)));
            var evidence = List.of(f.proof(BUYER, "AFTERSALES").id());
            var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY", Map.of(line, 2),
                    false, "部分退款", evidence, "PRE_RECEIPT", null));
            f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
            f.db.transact(tx -> {
                var current = tx.getForUpdate(AfterSalesCase.class, after.id());
                var wire = new TreeMap<String, Object>();
                ((Map<?, ?>) f.json.parse(f.json.encode(current))).forEach((k, v) -> wire.put((String) k, v));
                assertNotNull(wire.remove("refundTarget"));
                wire.put("version", current.version() + 1);
                tx.save(f.json.decodeSnapshot(f.json.encode(wire), AfterSalesCase.class), current.version());
                return null;
            });
            f.after.confirmRefund(FINANCE, f.key(), new RefundConfirm(refund.id(), "RF-PENDING", refund.amountCents()));
            var before = f.get(FulfillmentDispatch.class, dispatch.id());
            var raw = (Map<?, ?>) f.json.parse(f.json.encode(before));
            assertTrue(Collections.disjoint(raw.keySet(),
                    Set.of("pendingAttributionQty", "pendingUnshippedQty", "shippableQty")));
            var router = new ApiRouter(f.s, f.identity, f.fulfill, f.suppliers, f.evidenceCases, f.query, f.jobs,
                    f.commands);
            for (String path : List.of("/api/query", "/api/resources/dispatches/" + dispatch.id())) {
                var result = router.handle(new Request("GET", path,
                        Map.of("scope", "supplier", "view", "dispatches", "supplierId", supplier.id()),
                        Map.of("authorization", "Bearer " + session.token()), "", "local"));
                assertEquals(200, result.status());
                var body = (Map<?, ?>) ((Map<?, ?>) f.json.parse(new String(result.body(), StandardCharsets.UTF_8)))
                        .get("data");
                var row = path.equals("/api/query") ? (Map<?, ?>) ((List<?>) body.get("items")).get(0) : body;
                assertEquals(before.version(), ((Number) row.get("version")).longValue());
                assertEquals(Map.of(), row.get("refunded"));
                for (String key : List.of("pendingAttributionQty", "pendingUnshippedQty", "shippableQty")) {
                    var quantities = (Map<?, ?>) row.get(key);
                    assertEquals(Set.of(line), quantities.keySet());
                    assertEquals(key.equals("shippableQty") ? 1 : 2, ((Number) quantities.get(line)).intValue());
                }
            }
            var report = f.query.supplierReconciliation(SELLER, f.merchant.id(), supplier.id(), null, null);
            var row = report.rows().get(0);
            assertEquals(2, row.pendingAttributionQty());
            assertEquals(2, row.pendingUnshippedQty());
            assertEquals(1, row.shippableQty());
            assertEquals(3, row.netShippedQty());
            assertEquals(1, row.netReceivedQty());
            String[] csv = f.query.supplierReconciliationCsv(report).lines().toArray(String[]::new);
            var headers = Arrays.asList(csv[0].split(","));
            var cells = csv[1].split(",", -1);
            assertEquals(Integer.toString(row.pendingAttributionQty()),
                    cells[headers.indexOf("pendingAttributionQty")]);
            assertEquals(Integer.toString(row.pendingUnshippedQty()), cells[headers.indexOf("pendingUnshippedQty")]);
            assertEquals(Integer.toString(row.shippableQty()), cells[headers.indexOf("shippableQty")]);
            var clerk = f.identity.register("pending_dispatch_clerk", "SafePass_123456!");
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChange(f.merchant.id(), clerk.userId(), Set.of("FULFILLMENT")));
            for (String format : List.of("json", "csv")) {
                var result = router.handle(new Request("GET", "/api/reports/supplier-reconciliation",
                        Map.of("merchantId", f.merchant.id(), "supplierId", supplier.id(), "format", format),
                        Map.of("authorization", "Bearer " + clerk.token()), "", "local"));
                assertEquals(200, result.status());
                String content = new String(result.body(), StandardCharsets.UTF_8);
                if (format.equals("csv")) {
                    assertEquals(f.query.supplierReconciliationCsv(report), content);
                } else {
                    var data = (Map<?, ?>) ((Map<?, ?>) f.json.parse(content)).get("data");
                    for (var fields : List.of((Map<?, ?>) data.get("summary"),
                            (Map<?, ?>) ((List<?>) data.get("rows")).get(0))) {
                        assertEquals(2, ((Number) fields.get("pendingAttributionQty")).intValue());
                        assertEquals(2, ((Number) fields.get("pendingUnshippedQty")).intValue());
                        assertEquals(1, ((Number) fields.get("shippableQty")).intValue());
                    }
                }
            }
            assertEquals(before, f.get(FulfillmentDispatch.class, dispatch.id()));
            var paidOrder = f.get(TradeOrder.class, order.id());
            reject("REFUND_QUANTITY_EXCEEDED", () -> f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(),
                    "REFUND_ONLY", Map.of(line, 2), false, "未发", evidence, "PRE_RECEIPT", null)));
            reject("REFUND_QUANTITY_EXCEEDED", () -> f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(),
                    "REFUND_ONLY", Map.of(line, 1), false, "已收", evidence, "POST_RECEIPT", null)));
            reject("INVALID_REFUND_SHIPMENT", () -> f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(),
                    "REFUND_ONLY", Map.of(line, 1), false, "在途", evidence, "PRE_RECEIPT", parcel.id())));
            assertEquals(paidOrder, f.get(TradeOrder.class, order.id()));
            var safe = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY",
                    Map.of(line, 1), false, "安全余额", evidence, "PRE_RECEIPT", null));
            assertEquals(Map.of(line, 1), safe.refundTarget().unshipped());
            f.after.withdraw(BUYER, f.key(), new AfterSalesId(safe.id()));
            f.after.attributeRefundSource(SUPPORT, f.key(),
                    new AttributeRefundSource(after.id(), line, "RECEIVED", 1, evidence.get(0), "已核对签收记录"));
            var updated = (com.yifulu.market.cases.SupplierDispatchView) f.query.listForResponse(member, "dispatches",
                    "supplier", null, supplier.id(), null, null, null, false).items().get(0);
            assertEquals(Map.of(line, 1), updated.pendingAttributionQty());
            assertEquals(Map.of(line, 1), updated.pendingUnshippedQty());
            assertEquals(Map.of(line, 2), updated.shippableQty());
            assertEquals(Map.of(), updated.dispatch().refunded());
            assertEquals(before, f.get(FulfillmentDispatch.class, dispatch.id()));
        }
    }

    @Test
    void listsDetailAndExportsUseOnlyOwnUnshippedRefundsWithoutWritingBack() {
        try (var f = new Fixture()) {
            String shop = f.merchant.id();
            var supplier = f.suppliers.create(SELLER, f.key(), new SupplierCreate(shop, "甲厂", "", "", ""));
            var other = f.suppliers.create(SELLER, f.key(), new SupplierCreate(shop, "乙厂", "", "", ""));
            f.suppliers.setMembers(SELLER, f.key(), new SupplierMembersSet(supplier.id(), Set.of(OTHER.userId())));
            String item = offer(f, supplier.id());
            String otherItem = offer(f, other.id());
            var preview = f.checkout.preview(BUYER, f.key(), new Commands.Preview(List.of(
                    new Commands.Selection(item, 6, ""), new Commands.Selection(otherItem, 2, "")), delivery("SHIP")));
            var order = f.checkout.place(BUYER, f.key(), new PlaceOrder(preview.id()));
            f.paid(order);
            String line = order.lines().stream().filter(l -> l.listingId().equals(item)).findFirst().orElseThrow()
                    .lineId();
            String otherLine = order.lines().stream().filter(l -> l.listingId().equals(otherItem)).findFirst()
                    .orElseThrow().lineId();
            var dispatch = (FulfillmentDispatch) f.query.list(OTHER, "dispatches", "supplier", null,
                    supplier.id(), null, "PENDING").items().get(0);
            var otherDispatch = (FulfillmentDispatch) f.query.list(SELLER, "dispatches", "merchant", shop,
                    other.id(), null, "PENDING").items().get(0);
            f.fulfill.dispatchShip(OTHER, f.key(),
                    new DispatchShip(dispatch.id(), Map.of(line, 1), "顺丰", "SF", "SF-HIST"));
            var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY",
                    Map.of(line, 2, otherLine, 2), false, "未发退款", List.of(f.proof(BUYER, "AFTERSALES").id()),
                    "PRE_RECEIPT", null));
            f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirm(refund.id(), "RF-DISPATCH", refund.amountCents()));
            var original = legacySnapshot(f, dispatch.id());
            var cancelled = legacySnapshot(f, otherDispatch.id());
            var orderBefore = f.get(TradeOrder.class, order.id());
            assertTrue(original.refunded().isEmpty());
            for (var page : List.of(
                    f.query.list(OTHER, "dispatches", "supplier", null, null, null, null),
                    f.query.list(OTHER, "dispatches", "supplier", null, supplier.id(), null, "PARTIALLY_SHIPPED"))) {
                assertEquals(1, page.items().size());
                var row = (FulfillmentDispatch) page.items().get(0);
                assertEquals(Map.of(line, 2), row.refunded());
                assertEquals(original.version(), row.version());
                assertNull(row.line(line).supplierCostCents());
                assertEquals(4, row.line(line).quantity() - row.refunded().get(line)); // supplier CSV 应发数量
                assertEquals(Map.of(line, 1), row.shipped());
                assertEquals(row, f.query.resource(OTHER, "dispatches", dispatch.id()));
            }
            for (var page : List.of(f.query.list(SELLER, "dispatches", "merchant", shop, null, null),
                    f.query.list(ADMIN, "dispatches", "platform", null, null, null))) {
                assertEquals(2, page.items().size());
                for (Object itemRow : page.items()) {
                    var row = (FulfillmentDispatch) itemRow;
                    boolean first = row.id().equals(dispatch.id());
                    assertEquals(Map.of(first ? line : otherLine, 2), row.refunded());
                    assertEquals(first ? original.version() : cancelled.version(), row.version());
                    assertEquals(first ? "PARTIALLY_SHIPPED" : "CANCELLED", row.state());
                    assertEquals(200L, row.lines().get(0).supplierCostCents());
                    assertEquals(row, f.query.resource(SELLER, "dispatches", row.id()));
                    assertEquals(row, f.query.resource(ADMIN, "dispatches", row.id()));
                }
            }
            var report = f.query.supplierReconciliation(SELLER, shop, supplier.id(), null, null);
            String[] csv = f.query.supplierReconciliationCsv(report).lines().toArray(String[]::new);
            assertEquals(2, csv.length);
            var headers = Arrays.asList(csv[0].substring(1).split(","));
            var cells = csv[1].split(",", -1);
            assertEquals(dispatch.id(), cells[headers.indexOf("dispatchId")]);
            assertEquals("6", cells[headers.indexOf("orderedQty")]);
            assertEquals("2", cells[headers.indexOf("refundedQty")]);
            assertEquals("1", cells[headers.indexOf("netShippedQty")]);
            reject("NOT_FOUND", () -> f.query.resource(OTHER, "dispatches", otherDispatch.id()));
            reject("FORBIDDEN", () -> f.query.supplierReconciliation(OTHER, shop, supplier.id(), null, null));
            f.suppliers.setMembers(SELLER, f.key(), new SupplierMembersSet(supplier.id(), Set.of()));
            reject("FORBIDDEN", () -> f.query.list(OTHER, "dispatches", "supplier", null, supplier.id(), null, null));
            reject("NOT_FOUND", () -> f.query.resource(OTHER, "dispatches", dispatch.id()));
            assertEquals(original, f.get(FulfillmentDispatch.class, original.id()));
            assertEquals(cancelled, f.get(FulfillmentDispatch.class, cancelled.id()));
            assertEquals(orderBefore, f.get(TradeOrder.class, order.id()));
        }
    }
}
