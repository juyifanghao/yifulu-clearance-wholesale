package com.yifulu.market.domain;

import static org.junit.jupiter.api.Assertions.*;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.DisclosureCondition;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.inventory.model.valobj.StockReservationState;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.quotation.model.valobj.QuotationState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

class CatalogMerchantInventoryEnumTest {
    private static final Instant NOW = Instant.parse("2026-12-01T10:00:00Z");

    private static void assertRejected(String expectedCode, Runnable action) {
        var ex = assertThrows(BusinessException.class, action::run);
        assertEquals(expectedCode, ex.code());
    }

    private static Disclosure sampleDisclosure(String condition) {
        return new Disclosure(condition, "无明显瑕疵", 2025, "杭州仓", List.of("ev_1"), "自提或物流", "清仓售出规则", "v1");
    }

    @Test
    void listingStateExhaustiveParsePredicatesAndRejections() {
        for (ListingState value : ListingState.values()) {
            assertEquals(value, ListingState.parse(value.name()));
            assertEquals(value, ListingState.parse("  " + value.name() + "  "));
            assertEquals("INVALID_LISTING_STATE", value.invalidCode());
        }
        assertTrue(ListingState.PENDING_REVIEW.isPendingReview());
        assertTrue(ListingState.PENDING_REVIEW.isReviewable());
        assertFalse(ListingState.PENDING_REVIEW.isPublished());
        assertFalse(ListingState.PENDING_REVIEW.isSuspended());
        assertFalse(ListingState.PENDING_REVIEW.isResubmittable());

        assertTrue(ListingState.PUBLISHED.isPublished());
        assertFalse(ListingState.PUBLISHED.isReviewable());
        assertFalse(ListingState.PUBLISHED.isResubmittable());

        assertTrue(ListingState.REJECTED.isResubmittable());
        assertFalse(ListingState.REJECTED.isPublished());
        assertFalse(ListingState.REJECTED.isSuspended());

        assertTrue(ListingState.SUSPENDED.isSuspended());
        assertTrue(ListingState.SUSPENDED.isResubmittable());
        assertFalse(ListingState.SUSPENDED.isPublished());

        for (String invalid : new String[]{null, "", "   ", "published", "DRAFT", "DELETED"}) {
            assertRejected("INVALID_LISTING_STATE", () -> ListingState.parse(invalid));
        }
    }

    @Test
    void clearanceSaleModeExhaustiveParsePredicatesAndRejections() {
        for (ClearanceSaleMode value : ClearanceSaleMode.values()) {
            assertEquals(value, ClearanceSaleMode.parse(value.name()));
            assertEquals(value, ClearanceSaleMode.parse(" " + value.name() + " "));
            assertEquals("INVALID_SALE_MODE", value.invalidCode());
        }
        assertTrue(ClearanceSaleMode.PIECE.isPiece());
        assertFalse(ClearanceSaleMode.PIECE.isTakeAll());
        assertTrue(ClearanceSaleMode.TAKE_ALL.isTakeAll());
        assertFalse(ClearanceSaleMode.TAKE_ALL.isPiece());

        for (String invalid : new String[]{null, "", "   ", "piece", "WHOLE_LOT", "BATCH"}) {
            assertRejected("INVALID_SALE_MODE", () -> ClearanceSaleMode.parse(invalid));
        }
    }

    @Test
    void disclosureConditionExhaustiveParseAndRejections() {
        for (DisclosureCondition value : DisclosureCondition.values()) {
            assertEquals(value, DisclosureCondition.parse(value.name()));
            assertEquals(value, DisclosureCondition.parse(" " + value.name() + " "));
            assertEquals("INVALID_CONDITION", value.invalidCode());
        }
        assertEquals(5, DisclosureCondition.values().length);

        for (String invalid : new String[]{null, "", "   ", "other", "BRAND_NEW", "SCRAP"}) {
            assertRejected("INVALID_CONDITION", () -> DisclosureCondition.parse(invalid));
        }
    }

    @Test
    void merchantStateExhaustiveParsePredicatesAndRejections() {
        for (MerchantState value : MerchantState.values()) {
            assertEquals(value, MerchantState.parse(value.name()));
            assertEquals(value, MerchantState.parse(" " + value.name() + " "));
            assertEquals("INVALID_MERCHANT_STATE", value.invalidCode());
        }
        assertTrue(MerchantState.APPLIED.isReviewable());
        assertTrue(MerchantState.APPLIED.allowsMemberGrant());
        assertFalse(MerchantState.APPLIED.isActive());
        assertFalse(MerchantState.APPLIED.allowsStorefrontEdit());

        assertTrue(MerchantState.ACTIVE.isActive());
        assertTrue(MerchantState.ACTIVE.allowsStorefrontEdit());
        assertTrue(MerchantState.ACTIVE.allowsMemberGrant());
        assertFalse(MerchantState.ACTIVE.isReviewable());

        assertTrue(MerchantState.REJECTED.isResubmittable());
        assertFalse(MerchantState.REJECTED.allowsStorefrontEdit());
        assertFalse(MerchantState.REJECTED.allowsMemberGrant());

        assertTrue(MerchantState.SUSPENDED.isSuspended());
        assertTrue(MerchantState.SUSPENDED.allowsStorefrontEdit());
        assertFalse(MerchantState.SUSPENDED.allowsMemberGrant());
        assertFalse(MerchantState.SUSPENDED.isActive());

        for (String invalid : new String[]{null, "", "   ", "active", "CLOSED", "DISABLED"}) {
            assertRejected("INVALID_MERCHANT_STATE", () -> MerchantState.parse(invalid));
        }
    }

    @Test
    void supplierStateExhaustiveParsePredicatesAndRejections() {
        for (SupplierState value : SupplierState.values()) {
            assertEquals(value, SupplierState.parse(value.name()));
            assertEquals(value, SupplierState.parse(" " + value.name() + " "));
            assertEquals("INVALID_SUPPLIER_STATE", value.invalidCode());
        }
        assertTrue(SupplierState.ACTIVE.isActive());
        assertFalse(SupplierState.ACTIVE.isDisabled());
        assertTrue(SupplierState.DISABLED.isDisabled());
        assertFalse(SupplierState.DISABLED.isActive());

        for (String invalid : new String[]{null, "", "   ", "active", "SUSPENDED", "DELETED"}) {
            assertRejected("INVALID_SUPPLIER_STATE", () -> SupplierState.parse(invalid));
        }
    }

    @Test
    void stockReservationStateExhaustiveParsePredicatesAndRejections() {
        for (StockReservationState value : StockReservationState.values()) {
            assertEquals(value, StockReservationState.parse(value.name()));
            assertEquals(value, StockReservationState.parse(" " + value.name() + " "));
            assertEquals("INVENTORY_INVARIANT", value.invalidCode());
        }
        assertTrue(StockReservationState.RESERVED.isReserved());
        assertFalse(StockReservationState.RESERVED.isConfirmed());
        assertFalse(StockReservationState.RESERVED.isReleased());
        assertFalse(StockReservationState.RESERVED.isTerminal());

        assertTrue(StockReservationState.CONFIRMED.isConfirmed());
        assertTrue(StockReservationState.CONFIRMED.isTerminal());
        assertFalse(StockReservationState.CONFIRMED.isReserved());

        assertTrue(StockReservationState.RELEASED.isReleased());
        assertTrue(StockReservationState.RELEASED.isTerminal());
        assertFalse(StockReservationState.RELEASED.isReserved());

        for (String invalid : new String[]{null, "", "   ", "reserved", "EXPIRED", "CANCELLED"}) {
            assertRejected("INVENTORY_INVARIANT", () -> StockReservationState.parse(invalid));
        }
    }

    @Test
    void quotationStateExhaustiveParsePredicatesAndRejections() {
        for (QuotationState value : QuotationState.values()) {
            assertEquals(value, QuotationState.parse(value.name()));
            assertEquals(value, QuotationState.parse(" " + value.name() + " "));
            assertEquals("INVALID_QUOTE_STATE", value.invalidCode());
        }
        assertTrue(QuotationState.REQUESTED.isRequested());
        assertTrue(QuotationState.REQUESTED.isIssuable());
        assertTrue(QuotationState.REQUESTED.isWithdrawable());
        assertFalse(QuotationState.REQUESTED.isTerminal());

        assertTrue(QuotationState.ISSUED.isIssued());
        assertTrue(QuotationState.ISSUED.isIssuable());
        assertTrue(QuotationState.ISSUED.isWithdrawable());
        assertFalse(QuotationState.ISSUED.isTerminal());

        assertTrue(QuotationState.ACCEPTED.isAccepted());
        assertFalse(QuotationState.ACCEPTED.isIssuable());
        assertTrue(QuotationState.ACCEPTED.isWithdrawable());
        assertFalse(QuotationState.ACCEPTED.isTerminal());

        assertTrue(QuotationState.CONSUMED.isTerminal());
        assertFalse(QuotationState.CONSUMED.isWithdrawable());

        assertTrue(QuotationState.WITHDRAWN.isTerminal());
        assertFalse(QuotationState.WITHDRAWN.isWithdrawable());

        for (String invalid : new String[]{null, "", "   ", "issued", "EXPIRED", "INVALIDATED"}) {
            assertRejected("INVALID_QUOTE_STATE", () -> QuotationState.parse(invalid));
        }
    }

    @Test
    void listingClearanceLotAndDisclosureExposeTypedEnumsAndPreserveWireStrings() {
        var listing = new Listing("lst_1", 0, "mer_1", "CLEARANCE", "lot_1", 0, "PENDING_REVIEW", "", null);
        assertEquals(ListingState.PENDING_REVIEW, listing.stateEnum());
        assertEquals("PENDING_REVIEW", listing.state());
        assertFalse(listing.isPublished());
        assertRejected("LISTING_NOT_PUBLISHED", listing::purchasable);

        var published = listing.review(true, "审核通过", 0, NOW);
        assertEquals(ListingState.PUBLISHED, published.stateEnum());
        assertTrue(published.isPublished());
        assertDoesNotThrow(published::purchasable);

        var suspended = published.suspend("下架修订");
        assertEquals(ListingState.SUSPENDED, suspended.stateEnum());
        assertTrue(suspended.isSuspended());
        assertRejected("INVALID_LISTING_STATE", () -> suspended.suspend("重复下架"));

        var resubmitted = suspended.resubmit(1);
        assertEquals(ListingState.PENDING_REVIEW, resubmitted.stateEnum());
        assertRejected("INVALID_LISTING_STATE", () -> new Listing("lst_bad", 0, "mer_1", "CLEARANCE", "lot_1", 0,
                "UNKNOWN", "", null));

        var disclosure = sampleDisclosure("USED_EQUIPMENT");
        assertEquals(DisclosureCondition.USED_EQUIPMENT, disclosure.conditionEnum());
        assertEquals("USED_EQUIPMENT", disclosure.condition());
        assertRejected("INVALID_CONDITION", () -> sampleDisclosure("INVALID"));
        assertRejected("INVALID_CONDITION", () -> sampleDisclosure(""));
        assertThrows(NullPointerException.class, () -> sampleDisclosure(null));

        var pieceLot = new ClearanceLot("lot_piece", 0, "mer_1", "按件设备", "EQUIPMENT", "PIECE",
                List.of(new ClearanceLot.AssetLine("A-1", "冷柜", 5, "台")), 10000, true, disclosure,
                Set.of(DeliveryMethod.SHIP), 0, NOW.plusSeconds(3600));
        assertEquals(ClearanceSaleMode.PIECE, pieceLot.saleModeEnum());
        assertFalse(pieceLot.isTakeAll());
        assertEquals(5, pieceLot.sellableUnits());
        assertEquals(30000, pieceLot.total(3));

        var takeAllLot = new ClearanceLot("lot_all", 0, "mer_1", "整批设备", "EQUIPMENT", "TAKE_ALL",
                List.of(new ClearanceLot.AssetLine("A-1", "冷柜", 2, "台"),
                        new ClearanceLot.AssetLine("A-2", "货架", 4, "组")),
                50000, true, disclosure, Set.of(DeliveryMethod.SHIP), 0, NOW.plusSeconds(3600));
        assertEquals(ClearanceSaleMode.TAKE_ALL, takeAllLot.saleModeEnum());
        assertTrue(takeAllLot.isTakeAll());
        assertEquals(1, takeAllLot.sellableUnits());
        assertEquals(50000, takeAllLot.total(1));
        assertRejected("TAKE_ALL_REQUIRES_ONE_LOT", () -> takeAllLot.total(2));
        assertRejected("INVALID_SALE_MODE", () -> new ClearanceLot("lot_bad", 0, "mer_1", "非法模式", "EQUIPMENT",
                "INVALID", List.of(new ClearanceLot.AssetLine("A-1", "冷柜", 1, "台")), 1000, false, disclosure,
                Set.of(DeliveryMethod.SHIP), 0, NOW.plusSeconds(3600)));
    }

    @Test
    void merchantAndSupplierExposeTypedEnumsAndPreserveTransitions() {
        var applied = new Merchant("mer_1", 0, "usr_1", "测试商贸", "ev_qual", Set.of("EQUIPMENT"), Map.of(),
                "APPLIED", "", "", false);
        assertEquals(MerchantState.APPLIED, applied.stateEnum());
        assertFalse(applied.isActive());
        assertRejected("MERCHANT_NOT_ACTIVE", () -> applied.sell("EQUIPMENT"));

        var rejected = applied.review(false, "资料不全", "");
        assertEquals(MerchantState.REJECTED, rejected.stateEnum());
        var resubmitted = rejected.resubmit("ev_qual_2", Set.of("EQUIPMENT"));
        assertEquals(MerchantState.APPLIED, resubmitted.stateEnum());

        var active = resubmitted.review(true, "审核通过", "payee_1", SellerType.FACTORY);
        assertEquals(MerchantState.ACTIVE, active.stateEnum());
        assertTrue(active.isActive());
        assertDoesNotThrow(() -> active.sell("EQUIPMENT"));

        var suspended = active.suspend("暂停");
        assertEquals(MerchantState.SUSPENDED, suspended.stateEnum());
        assertFalse(suspended.isActive());
        var restored = suspended.restore("恢复");
        assertEquals(MerchantState.ACTIVE, restored.stateEnum());

        assertRejected("INVALID_MERCHANT_STATE", () -> new Merchant("mer_bad", 0, "usr_1", "非法商家", "ev_qual",
                Set.of("EQUIPMENT"), Map.of(), "UNKNOWN", "", "", false));

        var defaultSupplier = new Supplier("sup_1", 0, "mer_1", "合作厂", "张工", "13800138000", null,
                Set.of(), "", "", "");
        assertEquals(SupplierState.ACTIVE, defaultSupplier.stateEnum());
        assertEquals("ACTIVE", defaultSupplier.state());
        assertTrue(defaultSupplier.active());

        var disabled = defaultSupplier.changeState(SupplierState.DISABLED, "停用");
        assertEquals(SupplierState.DISABLED, disabled.stateEnum());
        assertFalse(disabled.active());

        var reEnabled = disabled.changeState("ACTIVE", "重启");
        assertEquals(SupplierState.ACTIVE, reEnabled.stateEnum());
        assertTrue(reEnabled.active());

        assertRejected("INVALID_SUPPLIER_STATE", () -> defaultSupplier.changeState("BOGUS", "非法"));
        assertRejected("INVALID_SUPPLIER_STATE", () -> new Supplier("sup_bad", 0, "mer_1", "非法厂", "", "",
                "UNKNOWN", Set.of(), "", "", ""));
    }

    @Test
    void stockReservationAndQuotationExposeTypedEnumsAndEnforceStateInvariants() {
        var reserved = new StockReservation("ord_1", 0, "usr_1", "mer_1", Map.of("lot_1", 2),
                NOW.plusSeconds(1800), "RESERVED");
        assertEquals(StockReservationState.RESERVED, reserved.stateEnum());
        assertTrue(reserved.isReserved());
        assertFalse(reserved.isTerminal());

        var confirmed = reserved.confirm();
        assertEquals(StockReservationState.CONFIRMED, confirmed.stateEnum());
        assertTrue(confirmed.isConfirmed());
        assertTrue(confirmed.isTerminal());
        assertRejected("RESERVATION_NOT_ACTIVE", confirmed::release);
        assertRejected("RESERVATION_NOT_ACTIVE", () -> confirmed.extendDeadline(NOW.plusSeconds(3600)));

        var released = reserved.release();
        assertEquals(StockReservationState.RELEASED, released.stateEnum());
        assertTrue(released.isReleased());
        assertTrue(released.isTerminal());
        assertRejected("RESERVATION_NOT_ACTIVE", released::confirm);

        assertRejected("INVENTORY_INVARIANT", () -> new StockReservation("ord_bad", 0, "usr_1", "mer_1",
                Map.of("lot_1", 1), NOW.plusSeconds(60), "UNKNOWN"));
        assertRejected("INVENTORY_INVARIANT", () -> new StockReservation("ord_null", 0, "usr_1", "mer_1",
                Map.of("lot_1", 1), NOW.plusSeconds(60), null));

        var requested = new Quotation("q_1", 0, "usr_1", "mer_1", "lot_1", 0, "PIECE", 2, 0,
                "申请议价", "REQUESTED", null, null, NOW);
        assertEquals(QuotationState.REQUESTED, requested.stateEnum());
        assertEquals(NOW, requested.createdAt());

        var issued = requested.issue(15000, NOW.plusSeconds(3600), NOW);
        assertEquals(QuotationState.ISSUED, issued.stateEnum());
        assertEquals(NOW, issued.createdAt());

        var accepted = issued.accept(NOW.plusSeconds(60));
        assertEquals(QuotationState.ACCEPTED, accepted.stateEnum());
        assertEquals(NOW, accepted.createdAt());
        assertDoesNotThrow(() -> accepted.validate("usr_1", "lot_1", 0, "PIECE", 2, NOW.plusSeconds(120)));

        var consumed = accepted.consume("ord_1");
        assertEquals(QuotationState.CONSUMED, consumed.stateEnum());
        assertEquals(NOW, consumed.createdAt());
        assertEquals("CONSUMED", consumed.validity(true, 0, NOW.plusSeconds(7200), true, NOW).effectiveState());
        assertFalse(consumed.validity(true, 0, NOW.plusSeconds(7200), true, NOW).actionable());
        assertRejected("INVALID_QUOTE_STATE", consumed::withdraw);
        assertRejected("QUOTE_ALREADY_USED", () -> consumed.consume("ord_2"));

        var withdrawn = issued.withdraw();
        assertEquals(QuotationState.WITHDRAWN, withdrawn.stateEnum());
        assertEquals(NOW, withdrawn.createdAt());
        assertRejected("INVALID_QUOTE_STATE", withdrawn::withdraw);
        assertRejected("INVALID_QUOTE_STATE", () -> withdrawn.issue(12000, NOW.plusSeconds(3600), NOW));

        assertRejected("INVALID_QUOTE_STATE", () -> new Quotation("q_bad", 0, "usr_1", "mer_1", "lot_1", 0,
                "PIECE", 1, 0, "非法状态", "EXPIRED", null, null, NOW));
    }
}
