package com.yifulu.market.cases;

import com.yifulu.market.cases.cart.CartViewProjector;
import com.yifulu.market.cases.catalog.CatalogQueryService;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.shared.Settings;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * Unit regression tests for B04 cart & wholesale offer fixes (#398, #400, #408).
 */
class WholesaleOfferAndCartB04Test {
    private static final Instant NOW = Instant.parse("2026-12-09T06:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);

    private static WholesaleOffer sampleOffer(
            String id,
            String merchantId,
            int minOrderQty,
            int purchaseStep,
            String mixedGroupId,
            Set<DeliveryMethod> deliveryMethods) {
        return new WholesaleOffer(
                id,
                0L,
                merchantId,
                "spu_" + id,
                "SKU_" + id,
                "测试批发品 " + id,
                "GENERAL",
                "件",
                minOrderQty,
                purchaseStep,
                List.of(new WholesaleOffer.Tier(1, 1000L), new WholesaleOffer.Tier(10, 900L)),
                mixedGroupId,
                deliveryMethods,
                0L,
                "商品描述",
                List.of("img_1"),
                Map.of(),
                FulfillmentMode.COMPANY_WAREHOUSE,
                "",
                "",
                null);
    }

    private static final class StubReadRepo implements ReadRepository {
        private final Map<String, Aggregate> store = new HashMap<>();
        int findCalls;
        int findAllCalls;

        void put(Aggregate aggregate) {
            store.put(aggregate.getClass().getName() + ":" + aggregate.id(), aggregate);
        }

        @Override
        public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
            findCalls++;
            return Optional.ofNullable(type.cast(store.get(type.getName() + ":" + id)));
        }

        @Override
        public <T extends Aggregate> Map<String, T> findAll(Class<T> type, Collection<String> ids) {
            findAllCalls++;
            var out = new LinkedHashMap<String, T>();
            for (String id : ids) {
                Aggregate found = store.get(type.getName() + ":" + id);
                if (found != null)
                    out.put(id, type.cast(found));
            }
            return out;
        }

        @Override
        public <T extends Aggregate> List<T> query(Class<T> type, Repository.Query query) {
            return List.of();
        }
    }

    private static ReadOnlyCaseRuntime stubRuntime(ReadRepository repo) {
        Settings settings = Settings.local();
        CommandValidation validation = new CommandValidation(null, settings);
        return new ReadOnlyCaseRuntime() {
            @Override
            public Instant now() {
                return NOW;
            }

            @Override
            public Codec codec() {
                throw new UnsupportedOperationException();
            }

            @Override
            public SecurityPort security() {
                throw new UnsupportedOperationException();
            }

            @Override
            public Clock clock() {
                return FIXED_CLOCK;
            }

            @Override
            public Settings settings() {
                return settings;
            }

            @Override
            public CommandValidation validation() {
                return validation;
            }

            @Override
            public DiagnosticLogPort log() {
                return DiagnosticLogPort.NOOP;
            }

            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                return work.apply(repo);
            }
        };
    }

    @Test
    void issue398WaiveMinimumStepRuleIsMonotonicSupersetOfUnwaivedRule() {
        var oddOffer = sampleOffer("odd_1", "m1", 10, 3, "mix_1", Set.of(DeliveryMethod.SHIP));

        // Unwaived: allows 10, 13, 16; rejects below min (3, 6, 9) and misaligned (11, 12)
        assertTrue(oddOffer.isValidQuantity(10, false));
        assertTrue(oddOffer.isValidQuantity(13, false));
        assertFalse(oddOffer.isValidQuantity(3, false));
        assertFalse(oddOffer.isValidQuantity(9, false));
        assertFalse(oddOffer.isValidQuantity(11, false));
        assertFalse(oddOffer.isValidQuantity(12, false));
        assertEquals(900L, oddOffer.unitPrice(10, false));
        assertSame(
                WholesaleErrorCode.BELOW_MINIMUM,
                assertThrows(BusinessException.class, () -> oddOffer.unitPrice(6, false))
                        .errorCode()
                        .orElseThrow());
        assertSame(
                WholesaleErrorCode.INVALID_PURCHASE_STEP,
                assertThrows(BusinessException.class, () -> oddOffer.unitPrice(11, false))
                        .errorCode()
                        .orElseThrow());

        // Waived: allows BOTH step multiples (3, 6, 9, 12) AND unwaived valid set (10, 13, 16)
        for (int qty : List.of(3, 6, 9, 10, 12, 13, 15, 16)) {
            assertTrue(oddOffer.isValidStep(qty, true), "waived should allow qty=" + qty);
            assertTrue(oddOffer.isValidQuantity(qty, true));
            assertTrue(oddOffer.unitPrice(qty, true) > 0);
        }
        for (int qty : List.of(1, 2, 4, 5, 7, 8, 11, 14)) {
            assertFalse(oddOffer.isValidStep(qty, true), "waived should reject qty=" + qty);
            assertSame(
                    WholesaleErrorCode.INVALID_PURCHASE_STEP,
                    assertThrows(BusinessException.class, () -> oddOffer.unitPrice(qty, true))
                            .errorCode()
                            .orElseThrow());
        }

        // MixedBatchPolicy.validate accepts SKU A at minOrderQty=10 + SKU B at step=3
        var policy = new MixedBatchPolicy("mix_1", 0L, "m1", "QUANTITY", 12, true, "件", true);
        var oddOffer2 = sampleOffer("odd_2", "m1", 10, 3, "mix_1", Set.of(DeliveryMethod.SHIP));
        policy.validate(List.of(oddOffer, oddOffer2), Map.of(oddOffer.id(), 10, oddOffer2.id(), 3));
    }

    @Test
    void issue400StructurallyUnavailableLinesAreExcludedFromTotalsAndDoNotBlockValidLines() {
        var repo = new StubReadRepo();
        String activeShop = "m_active";
        String inactiveShop = "m_inactive";

        repo.put(new Merchant(
                activeShop, 0L, "s1", "正常店", "q1", Set.of("GENERAL"), Map.of(),
                "ACTIVE", "ok", "p1", false, SellerType.MERCHANT));
        repo.put(new Merchant(
                inactiveShop, 0L, "s2", "暂停店", "q2", Set.of("GENERAL"), Map.of(),
                "SUSPENDED", "paused", "p2", false, SellerType.MERCHANT));

        var validOffer = sampleOffer("lst_ok", activeShop, 2, 1, "", Set.of(DeliveryMethod.SHIP))
                .withReviewProjection("PUBLISHED", "ok", NOW, "lst_ok");
        var unpubOffer = sampleOffer("lst_unpub", activeShop, 2, 1, "", Set.of(DeliveryMethod.SHIP))
                .withReviewProjection("SUSPENDED", "off", NOW, "lst_unpub");
        var inactiveOffer = sampleOffer("lst_inactive", inactiveShop, 2, 1, "", Set.of(DeliveryMethod.SHIP))
                .withReviewProjection("PUBLISHED", "ok", NOW, "lst_inactive");
        repo.put(validOffer);
        repo.put(new InventoryItem(validOffer.id(), 0L, activeShop, 20, 0, 0, true, 0));

        repo.put(unpubOffer);
        repo.put(new InventoryItem(unpubOffer.id(), 0L, activeShop, 20, 0, 0, true, 0));

        repo.put(inactiveOffer);
        repo.put(new InventoryItem(inactiveOffer.id(), 0L, inactiveShop, 20, 0, 0, true, 0));

        var projector = new CartViewProjector(stubRuntime(repo));
        var cart = new Cart("buyer_1", 0L, "buyer_1", List.of(
                new Cart.Item(validOffer.id(), activeShop, 4, 0L, true),
                new Cart.Item(unpubOffer.id(), activeShop, 3, 0L, true),
                new Cart.Item("lst_missing", activeShop, 2, 0L, true),
                new Cart.Item(inactiveOffer.id(), inactiveShop, 5, 0L, true)));

        var view = projector.project(repo, cart);
        assertEquals(2, view.merchantGroups().size());

        var activeGroup = view.merchantGroups().get(0);
        assertEquals(1, activeGroup.selectedCount(), "UNPUBLISHED & missing lines must not inflate selectedCount");
        assertEquals(4L * 1000L, activeGroup.selectedGoodsCents(), "only valid selected line contributes subtotal");
        assertTrue(activeGroup.canCheckout(), "selected UNPUBLISHED line must not block valid line checkout");

        var inactiveGroup = view.merchantGroups().get(1);
        assertEquals(0, inactiveGroup.selectedCount(), "MERCHANT_INACTIVE lines must not count as selected");
        assertEquals(0L, inactiveGroup.selectedGoodsCents());
        assertFalse(inactiveGroup.canCheckout());
    }

    @Test
    void issue408CartLineExposesSortedDeliveryMethodsAndBlocksConflictingSelection() {
        var repo = new StubReadRepo();
        String shop = "m_delivery";
        repo.put(new Merchant(
                shop, 0L, "s1", "配送测试店", "q1", Set.of("GENERAL"), Map.of(),
                "ACTIVE", "ok", "p1", false, SellerType.MERCHANT));

        var shipOnly = sampleOffer("lst_ship", shop, 1, 1, "", Set.of(DeliveryMethod.SHIP))
                .withReviewProjection("PUBLISHED", "ok", NOW, "lst_ship");
        var pickupOnly = sampleOffer("lst_pickup", shop, 1, 1, "", Set.of(DeliveryMethod.PICKUP))
                .withReviewProjection("PUBLISHED", "ok", NOW, "lst_pickup");
        var bothMethods = sampleOffer(
                "lst_both", shop, 1, 1, "", Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP))
                .withReviewProjection("PUBLISHED", "ok", NOW, "lst_both");

        for (var offer : List.of(shipOnly, pickupOnly, bothMethods)) {
            repo.put(offer);
            repo.put(new InventoryItem(offer.id(), 0L, shop, 30, 0, 0, true, 0));
        }

        var projector = new CartViewProjector(stubRuntime(repo));

        var conflictCart = new Cart("buyer_2", 0L, "buyer_2", List.of(
                new Cart.Item(shipOnly.id(), shop, 2, 0L, true),
                new Cart.Item(pickupOnly.id(), shop, 2, 0L, true)));
        var conflictGroup = projector.project(repo, conflictCart).merchantGroups().get(0);
        var shipLine = (CatalogQueryService.PricedCartLineView) conflictGroup.lines().get(0);
        var pickupLine = (CatalogQueryService.PricedCartLineView) conflictGroup.lines().get(1);
        assertEquals(List.of("SHIP"), shipLine.deliveryMethods());
        assertEquals(List.of("PICKUP"), pickupLine.deliveryMethods());
        assertFalse(conflictGroup.canCheckout(), "SHIP-only + PICKUP-only must block checkout");

        var compatibleCart = new Cart("buyer_2", 1L, "buyer_2", List.of(
                new Cart.Item(shipOnly.id(), shop, 2, 0L, true),
                new Cart.Item(bothMethods.id(), shop, 2, 0L, true)));
        var compatibleGroup = projector.project(repo, compatibleCart).merchantGroups().get(0);
        var bothLine = (CatalogQueryService.PricedCartLineView) compatibleGroup.lines().get(1);
        assertEquals(List.of("PICKUP", "SHIP"), bothLine.deliveryMethods());
        assertTrue(compatibleGroup.canCheckout(), "non-empty delivery intersection must allow checkout");
    }

    @Test
    void cartViewProjectorBatchPrefetchesWithoutPerItemFindNPlusOne() {
        var repo = new StubReadRepo();
        var items = new ArrayList<Cart.Item>();
        for (int m = 1; m <= 2; m++) {
            String shop = "m_batch_" + m;
            repo.put(new Merchant(shop, 0L, "s" + m, "批量店" + m, "q" + m, Set.of("GENERAL"), Map.of(),
                    "ACTIVE", "ok", "p" + m, false, SellerType.MERCHANT));
            for (int i = 1; i <= 5; i++) {
                String id = "off_" + m + "_" + i;
                repo.put(sampleOffer(id, shop, 1, 1, "", Set.of(DeliveryMethod.SHIP))
                        .withReviewProjection("PUBLISHED", "ok", NOW, id));
                repo.put(new InventoryItem(id, 0L, shop, 20, 0, 0, true, 0));
                items.add(new Cart.Item(id, shop, 2, 0L, true));
            }
        }
        var view = new CartViewProjector(stubRuntime(repo))
                .project(repo, new Cart("buyer_batch", 0L, "buyer_batch", items));
        assertEquals(2, view.merchantGroups().size());
        assertTrue(view.merchantGroups().stream().allMatch(g -> g.selectedCount() == 5 && g.canCheckout()));
        assertTrue(repo.findAllCalls > 0);
        assertEquals(0, repo.findCalls);
    }
}
