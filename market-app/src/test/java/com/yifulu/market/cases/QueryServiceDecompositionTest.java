package com.yifulu.market.cases;

import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Unit and in-memory parity tests for decomposed query collaborators:
 * ResourceMaskingPolicy, ResourceListEnricher, CatalogDetailHydrator, CartViewProjector,
 * and end-to-end ResourceQueryService / CatalogQueryService behavior.
 */
class QueryServiceDecompositionTest {
    private static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);

    private static final Actor BUYER = new Actor("user_buyer");
    private static final Actor SELLER = new Actor("user_seller");
    private static final Actor PLATFORM_OPS = new Actor("user_ops");
    private static final Actor PLATFORM_PAY_ONLY = new Actor("user_pay");
    private static final Actor PLATFORM_RECON = new Actor("user_recon");
    private static final Actor PLATFORM_ADMIN = new Actor("user_admin");
    private static final Actor SUPPLIER_USER = new Actor("user_supplier");

    private static void insert(Repository tx, Aggregate aggregate) {
        tx.save(aggregate, -1L);
    }

    private static CaseSupport newSupport(MemoryUnitOfWork uow) {
        return new CaseSupport(
                uow,
                new RecordJsonCodec(),
                new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                FIXED_CLOCK,
                Settings.local());
    }

    private static void seedUsersAndRoles(MemoryUnitOfWork uow, String merchantId) {
        uow.transact(tx -> {
            insert(tx, new UserAccount(BUYER.userId(), 0, "buyer_login", "h", "", Set.of(), true));
            insert(tx, new UserAccount(SELLER.userId(), 0, "seller_login", "h", "", Set.of(), true));
            insert(tx, new UserAccount(PLATFORM_OPS.userId(), 0, "ops_login", "h", "", Set.of(), true));
            insert(tx, new UserAccount(PLATFORM_PAY_ONLY.userId(), 0, "pay_login", "h", "", Set.of(), true));
            insert(tx, new UserAccount(PLATFORM_RECON.userId(), 0, "recon_login", "h", "", Set.of(), true));
            insert(tx, new UserAccount(PLATFORM_ADMIN.userId(), 0, "admin_login", "h", "", Set.of(), true));
            insert(tx, new UserAccount(SUPPLIER_USER.userId(), 0, "supplier_login", "h", "", Set.of(), true));

            insert(tx, new RoleDefinition(
                    "role_merchant_order",
                    0,
                    "MERCHANT",
                    merchantId,
                    "MERCHANT_ORDER_READER",
                    "Merchant Order Reader",
                    Set.of("merchant.order.read", "merchant.staff.manage"),
                    true));
            insert(tx, new RoleBinding(
                    "rb_seller", 0, SELLER.userId(), "MERCHANT", merchantId, "role_merchant_order", true));

            insert(tx, new RoleDefinition(
                    "role_ops",
                    0,
                    "PLATFORM",
                    "",
                    "PLATFORM_OPS",
                    "Platform Ops",
                    Set.of("platform.order.read", "platform.merchant.review"),
                    true));
            insert(tx, new RoleBinding("rb_ops", 0, PLATFORM_OPS.userId(), "PLATFORM", "", "role_ops", true));

            insert(tx, new RoleDefinition(
                    "role_pay",
                    0,
                    "PLATFORM",
                    "",
                    "PLATFORM_PAY",
                    "Platform Pay",
                    Set.of("platform.payment.verify"),
                    true));
            insert(tx, new RoleBinding("rb_pay", 0, PLATFORM_PAY_ONLY.userId(), "PLATFORM", "", "role_pay", true));

            insert(tx, new RoleDefinition(
                    "role_recon",
                    0,
                    "PLATFORM",
                    "",
                    "PLATFORM_RECON",
                    "Platform Recon",
                    Set.of("platform.payment.verify", "platform.reconciliation.read"),
                    true));
            insert(tx, new RoleBinding("rb_recon", 0, PLATFORM_RECON.userId(), "PLATFORM", "", "role_recon", true));

            insert(tx, new RoleDefinition(
                    "role_admin",
                    0,
                    "PLATFORM",
                    "",
                    "ADMIN",
                    "Admin",
                    Set.of("platform.order.read", "platform.reconciliation.read", "platform.role.manage"),
                    true));
            insert(tx, new RoleBinding("rb_admin", 0, PLATFORM_ADMIN.userId(), "PLATFORM", "", "role_admin", true));
            return null;
        });
    }

    private static TradeOrder sampleDropshipOrder(String orderId, String merchantId, String supplierId) {
        var line = new OrderLine(
                "line_1",
                "lst_1",
                "stk_1",
                0L,
                "批发代发五金件",
                10,
                25000L,
                "TIER_1",
                "{\"title\":\"批发代发五金件\"}",
                "",
                FulfillmentMode.SUPPLIER_DROPSHIP,
                supplierId,
                "SUP-SKU-01",
                18000L);
        var delivery = new Delivery(
                DeliveryMethod.SHIP,
                "张三",
                "13812345678",
                "浙江省杭州市余杭区测试路88号",
                "",
                "",
                "",
                "");
        var emptyBudget = new RefundBudget(
                Map.of(), Map.of(), Map.of(), Map.of(), 0L, 0L, Map.of(), Map.of(), Map.of());
        return new TradeOrder(
                orderId,
                0L,
                BUYER.userId(),
                merchantId,
                "WHOLESALE",
                List.of(line),
                25000L,
                1000L,
                26000L,
                delivery,
                "payee_m1",
                "ACTIVE",
                "PAID",
                Map.of(),
                Map.of(),
                emptyBudget,
                NOW,
                NOW.plusSeconds(3600),
                SellerType.MERCHANT.name());
    }

    private static FulfillmentDispatch sampleDispatch(
            String dispatchId, String merchantId, String orderId, String supplierId) {
        var dispatchLine = new FulfillmentDispatch.DispatchLine(
                "line_1", "lst_1", "批发代发五金件", "SUP-SKU-01", 10, 18000L);
        return new FulfillmentDispatch(
                dispatchId,
                0L,
                merchantId,
                orderId,
                supplierId,
                "WHOLESALE",
                List.of(dispatchLine),
                "张三",
                "13812345678",
                "浙江省杭州市余杭区测试路88号",
                Map.of(),
                "PENDING",
                NOW,
                Map.of());
    }

    @Test
    void resourceMaskingPolicyEnforcesOrderPiiAndSupplierCostAndDispatchRedaction() {
        var uow = new MemoryUnitOfWork();
        String merchantId = "m_mask";
        String supplierId = "sup_mask";
        seedUsersAndRoles(uow, merchantId);
        uow.transact(tx -> {
            insert(tx, new Merchant(
                    merchantId,
                    0,
                    SELLER.userId(),
                    "脱敏测试商行",
                    "qual_mask",
                    Set.of("GENERAL"),
                    Map.of(),
                    "ACTIVE",
                    "ok",
                    "payee_mask",
                    false,
                    SellerType.MERCHANT));
            return null;
        });

        var support = newSupport(uow);
        var policy = new ResourceMaskingPolicy(support);
        var order = sampleDropshipOrder("ord_1", merchantId, supplierId);
        var dispatch = sampleDispatch("disp_1", merchantId, order.id(), supplierId);

        uow.readOnly(tx -> {
            // 1) Buyer reading own order: restrictedOrder path hides supplierCostCents, preserves buyer delivery PII
            var buyerView = (TradeOrder) policy.projectOrderResource(
                    tx, BUYER, order, Function.identity(), policy::maskOrderSupplierCost);
            assertEquals("张三", buyerView.delivery().receiver());
            assertEquals("13812345678", buyerView.delivery().phone());
            assertEquals("浙江省杭州市余杭区测试路88号", buyerView.delivery().address());
            assertEquals(supplierId, buyerView.lines().get(0).supplierId());
            assertNull(buyerView.lines().get(0).supplierCostCents());

            // 2) Merchant reader: sees raw unmasked order including supplierCostCents
            var merchantView = (TradeOrder) policy.projectOrderResource(
                    tx, SELLER, order, Function.identity(), policy::maskOrderSupplierCost);
            assertEquals(18000L, merchantView.lines().get(0).supplierCostCents());
            assertEquals("13812345678", merchantView.delivery().phone());

            // 3) Platform ops (platform.order.read without ADMIN/reconciliation):
            //    keeps receiver/address and dropship supplierId, masks phone and strips supplierCostCents
            var opsView = (TradeOrder) policy.projectOrderResource(
                    tx, PLATFORM_OPS, order, Function.identity(), policy::maskOrderSupplierCost);
            assertEquals("张三", opsView.delivery().receiver());
            assertEquals("138****5678", opsView.delivery().phone());
            assertEquals("浙江省杭州市余杭区测试路88号", opsView.delivery().address());
            assertEquals(supplierId, opsView.lines().get(0).supplierId());
            assertNull(opsView.lines().get(0).supplierCostCents());

            // 4) Platform payment verifier ONLY (no order.read, no reconciliation.read):
            //    masks receiver/phone/address AND redacts supplierId/supplierSkuCode/supplierCostCents
            var payOnlyView = (TradeOrder) policy.projectOrderResource(
                    tx, PLATFORM_PAY_ONLY, order, Function.identity(), policy::maskOrderSupplierCost);
            assertEquals("***", payOnlyView.delivery().receiver());
            assertEquals("138****5678", payOnlyView.delivery().phone());
            assertEquals("***", payOnlyView.delivery().address());
            assertEquals("***", payOnlyView.lines().get(0).supplierId());
            assertEquals("", payOnlyView.lines().get(0).supplierSkuCode());
            assertNull(payOnlyView.lines().get(0).supplierCostCents());

            // 5) Platform reconciler (reconciliation.read without order.read):
            //    masks receiver/phone/address, preserves supplierCostCents and supplierId
            var reconView = (TradeOrder) policy.projectOrderResource(
                    tx, PLATFORM_RECON, order, Function.identity(), policy::maskOrderSupplierCost);
            assertEquals("***", reconView.delivery().receiver());
            assertEquals("138****5678", reconView.delivery().phone());
            assertEquals("***", reconView.delivery().address());
            assertEquals(supplierId, reconView.lines().get(0).supplierId());
            assertEquals(18000L, reconView.lines().get(0).supplierCostCents());

            // 6) Dispatch supplier view redaction
            var supplierDispatch = policy.projectDispatchResource(tx, SUPPLIER_USER, dispatch);
            assertNull(supplierDispatch.lines().get(0).supplierCostCents());
            assertEquals("13812345678", supplierDispatch.phone());

            var opsDispatch = policy.projectDispatchResource(tx, PLATFORM_OPS, dispatch);
            assertNull(opsDispatch.lines().get(0).supplierCostCents());

            var merchantDispatch = policy.projectDispatchResource(tx, SELLER, dispatch);
            assertEquals(18000L, merchantDispatch.lines().get(0).supplierCostCents());

            var reconDispatch = policy.projectDispatchResource(tx, PLATFORM_RECON, dispatch);
            assertEquals(18000L, reconDispatch.lines().get(0).supplierCostCents());
            return null;
        });

        // 7) Phone edge cases & no-cost short-circuit
        assertEquals("***", ResourceMaskingPolicy.maskPhone(null));
        assertEquals("***", ResourceMaskingPolicy.maskPhone("1234567"));
        assertEquals("138****5678", ResourceMaskingPolicy.maskPhone("13812345678"));
        var noCostOrder = policy.maskOrderSupplierCost(order);
        assertSame(noCostOrder, policy.maskOrderSupplierCost(noCostOrder));
    }

    @Test
    @SuppressWarnings("unchecked")
    void catalogDetailHydratorHydratesSiblingsCachesPageFactsAndRejectsDisabledCounterexamples() {
        var uow = new MemoryUnitOfWork();
        String merchantId = "m_cat";
        String activeSupplierId = "sup_active";
        String disabledSupplierId = "sup_disabled";
        String spuId = "spu_bolts";

        uow.transact(tx -> {
            insert(tx, new Merchant(
                    merchantId,
                    0,
                    SELLER.userId(),
                    "测试五金有限公司",
                    "qual_1",
                    Set.of("GENERAL"),
                    Map.of(),
                    "ACTIVE",
                    "ok",
                    "payee_cat",
                    false,
                    SellerType.FACTORY));
            insert(tx, new Storefront(
                    merchantId, 0, SELLER.userId(), merchantId, "五金源头工厂店", "", "直供", "400-111-2222", "宁波仓", NOW));
            insert(tx, new PickupPoint(
                    "pp_on", 0, merchantId, "一号自提点", "宁波一号门", "13800001111", "09:00-18:00", true, NOW));
            insert(tx, new PickupPoint(
                    "pp_off", 0, merchantId, "停用自提点", "宁波二号门", "13800002222", "09:00-18:00", false, NOW));
            insert(tx, new Supplier(
                    activeSupplierId, 0, merchantId, "活跃供应商", "李四", "13900001111", "ACTIVE", Set.of(), "", "", ""));
            insert(tx, new Supplier(
                    disabledSupplierId,
                    0,
                    merchantId,
                    "停用供应商",
                    "王五",
                    "13900002222",
                    "DISABLED",
                    Set.of(),
                    "",
                    "",
                    ""));

            // Published sibling B (skuCode sorts after A)
            var offerB = new WholesaleOffer(
                    "off_b",
                    0,
                    merchantId,
                    spuId,
                    "SKU-B",
                    "螺栓 M10",
                    "GENERAL",
                    "件",
                    5,
                    5,
                    List.of(new WholesaleOffer.Tier(1, 1200), new WholesaleOffer.Tier(20, 1000)),
                    "",
                    Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP),
                    800,
                    "desc",
                    List.of("img_1"),
                    Map.of("规格", "M10"),
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    "",
                    null);
            insert(tx, offerB);
            insert(tx, new InventoryItem("off_b", 0, merchantId, 40, 0, 0, true, 0));
            insert(tx, new Listing("off_b", 0, merchantId, "WHOLESALE", "off_b", 0, "PUBLISHED", "ok", NOW));

            // Published sibling A (dropship from active supplier, skuCode sorts first)
            var offerA = new WholesaleOffer(
                    "off_a",
                    0,
                    merchantId,
                    spuId,
                    "SKU-A",
                    "螺栓 M8",
                    "GENERAL",
                    "件",
                    5,
                    5,
                    List.of(new WholesaleOffer.Tier(1, 900)),
                    "",
                    Set.of(DeliveryMethod.SHIP),
                    500,
                    "desc",
                    List.of("img_1"),
                    Map.of("规格", "M8"),
                    FulfillmentMode.SUPPLIER_DROPSHIP,
                    activeSupplierId,
                    "SUP-A",
                    700L);
            insert(tx, offerA);
            insert(tx, new InventoryItem("off_a", 0, merchantId, 30, 0, 0, true, 0));
            insert(tx, new Listing("off_a", 0, merchantId, "WHOLESALE", "off_a", 0, "PUBLISHED", "ok", NOW));

            // Counterexample 1: published listing whose dropship supplier is DISABLED
            var offerDisabledSup = new WholesaleOffer(
                    "off_sup_disabled",
                    0,
                    merchantId,
                    spuId,
                    "SKU-C",
                    "螺栓 停用供应商",
                    "GENERAL",
                    "件",
                    1,
                    1,
                    List.of(new WholesaleOffer.Tier(1, 800)),
                    "",
                    Set.of(DeliveryMethod.SHIP),
                    0,
                    "desc",
                    List.of("img_1"),
                    Map.of("规格", "M12"),
                    FulfillmentMode.SUPPLIER_DROPSHIP,
                    disabledSupplierId,
                    "SUP-C",
                    500L);
            insert(tx, offerDisabledSup);
            insert(tx, new InventoryItem("off_sup_disabled", 0, merchantId, 10, 0, 0, true, 0));
            insert(tx, new Listing(
                    "off_sup_disabled", 0, merchantId, "WHOLESALE", "off_sup_disabled", 0, "PUBLISHED", "ok", NOW));

            // Counterexample 2: suspended listing
            var offerSuspended = new WholesaleOffer(
                    "off_suspended",
                    0,
                    merchantId,
                    spuId,
                    "SKU-D",
                    "螺栓 已下架",
                    "GENERAL",
                    "件",
                    1,
                    1,
                    List.of(new WholesaleOffer.Tier(1, 800)),
                    "",
                    Set.of(DeliveryMethod.SHIP),
                    0,
                    "desc",
                    List.of("img_1"),
                    Map.of("规格", "M14"),
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    "",
                    null);
            insert(tx, offerSuspended);
            insert(tx, new InventoryItem("off_suspended", 0, merchantId, 10, 0, 0, true, 0));
            insert(tx, new Listing(
                    "off_suspended", 0, merchantId, "WHOLESALE", "off_suspended", 0, "SUSPENDED", "paused", NOW));
            return null;
        });

        var hydrator = new CatalogDetailHydrator(newSupport(uow));
        var detail = uow.readCatalog(tx -> hydrator.hydrateDetail(tx, "off_b"));
        assertEquals("五金源头工厂店", detail.get("merchantName"));
        assertEquals("FACTORY", detail.get("sellerType"));
        var pickupPoints = (List<Map<String, Object>>) detail.get("pickupPoints");
        assertEquals(1, pickupPoints.size());
        assertEquals("pp_on", pickupPoints.get(0).get("id"));

        var siblings = (List<Map<String, Object>>) detail.get("siblingSkus");
        assertEquals(2, siblings.size(), "disabled-supplier and suspended siblings must be excluded");
        assertEquals("SKU-A", siblings.get(0).get("skuCode"));
        assertEquals("SKU-B", siblings.get(1).get("skuCode"));

        // Counterexamples
        var disabledSupEx = assertThrows(
                BusinessException.class, () -> uow.readCatalog(tx -> hydrator.hydrateDetail(tx, "off_sup_disabled")));
        assertEquals("NOT_FOUND", disabledSupEx.code());

        var suspendedEx = assertThrows(
                BusinessException.class, () -> uow.readCatalog(tx -> hydrator.hydrateDetail(tx, "off_suspended")));
        assertEquals("LISTING_NOT_PUBLISHED", suspendedEx.code());

        // PageFacts caching verification: repeated Merchant finds hit underlying repo only once
        var merchantFinds = new AtomicInteger();
        var listingFinds = new AtomicInteger();
        uow.readOnly(tx -> {
            var countingSource = new ReadRepository() {
                @Override
                public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
                    if (type == Merchant.class) {
                        merchantFinds.incrementAndGet();
                    } else if (type == Listing.class) {
                        listingFinds.incrementAndGet();
                    }
                    return tx.find(type, id);
                }

                @Override
                public <T extends Aggregate> List<T> query(Class<T> type, Repository.Query query) {
                    return tx.query(type, query);
                }
            };
            var pageFacts = hydrator.newPageFacts(countingSource);
            assertTrue(pageFacts.find(Merchant.class, merchantId).isPresent());
            assertTrue(pageFacts.find(Merchant.class, merchantId).isPresent());
            assertTrue(pageFacts.find(Listing.class, "off_a").isPresent());
            assertTrue(pageFacts.find(Listing.class, "off_a").isPresent());
            return null;
        });
        assertEquals(1, merchantFinds.get(), "PageFacts must cache Merchant lookup inside the batch");
        assertEquals(2, listingFinds.get(), "PageFacts must not cache non-shared Listing lookups");
    }

    @Test
    @SuppressWarnings("unchecked")
    void cartViewProjectorHandlesMixedBatchWaiverTiersAndDisabledMissingCounterexamples() {
        var uow = new MemoryUnitOfWork();
        String activeMerchantId = "m_cart_active";
        String suspendedMerchantId = "m_cart_suspended";
        String mixOkId = "mix_ok";
        String mixConflictId = "mix_conflict";
        String disabledSupplierId = "sup_cart_off";

        uow.transact(tx -> {
            insert(tx, new Merchant(
                    activeMerchantId,
                    0,
                    SELLER.userId(),
                    "活跃批发商",
                    "q1",
                    Set.of("GENERAL"),
                    Map.of(),
                    "ACTIVE",
                    "ok",
                    "payee_1",
                    false,
                    SellerType.MERCHANT));
            insert(tx, new Storefront(
                    activeMerchantId, 0, SELLER.userId(), activeMerchantId, "优选批发馆", "", "", "", "", NOW));
            insert(tx, new Merchant(
                    suspendedMerchantId,
                    0,
                    SELLER.userId(),
                    "停用批发商",
                    "q2",
                    Set.of("GENERAL"),
                    Map.of(),
                    "SUSPENDED",
                    "suspended",
                    "payee_2",
                    false,
                    SellerType.MERCHANT));
            insert(tx, new Supplier(
                    disabledSupplierId,
                    0,
                    activeMerchantId,
                    "停用代发厂",
                    "",
                    "",
                    "DISABLED",
                    Set.of(),
                    "",
                    "",
                    ""));

            insert(tx, new MixedBatchPolicy(mixOkId, 0, activeMerchantId, "QUANTITY", 10, true, "件", true));
            insert(tx, new MixedBatchPolicy(mixConflictId, 0, activeMerchantId, "QUANTITY", 5, true, "件", true));

            // Two mixed-batch SKUs (individual minOrderQty=10, step=1; selected 6 + 5 = 11 -> waives individual minimum)
            // Update sku_mix_1 from v0 to v1 so seenVersion=0 triggers versionChanged=true
            insert(tx, new WholesaleOffer(
                    "sku_mix_1",
                    0,
                    activeMerchantId,
                    "spu_m",
                    "M1",
                    "混批商品一",
                    "GENERAL",
                    "件",
                    10,
                    1,
                    List.of(new WholesaleOffer.Tier(1, 1000), new WholesaleOffer.Tier(5, 800)),
                    mixOkId,
                    Set.of(DeliveryMethod.SHIP),
                    0,
                    "desc",
                    List.of("img_1"),
                    Map.of(),
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    "",
                    null));
            tx.save(new WholesaleOffer(
                    "sku_mix_1",
                    1,
                    activeMerchantId,
                    "spu_m",
                    "M1",
                    "混批商品一",
                    "GENERAL",
                    "件",
                    10,
                    1,
                    List.of(new WholesaleOffer.Tier(1, 1000), new WholesaleOffer.Tier(5, 800)),
                    mixOkId,
                    Set.of(DeliveryMethod.SHIP),
                    0,
                    "desc",
                    List.of("img_1"),
                    Map.of(),
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    "",
                    null), 0L);
            insert(tx, new InventoryItem("sku_mix_1", 0, activeMerchantId, 50, 0, 0, true, 0));
            insert(tx, new Listing(
                    "sku_mix_1", 0, activeMerchantId, "WHOLESALE", "sku_mix_1", 1, "PUBLISHED", "ok", NOW));

            insert(tx, new WholesaleOffer(
                    "sku_mix_2",
                    0,
                    activeMerchantId,
                    "spu_m",
                    "M2",
                    "混批商品二",
                    "GENERAL",
                    "件",
                    10,
                    1,
                    List.of(new WholesaleOffer.Tier(1, 1200)),
                    mixOkId,
                    Set.of(DeliveryMethod.SHIP),
                    0,
                    "desc",
                    List.of("img_1"),
                    Map.of(),
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    "",
                    null));
            insert(tx, new InventoryItem("sku_mix_2", 0, activeMerchantId, 50, 0, 0, true, 0));
            insert(tx, new Listing(
                    "sku_mix_2", 0, activeMerchantId, "WHOLESALE", "sku_mix_2", 0, "PUBLISHED", "ok", NOW));

            // Counterexample A: unit conflict in mixed group (箱 vs 件)
            insert(tx, new WholesaleOffer(
                    "sku_unit_conflict",
                    0,
                    activeMerchantId,
                    "spu_c",
                    "C1",
                    "单位冲突品",
                    "GENERAL",
                    "箱",
                    1,
                    1,
                    List.of(new WholesaleOffer.Tier(1, 500)),
                    mixConflictId,
                    Set.of(DeliveryMethod.SHIP),
                    0,
                    "desc",
                    List.of("img_1"),
                    Map.of(),
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    "",
                    null));
            insert(tx, new InventoryItem("sku_unit_conflict", 0, activeMerchantId, 20, 0, 0, true, 0));
            insert(tx, new Listing(
                    "sku_unit_conflict", 0, activeMerchantId, "WHOLESALE", "sku_unit_conflict", 0, "PUBLISHED", "ok",
                    NOW));

            // Counterexample B: disabled dropship supplier
            insert(tx, new WholesaleOffer(
                    "sku_sup_off",
                    0,
                    activeMerchantId,
                    "spu_s",
                    "S1",
                    "停用代发品",
                    "GENERAL",
                    "件",
                    1,
                    1,
                    List.of(new WholesaleOffer.Tier(1, 600)),
                    "",
                    Set.of(DeliveryMethod.SHIP),
                    0,
                    "desc",
                    List.of("img_1"),
                    Map.of(),
                    FulfillmentMode.SUPPLIER_DROPSHIP,
                    disabledSupplierId,
                    "DS-1",
                    400L));
            insert(tx, new InventoryItem("sku_sup_off", 0, activeMerchantId, 20, 0, 0, true, 0));
            insert(tx, new Listing(
                    "sku_sup_off", 0, activeMerchantId, "WHOLESALE", "sku_sup_off", 0, "PUBLISHED", "ok", NOW));

            // Counterexample C: inactive merchant line
            insert(tx, new WholesaleOffer(
                    "sku_inactive_m",
                    0,
                    suspendedMerchantId,
                    "spu_i",
                    "I1",
                    "停用商家品",
                    "GENERAL",
                    "件",
                    1,
                    1,
                    List.of(new WholesaleOffer.Tier(1, 700)),
                    "",
                    Set.of(DeliveryMethod.SHIP),
                    0,
                    "desc",
                    List.of("img_1"),
                    Map.of(),
                    FulfillmentMode.COMPANY_WAREHOUSE,
                    "",
                    "",
                    null));
            insert(tx, new InventoryItem("sku_inactive_m", 0, suspendedMerchantId, 10, 0, 0, true, 0));
            insert(tx, new Listing(
                    "sku_inactive_m", 0, suspendedMerchantId, "WHOLESALE", "sku_inactive_m", 0, "PUBLISHED", "ok",
                    NOW));
            return null;
        });

        var projector = new CartViewProjector(newSupport(uow));

        // Happy path: 2 selected mixed-batch lines meet threshold -> waived minimum + tier pricing + versionChanged
        var happyCart = new Cart(
                BUYER.userId(),
                0,
                BUYER.userId(),
                List.of(
                        new Cart.Item("sku_mix_1", activeMerchantId, 6, 0L, true),
                        new Cart.Item("sku_mix_2", activeMerchantId, 5, 0L, true)));
        var happyView = uow.readOnly(tx -> projector.project(tx, happyCart));
        var happyGroups = (List<Map<String, Object>>) happyView.get("merchantGroups");
        assertEquals(1, happyGroups.size());
        var happyGroup = happyGroups.get(0);
        assertEquals("优选批发馆", happyGroup.get("merchantName"));
        assertEquals(true, happyGroup.get("canCheckout"));
        assertEquals(2, happyGroup.get("selectedCount"));
        assertEquals(6L * 800L + 5L * 1200L, happyGroup.get("selectedGoodsCents"));
        var progressList = (List<Map<String, Object>>) happyGroup.get("mixedProgress");
        assertEquals(1, progressList.size());
        assertEquals(true, progressList.get(0).get("satisfied"));
        assertEquals(true, progressList.get(0).get("skuMinimumWaived"));
        assertEquals(0L, progressList.get(0).get("shortfall"));
        var happyLines = (List<Map<String, Object>>) happyGroup.get("lines");
        assertEquals("OK", happyLines.get(0).get("statusCode"));
        assertEquals(5, happyLines.get(0).get("matchedTierThreshold"));
        assertEquals(800L, happyLines.get(0).get("unitPriceCents"));
        assertEquals(true, happyLines.get(0).get("versionChanged"));

        // Counterexample path: missing listing, unit conflict, disabled supplier, suspended merchant
        var edgeCart = new Cart(
                BUYER.userId(),
                0,
                BUYER.userId(),
                List.of(
                        new Cart.Item("missing_listing", activeMerchantId, 2, 0L, true),
                        new Cart.Item("sku_unit_conflict", activeMerchantId, 6, 0L, true),
                        new Cart.Item("sku_sup_off", activeMerchantId, 2, 0L, true),
                        new Cart.Item("sku_inactive_m", suspendedMerchantId, 2, 0L, true)));
        var edgeView = uow.readOnly(tx -> projector.project(tx, edgeCart));
        var edgeGroups = (List<Map<String, Object>>) edgeView.get("merchantGroups");
        assertEquals(2, edgeGroups.size());

        var activeEdgeGroup = edgeGroups.get(0);
        assertEquals(false, activeEdgeGroup.get("canCheckout"));
        var activeEdgeLines = (List<Map<String, Object>>) activeEdgeGroup.get("lines");
        assertEquals("已失效商品", activeEdgeLines.get(0).get("title"));
        assertEquals("UNPUBLISHED", activeEdgeLines.get(0).get("statusCode"));
        assertEquals(false, activeEdgeLines.get(0).get("purchasable"));

        assertEquals("MIXED_THRESHOLD_NOT_MET", activeEdgeLines.get(1).get("statusCode"));
        var conflictProgress = (List<Map<String, Object>>) activeEdgeGroup.get("mixedProgress");
        assertEquals(true, conflictProgress.get(0).get("unitConflict"));
        assertEquals(false, conflictProgress.get(0).get("satisfied"));

        assertEquals("SUPPLIER_DISABLED", activeEdgeLines.get(2).get("statusCode"));
        assertEquals(false, activeEdgeLines.get(2).get("purchasable"));

        var suspendedGroup = edgeGroups.get(1);
        assertEquals(false, suspendedGroup.get("merchantActive"));
        assertEquals(false, suspendedGroup.get("canCheckout"));
        var suspendedLines = (List<Map<String, Object>>) suspendedGroup.get("lines");
        assertEquals("MERCHANT_INACTIVE", suspendedLines.get(0).get("statusCode"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void queryServicesPreserveEndToEndParityAndBatchedRoleBindingEnrichment() {
        var userPointFinds = new AtomicInteger();
        var userBatchFinds = new AtomicInteger();
        var countingUow = new MemoryUnitOfWork() {
            @Override
            public synchronized <T> T readOnly(Function<ReadRepository, T> work) {
                return super.readOnly(delegate -> work.apply(new ReadRepository() {
                    @Override
                    public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                        if (type == UserAccount.class) {
                            userPointFinds.incrementAndGet();
                        }
                        return delegate.find(type, id);
                    }

                    @Override
                    public <A extends Aggregate> Map<String, A> findAll(Class<A> type, Collection<String> ids) {
                        if (type == UserAccount.class) {
                            userBatchFinds.incrementAndGet();
                        }
                        return delegate.findAll(type, ids);
                    }

                    @Override
                    public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query query) {
                        return delegate.query(type, query);
                    }
                }));
            }
        };

        String merchantId = "m_e2e";
        String supplierId = "sup_e2e";
        seedUsersAndRoles(countingUow, merchantId);

        countingUow.transact(tx -> {
            insert(tx, new UserAccount("user_disabled", 0, "disabled_staff", "h", "", Set.of(), false));
            insert(tx, new UserAccount("user_deleted", 0, "deleted_999", "h", "", Set.of(), false));
            insert(tx, new RoleBinding(
                    "rb_disabled_staff", 0, "user_disabled", "MERCHANT", merchantId, "role_merchant_order", true));
            insert(tx, new RoleBinding(
                    "rb_deleted_staff", 0, "user_deleted", "MERCHANT", merchantId, "role_merchant_order", true));
            insert(tx, new RoleBinding(
                    "rb_orphan_staff", 0, "user_missing", "MERCHANT", merchantId, "role_merchant_order", true));

            insert(tx, new Merchant(
                    merchantId,
                    0,
                    SELLER.userId(),
                    "端到端测试商行",
                    "q_e2e",
                    Set.of("GENERAL"),
                    Map.of(),
                    "ACTIVE",
                    "ok",
                    "payee_e2e",
                    false,
                    SellerType.MERCHANT));
            insert(tx, new Storefront(
                    merchantId, 0, SELLER.userId(), merchantId, "端到端展示店铺", "", "主营五金", "400-888-0000", "杭州仓", NOW));
            insert(tx, new Supplier(
                    supplierId,
                    0,
                    merchantId,
                    "直发供应商",
                    "赵六",
                    "13700001111",
                    "ACTIVE",
                    Set.of(SUPPLIER_USER.userId()),
                    "",
                    "",
                    ""));

            var order = sampleDropshipOrder("ord_e2e", merchantId, supplierId);
            insert(tx, order);
            insert(tx, sampleDispatch("disp_e2e", merchantId, order.id(), supplierId));

            var offer = new WholesaleOffer(
                    "off_e2e",
                    0,
                    merchantId,
                    "spu_e2e",
                    "SKU-E2E",
                    "端到端批发商品",
                    "GENERAL",
                    "件",
                    2,
                    2,
                    List.of(new WholesaleOffer.Tier(1, 1500)),
                    "",
                    Set.of(DeliveryMethod.SHIP),
                    300,
                    "desc",
                    List.of("img_1"),
                    Map.of(),
                    FulfillmentMode.SUPPLIER_DROPSHIP,
                    supplierId,
                    "SUP-E2E",
                    1000L);
            insert(tx, offer);
            insert(tx, new InventoryItem("off_e2e", 0, merchantId, 20, 0, 0, true, 0));
            insert(tx, new Listing("off_e2e", 0, merchantId, "WHOLESALE", "off_e2e", 0, "PUBLISHED", "ok", NOW));
            insert(tx, new Cart(
                    BUYER.userId(),
                    0,
                    BUYER.userId(),
                    List.of(new Cart.Item("off_e2e", merchantId, 4, 0L, true))));
            return null;
        });

        var support = newSupport(countingUow);
        var resourceQuery = new ResourceQueryService(support, new ReadAccessPolicy(support));
        var catalogQuery = new CatalogQueryService(support, countingUow);

        // 1) ResourceQueryService: roleBindings enrichment preserves #145 contract with 1 findAll batch call
        userPointFinds.set(0);
        userBatchFinds.set(0);
        var roleBindingsPage = resourceQuery.list(
                SELLER, "roleBindings", "merchant", merchantId, null, null, null, null, true);
        assertEquals(1, userBatchFinds.get(), "roleBindings enrichment must batch-load users in 1 findAll call");
        var byBindingId = new HashMap<String, Map<String, Object>>();
        for (Object item : roleBindingsPage.items()) {
            var row = (Map<String, Object>) item;
            byBindingId.put((String) row.get("id"), row);
        }
        assertEquals("seller_login", byBindingId.get("rb_seller").get("_ownerLogin"));
        assertEquals("ACTIVE", byBindingId.get("rb_seller").get("_ownerStatus"));
        assertEquals("disabled_staff", byBindingId.get("rb_disabled_staff").get("_ownerLogin"));
        assertEquals("DISABLED", byBindingId.get("rb_disabled_staff").get("_ownerStatus"));
        assertTrue(byBindingId.get("rb_deleted_staff").containsKey("_ownerLogin"));
        assertNull(byBindingId.get("rb_deleted_staff").get("_ownerLogin"));
        assertEquals("DELETED", byBindingId.get("rb_deleted_staff").get("_ownerStatus"));
        assertTrue(byBindingId.get("rb_orphan_staff").containsKey("_ownerLogin"));
        assertNull(byBindingId.get("rb_orphan_staff").get("_ownerLogin"));
        assertNull(byBindingId.get("rb_orphan_staff").get("_ownerStatus"));

        // 2) ResourceQueryService: platform order list masking vs supplier dispatch list cost redaction
        var platformOrders = resourceQuery.list(PLATFORM_OPS, "orders", "platform", null, null, null);
        assertEquals(1, platformOrders.items().size());
        var maskedOrder = (TradeOrder) platformOrders.items().get(0);
        assertEquals("138****5678", maskedOrder.delivery().phone());
        assertNull(maskedOrder.lines().get(0).supplierCostCents());

        var supplierDispatches = resourceQuery.list(
                SUPPLIER_USER, "dispatches", "supplier", null, supplierId, null, null);
        assertEquals(1, supplierDispatches.items().size());
        var supplierDispatch = (FulfillmentDispatch) supplierDispatches.items().get(0);
        assertNull(supplierDispatch.lines().get(0).supplierCostCents());

        // 3) CatalogQueryService: catalog, shop, detail, cartView end-to-end parity
        var shop = catalogQuery.shop(merchantId);
        assertEquals("端到端展示店铺", shop.get("shopName"));
        var catalogPage = catalogQuery.catalog("WHOLESALE", "端到端", merchantId, null);
        assertEquals(1, catalogPage.items().size());
        var detail = catalogQuery.detail("off_e2e");
        assertEquals("端到端展示店铺", detail.get("merchantName"));
        assertEquals(1, ((List<?>) detail.get("siblingSkus")).size());
        var cartView = catalogQuery.cartView(BUYER);
        var merchantGroups = (List<Map<String, Object>>) cartView.get("merchantGroups");
        assertEquals(1, merchantGroups.size());
        assertEquals(true, merchantGroups.get(0).get("canCheckout"));
        assertEquals(6000L, merchantGroups.get(0).get("selectedGoodsCents"));
    }

    @Test
    void cartLineStatusEnumNamesMatchWireStringsVerbatim() {
        assertEquals(11, CartViewProjector.CartLineStatus.values().length);
        assertEquals("OK", CartViewProjector.CartLineStatus.OK.name());
        assertEquals("SCENE_NOT_ENABLED", CartViewProjector.CartLineStatus.SCENE_NOT_ENABLED.name());
        assertEquals("MERCHANT_INACTIVE", CartViewProjector.CartLineStatus.MERCHANT_INACTIVE.name());
        assertEquals("SELLER_TYPE_NOT_ENABLED", CartViewProjector.CartLineStatus.SELLER_TYPE_NOT_ENABLED.name());
        assertEquals("UNPUBLISHED", CartViewProjector.CartLineStatus.UNPUBLISHED.name());
        assertEquals("CATEGORY_NOT_ALLOWED", CartViewProjector.CartLineStatus.CATEGORY_NOT_ALLOWED.name());
        assertEquals("SUPPLIER_DISABLED", CartViewProjector.CartLineStatus.SUPPLIER_DISABLED.name());
        assertEquals("OUT_OF_STOCK", CartViewProjector.CartLineStatus.OUT_OF_STOCK.name());
        assertEquals("MIXED_THRESHOLD_NOT_MET", CartViewProjector.CartLineStatus.MIXED_THRESHOLD_NOT_MET.name());
        assertEquals("BELOW_MINIMUM", CartViewProjector.CartLineStatus.BELOW_MINIMUM.name());
        assertEquals("INVALID_PURCHASE_STEP", CartViewProjector.CartLineStatus.INVALID_PURCHASE_STEP.name());
    }
}
