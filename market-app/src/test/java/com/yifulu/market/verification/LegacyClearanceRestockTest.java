package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.api.dto.VerifyLegacyRestockUnit;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.operations.model.aggregate.Records.ReviewRecord;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class LegacyClearanceRestockTest {
    record History(String stock, String source, String line, String order) {
        VerifyLegacyRestockUnit unit(int ordinal, String tag, String evidence) {
            return new VerifyLegacyRestockUnit(source, line, ordinal, tag, evidence, "核实原单和仓内实物标签");
        }
    }

    static History prepare(Fixture f) {
        var lot = f.lot("PIECE", 3);
        var order = f.order(lot.id(), 2);
        f.paid(order);
        String line = order.lines().get(0).lineId();
        var quantities = Map.of(line, 2);
        var shipment = f.ship(order, 2);
        f.fulfill.receive(BUYER, f.key(), new Receive(shipment.id(), quantities));
        var after = f.after.open(BUYER, f.key(), new AfterSalesOpen(order.id(), "REFUND_ONLY", quantities, false,
                "留货仅退款", List.of(f.proof(BUYER, "AFTERSALES").id())));
        f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "已核对原单"));
        var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
        f.after.confirmRefund(FINANCE, f.key(), new RefundConfirm(refund.id(), f.key(), refund.amountCents()));
        f.db.transact(tx -> {
            var stock = tx.getForUpdate(InventoryItem.class, lot.id());
            var stockJson = fields(f, stock);
            stockJson.remove("frozenLegacyRestockQuota");
            stockJson.put("refundRestockQuota", 2); // The old writer granted both kept units.
            stockJson.put("version", stock.version() + 1);
            tx.save(f.json.convertSnapshot(stockJson, InventoryItem.class), stock.version());
            var source = tx.getForUpdate(AfterSalesCase.class, after.id());
            var sourceJson = fields(f, source);
            sourceJson.remove("legacyRestockSource");
            sourceJson.remove("refundTarget");
            sourceJson.put("version", source.version() + 1);
            tx.save(f.json.convertSnapshot(sourceJson, AfterSalesCase.class), source.version());
            return null;
        });
        return new History(lot.id(), after.id(), line, order.id());
    }

    private static Map<String, Object> fields(Fixture f, Object value) {
        var result = new LinkedHashMap<String, Object>();
        ((Map<?, ?>) f.json.parse(f.json.encode(value))).forEach((key, v) -> result.put((String) key, v));
        return result;
    }

    static String photo(Fixture f, int label) {
        byte[] original = Base64.getDecoder().decode(PNG);
        var bytes = Arrays.copyOf(original, original.length + 1);
        bytes[original.length] = (byte) label;
        return f.evidenceCases.upload(SUPPORT, f.key(), new EvidenceUpload("image/png",
                Base64.getEncoder().encodeToString(bytes), "AFTERSALES")).id();
    }

    @Test
    void migrationSeparatesHistoricalClearanceFromNewAndWholesaleAllowances() {
        var json = new RecordJsonCodec();
        String old = """
                {"id":"lot","version":3,"merchantId":"merchant","onHand":0,"reserved":0,"sold":4,
                 "replenishable":false,"refundRestockQuota":2}
                """;
        var legacy = json.decodeSnapshot(old, InventoryItem.class);
        assertEquals(0, legacy.refundRestockQuota());
        assertEquals(2, legacy.frozenLegacyRestockQuota());
        var receipt = json.decodeReceipt(old, InventoryItem.class);
        assertEquals(2, receipt.refundRestockQuota());
        assertEquals(0, receipt.frozenLegacyRestockQuota());
        reject("CLEARANCE_CANNOT_REPLENISH", () -> legacy.adjust(1));
        var fresh = legacy.recordRefundAllowance(1).adjust(1);
        assertEquals(2, fresh.frozenLegacyRestockQuota());
        assertEquals(fresh, json.decodeSnapshot(json.encode(fresh), InventoryItem.class));
        var wholesale = json.decodeSnapshot(old.replace("false", "true"), InventoryItem.class);
        assertEquals(2, wholesale.refundRestockQuota());
        assertEquals(0, wholesale.frozenLegacyRestockQuota());
    }

    @Test
    void newUnshippedRefundOnSameLotCanBeUsedWithoutReleasingOldKeptUnits() {
        try (var f = new Fixture()) {
            var history = prepare(f);
            var order = f.order(history.stock(), 1);
            f.paid(order);
            var after = f.refund(order, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReview(after.id(), true, "未交付退款"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(after.id()));
            f.after.confirmRefund(FINANCE, f.key(), new RefundConfirm(refund.id(), f.key(), refund.amountCents()));
            var mixed = f.get(InventoryItem.class, history.stock());
            assertEquals(2, mixed.frozenLegacyRestockQuota());
            assertEquals(1, mixed.refundRestockQuota());
            var adjusted = f.inventory.stock(SELLER, f.key(), new StockAdjust(mixed.id(), mixed.version(), 1, "未发货回库"));
            assertEquals(2, adjusted.frozenLegacyRestockQuota());
            assertEquals(0, adjusted.refundRestockQuota());
            reject("CLEARANCE_CANNOT_REPLENISH", () -> f.inventory.stock(SELLER, f.key(),
                    new StockAdjust(mixed.id(), adjusted.version(), 1, "其余仍冻结")));
            var intake = photo(f, 3);
            reject("NOT_LEGACY_RESTOCK_SOURCE", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(),
                    new VerifyLegacyRestockUnit(after.id(), order.lines().get(0).lineId(), 1, "TAG-N", intake,
                            "同批新退款")));
            assertEquals("PUBLISHED", f.get(Listing.class, order.lines().get(0).listingId()).state());
        }
    }

    @Test
    void mismatchedListingRollsBackQuotaAndBothUnitClaims() {
        try (var f = new Fixture()) {
            var history = prepare(f);
            var listing = f.get(Listing.class,
                    f.get(TradeOrder.class, history.order()).line(history.line()).listingId());
            var stock = f.get(InventoryItem.class, history.stock());
            long reviews = f.count(ReviewRecord.class);
            var command = history.unit(1, "TAG-1", photo(f, 1));
            String key = f.key();
            f.db.transact(tx -> {
                tx.save(new Listing(listing.id(), listing.version() + 1, listing.merchantId(), listing.scene(),
                        listing.targetId(), listing.contentVersion(), listing.state(), listing.reviewReason(),
                        listing.publishedAt(), "another-stock"), listing.version());
                return null;
            });
            reject("INVALID_LEGACY_RESTOCK_SOURCE", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, key, command));
            assertEquals(stock, f.get(InventoryItem.class, stock.id()));
            assertEquals(reviews, f.count(ReviewRecord.class));
            f.db.transact(tx -> {
                tx.save(new Listing(listing.id(), listing.version() + 2, listing.merchantId(), listing.scene(),
                        listing.targetId(), listing.contentVersion(), listing.state(), listing.reviewReason(),
                        listing.publishedAt(), stock.id()), listing.version() + 1);
                return null;
            });
            assertEquals(1, f.inventory.verifyLegacyRestockUnit(SUPPORT, key, command).refundRestockQuota());
            assertEquals("SUSPENDED", f.get(Listing.class, listing.id()).state());
        }
    }

    @Test
    void sharedPhotoCanVerifyDistinctUnitsWhileBothIdentitiesRemainUnique() {
        try (var f = new Fixture()) {
            var h = prepare(f);
            var source = f.get(AfterSalesCase.class, h.source());
            var modern = fields(f, source);
            modern.put("id", "modern");
            modern.put("version", 0);
            modern.put("legacyRestockSource", false);
            f.db.transact(tx -> {
                tx.save(f.json.convertSnapshot(modern, AfterSalesCase.class), -1);
                return null;
            });
            // An in-flight legacy application confirmed after the upgrade also stays ineligible.
            modern.remove("refundTarget");
            modern.remove("legacyRestockSource");
            modern.put("state", "REFUNDING");
            assertFalse(f.json.convertSnapshot(modern, AfterSalesCase.class).refunded().legacyRestockSource());
            String firstPhoto = photo(f, 1);
            String secondPhoto = photo(f, 2);
            reject("NOT_LEGACY_RESTOCK_SOURCE", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(),
                    new VerifyLegacyRestockUnit("modern", h.line(), 1, "TAG-A", firstPhoto, "同库存新售后")));
            reject("INVALID_RESTOCK_EVIDENCE", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(),
                    h.unit(1, "TAG-A", source.evidenceIds().get(0))));
            var first = h.unit(1, "TAG-A", firstPhoto);
            String key = f.key();
            reject("FORBIDDEN", () -> f.inventory.verifyLegacyRestockUnit(SELLER, key, first));
            var before = f.get(InventoryItem.class, h.stock());
            var order = f.get(TradeOrder.class, h.order());
            var listingId = order.line(h.line()).listingId();
            assertEquals("PUBLISHED", f.get(Listing.class, listingId).state());
            long reviews = f.count(ReviewRecord.class);
            var verified = f.inventory.verifyLegacyRestockUnit(SUPPORT, key, first);
            var suspended = f.get(Listing.class, listingId);
            assertEquals("SUSPENDED", suspended.state());
            reject("LISTING_NOT_PUBLISHED", suspended::purchasable);
            assertEquals(1, verified.frozenLegacyRestockQuota());
            assertEquals(1, verified.refundRestockQuota());
            assertEquals(verified, f.inventory.verifyLegacyRestockUnit(SUPPORT, key, first));
            reject("INVALID_REFUNDED_UNIT", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(),
                    h.unit(3, "TAG-C", secondPhoto)));
            for (var duplicate : List.of(h.unit(1, "TAG-B", secondPhoto), h.unit(2, "tag-a", secondPhoto))) {
                reject("UNIQUE_CLAIM_CONFLICT", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(), duplicate));
            }
            var second = f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(), h.unit(2, "TAG-B", firstPhoto));
            assertEquals(suspended, f.get(Listing.class, listingId));
            assertEquals(0, second.frozenLegacyRestockQuota());
            assertEquals(2, second.refundRestockQuota());
            assertEquals(before.onHand(), second.onHand());
            assertEquals(before.sold(), second.sold());
            assertEquals(order, f.get(TradeOrder.class, h.order()));
            assertEquals(reviews + 2, f.count(ReviewRecord.class));
            f.identity.grant(ADMIN, f.key(), new RoleChange(SUPPORT.userId(), Set.of()));
            reject("FORBIDDEN", () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, key, first));
        }
    }
}
