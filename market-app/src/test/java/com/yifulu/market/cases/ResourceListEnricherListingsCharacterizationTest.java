package com.yifulu.market.cases;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.StocktakeIdentities;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Behavior-locking characterization tests for {@link ResourceListEnricher#enrichListings}. */
class ResourceListEnricherListingsCharacterizationTest {
    private static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);

    private static final Actor ADMIN = new Actor("u_admin");
    private static final Actor REVIEWER = new Actor("u_reviewer");
    private static final Actor STAFF_A_INV = new Actor("u_staff_a_inv");
    private static final Actor BUYER = new Actor("u_buyer");

    private record SeededFixture(
            MemoryUnitOfWork uow,
            ResourceListEnricher enricher,
            Listing wholesaleA,
            Listing clearanceReviewA,
            Listing clearanceExpiredPublishedB,
            Listing clearanceExpiredPendingMissingMer) {}

    private static SeededFixture seed() {
        var uow = new MemoryUnitOfWork();
        var support = new CaseSupport(
                uow,
                new RecordJsonCodec(),
                new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                FIXED_CLOCK,
                Settings.local());
        var enricher = new ResourceListEnricher(support, support, new ResourceMaskingPolicy(support));

        var offerA = new WholesaleOffer(
                "off_a", 0, "mer_a", "spu_a", "sku_a", "批发纸箱", "GENERAL", "件", 1, 1,
                List.of(new WholesaleOffer.Tier(1, 1200)), "", Set.of(DeliveryMethod.SHIP), 0,
                "标准批发规格说明", List.of("ev_1"), Map.of("尺寸", "30cm"),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        var disclosure = new Disclosure(
                "USED_EQUIPMENT", "轻微划痕", 2024, "杭州萧山", List.of("ev_2"),
                "款到发货", "清仓不退", "v1");
        var lotReviewA = new ClearanceLot(
                "lot_rev_a", 0, "mer_a", "待验货清仓批", "GENERAL", "TAKE_ALL",
                List.of(new ClearanceLot.AssetLine("AST-1", "设备A", 1, "台")), 50000, true,
                disclosure, Set.of(DeliveryMethod.SHIP), 0, NOW.plusSeconds(3600),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        var lotExpB = new ClearanceLot(
                "lot_exp_b", 0, "mer_b", "已过期清仓批", "GENERAL", "TAKE_ALL",
                List.of(new ClearanceLot.AssetLine("AST-2", "设备B", 1, "台")), 30000, false,
                disclosure, Set.of(DeliveryMethod.SHIP), 0, NOW.minusSeconds(10),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        var lotExpC = new ClearanceLot(
                "lot_exp_c", 0, "mer_c", "过期未上架清仓批", "GENERAL", "TAKE_ALL",
                List.of(new ClearanceLot.AssetLine("AST-3", "设备C", 1, "台")), 20000, false,
                disclosure, Set.of(DeliveryMethod.SHIP), 0, NOW.minusSeconds(60),
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);

        var listingWholesaleA = new Listing("off_a", 0, "mer_a", "WHOLESALE", "off_a", 1, "PUBLISHED", "", NOW);
        var listingReviewA = new Listing("lot_rev_a", 0, "mer_a", "CLEARANCE", "lot_rev_a", 1, "PUBLISHED", "", NOW);
        var listingExpB = new Listing("lot_exp_b", 0, "mer_b", "CLEARANCE", "lot_exp_b", 1, "PUBLISHED", "", NOW);
        var listingExpC = new Listing(
                "lot_exp_c", 0, "mer_c", "CLEARANCE", "lot_exp_c", 1, "PENDING_REVIEW", "", null);

        var pendingIds = new StocktakeIdentities(
                Set.of(), List.of(), 0, true, 0, 1, Set.of(), Set.of(), Set.of(), Map.of(), Map.of());
        var pendingStockA = new InventoryItem(
                "lot_rev_a", 0, "mer_a", 1, 0, 1, false, 0, 0, true,
                new InventoryItem.LegacyStocktake(
                        false, 0, 0, Set.of(),
                        new InventoryItem.CountedUnits(0, 0, Set.of(), Set.of(), Set.of(), Set.of(), pendingIds)));

        uow.transact(tx -> {
            tx.save(new UserAccount(ADMIN.userId(), 0, "admin", "h", "", Set.of("ADMIN"), true), -1L);
            tx.save(new UserAccount(REVIEWER.userId(), 0, "reviewer", "h", "", Set.of(), true), -1L);
            tx.save(new UserAccount(STAFF_A_INV.userId(), 0, "staff_a", "h", "", Set.of(), true), -1L);
            tx.save(new UserAccount(BUYER.userId(), 0, "buyer", "h", "", Set.of(), true), -1L);

            tx.save(new RoleDefinition(
                    "role_admin", 0, "PLATFORM", "", "ADMIN", "Admin",
                    Set.of(PermissionCatalog.PLATFORM_ORDER_READ), true), -1L);
            tx.save(new RoleBinding("rb_admin", 0, ADMIN.userId(), "PLATFORM", "", "role_admin", true), -1L);

            tx.save(new RoleDefinition(
                    "role_clr_rev", 0, "PLATFORM", "", "CLEARANCE_REVIEWER", "Clearance Reviewer",
                    Set.of(PermissionCatalog.PLATFORM_CLEARANCE_REVIEW), true), -1L);
            tx.save(new RoleBinding("rb_rev", 0, REVIEWER.userId(), "PLATFORM", "", "role_clr_rev", true), -1L);

            tx.save(new RoleDefinition(
                    "role_mer_a_inv", 0, "MERCHANT", "mer_a", "INV_READER", "Inv Reader",
                    Set.of(PermissionCatalog.MERCHANT_INVENTORY_READ), true), -1L);
            tx.save(new RoleBinding("rb_staff_a", 0, STAFF_A_INV.userId(), "MERCHANT", "mer_a", "role_mer_a_inv", true),
                    -1L);

            tx.save(new Merchant(
                    "mer_a", 0, "u_owner_a", "甲自营公司", "q1", Set.of("GENERAL"), Map.of(),
                    "ACTIVE", "", "payee_a", true, SellerType.SELF_OPERATED), -1L);
            tx.save(new Storefront("mer_a", 0, "u_owner_a", "mer_a", "甲旗舰好店", "", "", "", "", NOW), -1L);
            tx.save(new Merchant(
                    "mer_b", 0, "u_owner_b", "乙暂停商家", "q2", Set.of("GENERAL"), Map.of(),
                    "SUSPENDED", "frozen", "payee_b", false, SellerType.MERCHANT), -1L);
            tx.save(new Merchant(
                    "mer_c", 0, "u_owner_c", "丙工厂主体", "q3", Set.of("GENERAL"), Map.of(),
                    "ACTIVE", "", "payee_c", false, SellerType.FACTORY), -1L);

            tx.save(offerA, -1L);
            tx.save(lotReviewA, -1L);
            tx.save(lotExpB, -1L);
            tx.save(lotExpC, -1L);
            tx.save(new InventoryItem("off_a", 0, "mer_a", 100, 5, 20, true), -1L);
            tx.save(pendingStockA, -1L);
            tx.save(new InventoryItem("lot_exp_b", 0, "mer_b", 1, 0, 0, false), -1L);
            tx.save(new InventoryItem("lot_exp_c", 0, "mer_c", 1, 0, 0, false), -1L);
            return null;
        });
        return new SeededFixture(uow, enricher, listingWholesaleA, listingReviewA, listingExpB, listingExpC);
    }

    @Test
    void enforcesPermissionTrimmingConditionReviewPresenceExpiryStateAndBatchQueryBudget() {
        var f = seed();
        var allListings = List.of(
                f.wholesaleA(), f.clearanceReviewA(), f.clearanceExpiredPublishedB(),
                f.clearanceExpiredPendingMissingMer());
        var page = new ReadPage(allListings, "cursor_next_1");

        // 1) Platform clearance reviewer (NOT admin, NOT merchant member) in platformScope=true:
        //    fetches InventoryItem ONLY for CLEARANCE rows, hides _inventory, attaches _conditionReviewRequired ONLY
        //    where stock.conditionReviewPending() is true (physically absent elsewhere).
        var reviewerRows = f.uow().readOnly(tx -> {
            var probe = new CountingReadRepo(tx);
            ReadPage out = f.enricher().enrichListings(probe, REVIEWER, page, true);
            assertEquals("cursor_next_1", out.nextCursor());
            assertEquals(5, probe.findAllCalls.size(), "Mixed page must issue exactly 5 batched findAll queries");
            assertEquals(Set.of("lot_rev_a", "lot_exp_b", "lot_exp_c"),
                    Set.copyOf(probe.findAllIds(InventoryItem.class)));
            return toRowsById(out);
        });
        assertRow(reviewerRows.get("off_a"), false, false, "甲旗舰好店", "SELF_OPERATED", true, false, "PUBLISHED");
        assertRow(reviewerRows.get("lot_rev_a"), false, true, "甲旗舰好店", "SELF_OPERATED", true, false, "PUBLISHED");
        assertRow(reviewerRows.get("lot_exp_b"), false, false, "乙暂停商家", "MERCHANT", false, true, "EXPIRED");
        assertRow(reviewerRows.get("lot_exp_c"), false, false, "丙工厂主体", "FACTORY", true, true, "PENDING_REVIEW");

        // Same reviewer in platformScope=false: canReviewCondition=false -> skips InventoryItem query completely!
        var reviewerNonPlatform = f.uow().readOnly(tx -> {
            var probe = new CountingReadRepo(tx);
            ReadPage out = f.enricher().enrichListings(probe, REVIEWER, page, false);
            assertEquals(4, probe.findAllCalls.size(),
                    "Must skip InventoryItem findAll when neither invPerm nor platform review");
            assertFalse(probe.findAllCalls.containsKey(InventoryItem.class));
            return toRowsById(out);
        });
        assertFalse(reviewerNonPlatform.get("lot_rev_a").containsKey("_conditionReviewRequired"));

        // 2) Merchant staff with MERCHANT_INVENTORY_READ on mer_a only: sees _inventory ONLY on mer_a rows.
        var staffRows = f.uow().readOnly(tx -> {
            var probe = new CountingReadRepo(tx);
            ReadPage out = f.enricher().enrichListings(probe, STAFF_A_INV, page, false);
            assertEquals(5, probe.findAllCalls.size());
            assertEquals(Set.of("off_a", "lot_rev_a"), Set.copyOf(probe.findAllIds(InventoryItem.class)));
            return toRowsById(out);
        });
        assertNotNull(staffRows.get("off_a").get("_inventory"));
        assertNotNull(staffRows.get("lot_rev_a").get("_inventory"));
        assertTrue(staffRows.get("lot_exp_b").containsKey("_inventory"));
        assertNull(staffRows.get("lot_exp_b").get("_inventory"));
        assertFalse(staffRows.get("lot_rev_a").containsKey("_conditionReviewRequired"));

        // 3) Platform ADMIN sees _inventory across all merchants (even without merchant membership) and short-circuits
        //    hasMerchantAny for a missing merchant (merchant == null -> _merchantName="", _sellerType=null, active=false);
        //    does NOT get _conditionReviewRequired unless also holding PLATFORM_CLEARANCE_REVIEW.
        var orphanListing = new Listing("lot_orphan", 0, "mer_missing", "CLEARANCE", "lot_orphan", 1, "PUBLISHED", "",
                NOW);
        var adminPage = new ReadPage(
                List.of(f.wholesaleA(), f.clearanceReviewA(), f.clearanceExpiredPublishedB(), orphanListing), null);
        var adminRows = f.uow().readOnly(tx -> {
            var probe = new CountingReadRepo(tx);
            ReadPage out = f.enricher().enrichListings(probe, ADMIN, adminPage, true);
            assertEquals(5, probe.findAllCalls.size());
            assertEquals(4, probe.findAllIds(InventoryItem.class).size());
            return toRowsById(out);
        });
        assertNotNull(adminRows.get("off_a").get("_inventory"));
        assertNotNull(adminRows.get("lot_exp_b").get("_inventory"));
        assertFalse(adminRows.get("lot_rev_a").containsKey("_conditionReviewRequired"));
        assertEquals("", adminRows.get("lot_orphan").get("_merchantName"));
        assertTrue(adminRows.get("lot_orphan").containsKey("_sellerType"));
        assertNull(adminRows.get("lot_orphan").get("_sellerType"));
        assertEquals(Boolean.FALSE, adminRows.get("lot_orphan").get("_merchantActive"));
        assertEquals(Boolean.FALSE, adminRows.get("lot_orphan").get("_expired"));
        assertEquals("PUBLISHED", adminRows.get("lot_orphan").get("_effectiveState"));

        // 4) Wholesale-only page for plain buyer skips ClearanceLot & InventoryItem findAll (only 3 batched queries).
        f.uow().readOnly(tx -> {
            var probe = new CountingReadRepo(tx);
            ReadPage out = f.enricher().enrichListings(probe, BUYER, new ReadPage(List.of(f.wholesaleA()), null),
                    false);
            assertEquals(3, probe.findAllCalls.size());
            assertTrue(probe.findAllCalls.containsKey(WholesaleOffer.class));
            assertTrue(probe.findAllCalls.containsKey(Merchant.class));
            assertTrue(probe.findAllCalls.containsKey(Storefront.class));
            assertFalse(probe.findAllCalls.containsKey(ClearanceLot.class));
            assertFalse(probe.findAllCalls.containsKey(InventoryItem.class));
            return out;
        });
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Map<String, Object>> toRowsById(ReadPage page) {
        var map = new LinkedHashMap<String, Map<String, Object>>();
        for (Object item : page.items()) {
            var row = (Map<String, Object>) item;
            map.put((String) row.get("id"), row);
        }
        return map;
    }

    private static void assertRow(
            Map<String, Object> row,
            boolean expectInventory,
            boolean expectConditionReviewKey,
            String merchantName,
            String sellerType,
            boolean merchantActive,
            boolean expired,
            String effectiveState) {
        assertNotNull(row.get("_detail"));
        assertTrue(row.containsKey("_inventory"));
        if (expectInventory) {
            assertNotNull(row.get("_inventory"));
        } else {
            assertNull(row.get("_inventory"));
        }
        assertEquals(expectConditionReviewKey, row.containsKey("_conditionReviewRequired"));
        if (expectConditionReviewKey) {
            assertEquals(Boolean.TRUE, row.get("_conditionReviewRequired"));
        }
        assertEquals(merchantName, row.get("_merchantName"));
        assertTrue(row.containsKey("_sellerType"));
        assertEquals(sellerType, row.get("_sellerType"));
        assertEquals(merchantActive, row.get("_merchantActive"));
        assertEquals(expired, row.get("_expired"));
        assertEquals(effectiveState, row.get("_effectiveState"));
    }

    private static final class CountingReadRepo implements ReadRepository {
        private final ReadRepository delegate;
        final Map<Class<?>, List<String>> findAllCalls = new LinkedHashMap<>();

        CountingReadRepo(ReadRepository delegate) {
            this.delegate = delegate;
        }

        List<String> findAllIds(Class<?> type) {
            return findAllCalls.getOrDefault(type, List.of());
        }

        @Override
        public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
            return delegate.find(type, id);
        }

        @Override
        public <T extends Aggregate> Map<String, T> findAll(Class<T> type, Collection<String> ids) {
            findAllCalls.computeIfAbsent(type, ignored -> new ArrayList<>()).addAll(ids);
            return delegate.findAll(type, ids);
        }

        @Override
        public <T extends Aggregate> List<T> query(Class<T> type, Repository.Query query) {
            return delegate.query(type, query);
        }

        @Override
        public <T extends Aggregate> NewestPage<T> queryNewestPage(Class<T> type, Repository.Query query) {
            return delegate.queryNewestPage(type, query);
        }

        @Override
        public <T extends Aggregate> Map<String, Long> countByMerchant(
                Class<T> type, Set<String> merchantIds, String state) {
            return delegate.countByMerchant(type, merchantIds, state);
        }
    }
}
