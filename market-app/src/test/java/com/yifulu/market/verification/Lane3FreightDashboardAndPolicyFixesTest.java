package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.delivery;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.merchant.FreightPolicyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontFreightPolicySaveRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.OrderQuoteFreightRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceIssuerMode;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.FreightMode;
import com.yifulu.market.domain.trade.model.valobj.FreightPolicy;
import com.yifulu.market.domain.trade.model.valobj.FreightSettlement;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.service.CheckoutFreight;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.operations.query.DashboardQueryMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.apache.ibatis.session.Configuration;
import org.junit.jupiter.api.Test;

/**
 * Lane 3 回归验证套件：
 * 覆盖 #649（混装运费守恒）、#650（大数算费溢出转 422）、#651（清仓瑕疵无条件门禁）、
 * #652/#642/#643/#669（看板 SQL 白名单与买家预约/售后/平台自营开票隔离）、
 * #653（重报运费清空/保留/500字限制）与 #657（单品运费覆盖商品存在性及默认策略防清空）。
 */
class Lane3FreightDashboardAndPolicyFixesTest {

    @Test
    void mixedOnlineFreightAndFreightCollectConservesTotalAndReportsMixedMode() {
        try (var f = new MarketTestWorld()) {
            WholesaleOffer fixedOffer = f.offer(1, 1, 20);
            WholesaleOffer collectOffer = f.offer(1, 1, 20);
            WholesaleOffer freeOffer = f.offer(1, 1, 20);

            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(), null, null, fixedOffer.id(),
                    new FreightPolicyRequestDTO("FIXED", 1500L, null, null, null, null, null, null, null, null,
                            null, null, null, null),
                    null));
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(), null, null, collectOffer.id(),
                    new FreightPolicyRequestDTO("FREIGHT_COLLECT", null, null, null, null, null, null, null, null, null,
                            8000L, 15000L, "德邦专线到付", null),
                    null));
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(), null, null, freeOffer.id(),
                    new FreightPolicyRequestDTO("FREE", null, null, null, null, null, null, null, null, null,
                            null, null, null, null),
                    null));

            CheckoutQuote mixedQuote = f.checkout.preview(BUYER, new Commands.Preview(
                    List.of(
                            new Commands.Selection(fixedOffer.id(), 1, ""),
                            new Commands.Selection(collectOffer.id(), 1, "")),
                    delivery("SHIP")));
            assertEquals(2000L, mixedQuote.goodsCents());
            assertEquals(1500L, mixedQuote.freightCents());
            assertEquals(3500L, mixedQuote.totalCents());
            assertEquals(CheckoutFreight.MIXED_MODE, mixedQuote.freightMode());
            assertEquals(FreightSettlement.MIXED.name(), mixedQuote.freightSettlement());
            assertEquals(8000L, mixedQuote.estimatedFreightMinCents());
            assertEquals(15000L, mixedQuote.estimatedFreightMaxCents());

            TradeOrder mixedOrder = f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(mixedQuote));
            assertEquals(CheckoutFreight.MIXED_MODE, mixedOrder.freightMode());
            assertEquals(FreightSettlement.MIXED.name(), mixedOrder.freightSettlement());
            assertEquals(1500L, mixedOrder.freightCents());
            assertEquals(mixedOrder.goodsCents() + mixedOrder.freightCents(), mixedOrder.totalCents());

            // FREE + FREIGHT_COLLECT has 0 online freight -> stays FREIGHT_COLLECT
            CheckoutQuote freePlusCollect = f.checkout.preview(BUYER, new Commands.Preview(
                    List.of(
                            new Commands.Selection(freeOffer.id(), 1, ""),
                            new Commands.Selection(collectOffer.id(), 1, "")),
                    delivery("SHIP")));
            assertEquals(0L, freePlusCollect.freightCents());
            assertEquals(FreightMode.FREIGHT_COLLECT.name(), freePlusCollect.freightMode());
            assertEquals(FreightSettlement.COLLECT_ON_DELIVERY.name(), freePlusCollect.freightSettlement());
        }
    }

    @Test
    void freightWeightAndPerUnitOverflowsReturnControlled422InsteadOf500() {
        // 1. Pathological BY_WEIGHT config overflows even for 1 unit -> fails fast with 422 INVALID_AMOUNT at save
        BusinessException saveOverflow = assertThrows(BusinessException.class,
                () -> FreightPolicy.byWeight(100_000_000, 1000, 1000L, 1, 100_000_000L));
        assertSame(CommonErrorCode.INVALID_AMOUNT, saveOverflow.errorCode().orElseThrow());

        // 2. Valid heavy BY_WEIGHT policy for 1 unit overflows at quantity=1000 -> 422 INVALID_AMOUNT, never 500
        FreightPolicy heavyPolicy = FreightPolicy.byWeight(100_000_000, 1000, 1000L, 1000, 10_000_000L);
        var freight = new CheckoutFreight();
        freight.include("off-heavy", 1000, heavyPolicy);
        BusinessException evalOverflow = assertThrows(BusinessException.class,
                () -> freight.evaluate(DeliveryMethod.SHIP));
        assertSame(CommonErrorCode.INVALID_AMOUNT, evalOverflow.errorCode().orElseThrow());

        // 3. PER_UNIT overflow at large quantity -> 422 INVALID_AMOUNT
        FreightPolicy perUnitMax = FreightPolicy.perUnit(1, 0L, 1, 9_000_000_000_000L);
        BusinessException perUnitOverflow = assertThrows(BusinessException.class,
                () -> perUnitMax.calculatePerUnitCents(1000));
        assertSame(CommonErrorCode.INVALID_AMOUNT, perUnitOverflow.errorCode().orElseThrow());

        // 4. End-to-end HTTP preview also returns 422 INVALID_AMOUNT rather than 500
        try (var f = new MarketTestWorld()) {
            var buyerSession = f.identity.register("overflow_buyer", "OverflowPass#1234");
            var api = MockMvcApiDriver.of(f);
            WholesaleOffer offer = f.offer(1, 1, 2000);
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(), null, null, offer.id(),
                    new FreightPolicyRequestDTO("BY_WEIGHT", null, null, 1000L, null, null,
                            100_000_000, 1000, 1000, 10_000_000L, null, null, null, null),
                    null));
            var resp = api.command("checkout.preview", buyerSession.token(), f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1000, "")), delivery("SHIP")));
            assertEquals(422, resp.status(), resp::bodyText);
            assertEquals("INVALID_AMOUNT", resp.jsonMap(f.json).get("code"));
        }
    }

    @Test
    void freightQuoteRequoteSupportsClearingPreservingAndEnforcingCombined500CharLimit() {
        try (var f = new MarketTestWorld()) {
            WholesaleOffer offer = f.offer(1, 1, 10);
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(), null, null, offer.id(),
                    new FreightPolicyRequestDTO("NEGOTIATED_FREIGHT", null, null, null, null, null, null, null,
                            null, null, null, null, null, "初始装卸条款"),
                    null));
            TradeOrder order = f.order(offer.id(), 2);

            // 1. Combined 300 + 1 + 250 > 500 -> rejected cleanly with INVALID_FREIGHT_NOTE
            BusinessException tooLong = assertThrows(BusinessException.class,
                    () -> f.checkout.quoteFreight(SELLER, f.key(),
                            new OrderQuoteFreightRequestDTO(order.id(), 1500L, "条".repeat(300), "备".repeat(250))));
            assertEquals("INVALID_FREIGHT_NOTE", tooLong.code());

            // 2. Combined 250 + 1 + 249 = 500 -> succeeds
            TradeOrder exact500 = f.checkout.quoteFreight(SELLER, f.key(),
                    new OrderQuoteFreightRequestDTO(order.id(), 1500L, "条".repeat(250), "备".repeat(249)));
            assertEquals(500, exact500.freightNote().length());

            // 3. Re-quote with handlingTerms & note replaces cleanly (no infinite ｜ accumulation)
            TradeOrder replaced = f.checkout.quoteFreight(SELLER, f.key(),
                    new OrderQuoteFreightRequestDTO(order.id(), 1600L, "专车直达", "含叉车费"));
            assertEquals("专车直达｜含叉车费", replaced.freightNote());

            // 4. Re-quote with both null preserves existing freightNote
            TradeOrder preserved = f.checkout.quoteFreight(SELLER, f.key(),
                    new OrderQuoteFreightRequestDTO(order.id(), 1700L, null, null));
            assertEquals("专车直达｜含叉车费", preserved.freightNote());

            // 5. Re-quote with explicit empty strings clears freightNote
            TradeOrder cleared = f.checkout.quoteFreight(SELLER, f.key(),
                    new OrderQuoteFreightRequestDTO(order.id(), 1800L, "", ""));
            assertEquals("", cleared.freightNote());
            assertEquals("", f.get(TradeOrder.class, order.id()).freightNote());
        }
    }

    @Test
    void merchantFreightPolicyValidatesListingExistenceOwnershipAndPreservesDefaultPolicy() {
        try (var f = new MarketTestWorld()) {
            WholesaleOffer ownOffer = f.offer(1, 1, 10);

            // Create a second merchant + offer to test cross-merchant FORBIDDEN
            var otherSellerLogin = f.identity.register("other_seller_fp", "OtherSeller#1234");
            Actor otherSeller = new Actor(otherSellerLogin.userId());
            String otherLicense = f.proof(otherSeller, "QUALIFICATION").id();
            Merchant otherMerchant = f.merchantCases.apply(otherSeller, f.key(),
                    new MerchantApplyRequestDTO("其他测试商家", otherLicense, Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(otherMerchant.id(), true, "通过", "payee-other-fp"));
            String otherImg = f.proof(otherSeller, "PRODUCT").id();
            WholesaleOffer otherOffer = f.listings.wholesale(otherSeller, f.key(), new Commands.WholesaleCreate(
                    otherMerchant.id(), "spu-other-fp", "sku-other-fp", "他店商品", "GENERAL", "件", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1000)), "", Set.of(DeliveryMethod.SHIP), 200, "desc",
                    List.of(otherImg), 10));

            // 1. Nonexistent phantom listingId rejected with 404 NOT_FOUND
            BusinessException notFound = assertThrows(BusinessException.class,
                    () -> f.merchantCases.saveFreightPolicy(SELLER, f.key(),
                            new StorefrontFreightPolicySaveRequestDTO(
                                    f.merchant.id(), null, null, "lst_nonexistent_phantom_999",
                                    new FreightPolicyRequestDTO("FIXED", 1000L, null, null, null, null, null, null,
                                            null, null, null, null, null, null),
                                    null)));
            assertSame(CommonErrorCode.NOT_FOUND, notFound.errorCode().orElseThrow());

            // 2. Nonexistent listingId in listingPolicies map rejected with 404 NOT_FOUND
            BusinessException mapNotFound = assertThrows(BusinessException.class,
                    () -> f.merchantCases.saveFreightPolicy(SELLER, f.key(),
                            new StorefrontFreightPolicySaveRequestDTO(
                                    f.merchant.id(), null,
                                    Map.of("lst_nonexistent_phantom_888",
                                            new FreightPolicyRequestDTO("FREE", null, null, null, null, null, null,
                                                    null, null, null, null, null, null, null)),
                                    null, null, null)));
            assertSame(CommonErrorCode.NOT_FOUND, mapNotFound.errorCode().orElseThrow());

            // 3. Another merchant's listingId rejected with 403 FORBIDDEN
            BusinessException forbidden = assertThrows(BusinessException.class,
                    () -> f.merchantCases.saveFreightPolicy(SELLER, f.key(),
                            new StorefrontFreightPolicySaveRequestDTO(
                                    f.merchant.id(), null, null, otherOffer.id(),
                                    new FreightPolicyRequestDTO("FREE", null, null, null, null, null, null, null,
                                            null, null, null, null, null, null),
                                    null)));
            assertSame(CommonErrorCode.FORBIDDEN, forbidden.errorCode().orElseThrow());

            // 4. Valid defaultPolicy + own listing override saved
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(),
                    new FreightPolicyRequestDTO("FREE", null, null, null, null, null, null, null, null, null,
                            null, null, null, null),
                    null, ownOffer.id(),
                    new FreightPolicyRequestDTO("FIXED", 2500L, null, null, null, null, null, null, null, null,
                            null, null, null, null),
                    null));
            Storefront saved = f.get(Storefront.class, f.merchant.id());
            assertNotNull(saved.freightConfig().defaultPolicy());
            assertEquals(FreightMode.FREE, saved.freightConfig().defaultPolicy().mode());
            assertEquals(2500L, saved.freightConfig().listingPolicies().get(ownOffer.id()).fixedFeeCents());

            // 5. Calling with omitted defaultPolicy & listingId does NOT wipe existing defaultPolicy
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(), null, null, null, null, null));
            Storefront afterOmit = f.get(Storefront.class, f.merchant.id());
            assertNotNull(afterOmit.freightConfig().defaultPolicy());
            assertEquals(FreightMode.FREE, afterOmit.freightConfig().defaultPolicy().mode());
            assertEquals(1, afterOmit.freightConfig().listingPolicies().size());

            // 6. Removing existing listing override succeeds cleanly
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(), null, null, ownOffer.id(), null, true));
            Storefront afterRemove = f.get(Storefront.class, f.merchant.id());
            assertTrue(afterRemove.freightConfig().listingPolicies().isEmpty());
            assertEquals(FreightMode.FREE, afterRemove.freightConfig().defaultPolicy().mode());
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void dashboardsCountNegotiatedOrdersFilterBuyerAppointmentsIncludeRejectedAfterSalesAndIsolateSelfOperatedInvoices()
            throws Exception {
        try (var f = new MarketTestWorld()) {
            WholesaleOffer negOffer = f.offer(1, 1, 20);
            WholesaleOffer normalOffer = f.offer(1, 1, 20);
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(), null, null, negOffer.id(),
                    new FreightPolicyRequestDTO("NEGOTIATED_FREIGHT", null, null, null, null, null, null, null,
                            null, null, null, null, null, "整车协商"),
                    null));

            // Create 1 AWAITING_FREIGHT_QUOTE, 1 AWAITING_FREIGHT_CONFIRM, 1 ACTIVE order
            f.order(negOffer.id(), 1);
            TradeOrder confirmOrder = f.order(negOffer.id(), 1);
            f.checkout.quoteFreight(SELLER, f.key(),
                    new OrderQuoteFreightRequestDTO(confirmOrder.id(), 1200L, "已核价", ""));
            TradeOrder paidOrder = f.order(normalOffer.id(), 2);
            f.paid(paidOrder);

            // Buyer rejected after-sales MUST be counted in buyer pendingAfterSales (#643)
            String lineId = paidOrder.lines().get(0).lineId();
            var claim = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    paidOrder.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "退差价",
                    List.of(f.proof(BUYER, "AFTERSALES").id()), "PRE_RECEIPT", null));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(claim.id(), false, "暂不同意"));

            // Buyer appointments: 1 valid + 1 on suspended lot + 1 expired (#642)
            ClearanceLot validLot = f.lot("PIECE", 5);
            ClearanceLot suspendedLot = f.lot("PIECE", 5);
            f.appointments.appointment(BUYER, f.key(), new AppointmentCreateRequestDTO(
                    validLot.id(), f.time.instant().plus(Duration.ofHours(10)), "有效预约"));
            f.appointments.appointment(BUYER, f.key(), new AppointmentCreateRequestDTO(
                    validLot.id(), f.time.instant().plus(Duration.ofHours(1)), "即将过期预约"));
            f.appointments.appointment(BUYER, f.key(), new AppointmentCreateRequestDTO(
                    suspendedLot.id(), f.time.instant().plus(Duration.ofHours(10)), "下架批次预约"));
            f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(suspendedLot.id(), "下架"));
            f.time.add(3700); // Expire the 1h appointment, keep the 10h valid appointment

            // Invoices: 1 PLATFORM_SELF_OPERATED REQUESTED + 2 MERCHANT_DIRECT (REQUESTED & RED_FLUSH_PENDING_VERIFICATION) (#669)
            var now = f.time.instant();
            f.db.transact(tx -> {
                tx.save(InvoiceRequest.create("inv-self-req", BUYER.userId(), f.merchant.id(), "ord-self",
                        1000L, "NORMAL", "PERSONAL", "买方", "", "", "", "", "", "",
                        InvoiceIssuerMode.PLATFORM_SELF_OPERATED.name(), now), -1);
                tx.save(InvoiceRequest.create("inv-dir-req", BUYER.userId(), f.merchant.id(), "ord-dir-1",
                        1000L, "NORMAL", "PERSONAL", "买方", "", "", "", "", "", "",
                        InvoiceIssuerMode.MERCHANT_DIRECT.name(), now), -1);
                InvoiceRequest directCreated = InvoiceRequest.create("inv-dir-rfpv", BUYER.userId(), f.merchant.id(),
                        "ord-dir-2", 1000L, "NORMAL", "PERSONAL", "买方", "", "", "", "", "", "",
                        InvoiceIssuerMode.MERCHANT_DIRECT.name(), now);
                tx.save(directCreated, -1);
                InvoiceRequest directIssued = directCreated.issue("BLUE-DIR", "ev-dir-b", SELLER.userId(), now);
                tx.save(directIssued, directCreated.version());
                InvoiceRequest directRequired = directIssued.requireRedFlush("退款红冲", now);
                tx.save(directRequired, directIssued.version());
                InvoiceRequest directRed = directRequired.markRedFlushed("RED-DIR", "ev-dir-r", null,
                        SELLER.userId(), now);
                tx.save(directRed, directRequired.version());
                return null;
            });

            // Verify Platform dashboard (#652 + #669)
            Map<String, Object> platformDash = f.query.dashboard(FINANCE, "platform", null, "all");
            assertEquals(3L, platformDash.get("ordersCreated"));
            assertEquals(2L, platformDash.get("pendingPaymentOrders"));
            assertEquals(1L, platformDash.get("pendingInvoices"));
            assertEquals(0L, platformDash.get("pendingRedFlushVerifications"));

            // Verify Merchant dashboard (#652)
            Map<String, Object> merchantDash = f.query.dashboard(SELLER, "merchant", f.merchant.id(), "all");
            assertEquals(3L, merchantDash.get("ordersCreated"));
            assertEquals(2L, merchantDash.get("pendingPaymentOrders"));
            Map<String, Long> merchantStates = (Map<String, Long>) merchantDash.get("ordersByState");
            assertEquals(1L, merchantStates.get("AWAITING_FREIGHT_QUOTE"));
            assertEquals(1L, merchantStates.get("AWAITING_FREIGHT_CONFIRM"));
            assertEquals(1L, merchantStates.get("ACTIVE"));

            // Verify Buyer dashboard (#652 + #642 + #643)
            Map<String, Object> buyerDash = f.query.dashboard(BUYER, "buyer", null, "all");
            assertEquals(3L, buyerDash.get("ordersCreated"));
            Map<String, Long> buyerStates = (Map<String, Long>) buyerDash.get("ordersByState");
            assertEquals(1L, buyerStates.get("AWAITING_FREIGHT_QUOTE"));
            assertEquals(1L, buyerStates.get("AWAITING_FREIGHT_CONFIRM"));
            assertEquals(1L, buyerDash.get("pendingAppointments"));
            assertEquals(1L, buyerDash.get("pendingAfterSales"));

            // Verify MyBatis DashboardQueryMapper SQL statements via MyBatisConfigurationGuard (#652 + #642 + #643)
            DataSource stubDataSource = (DataSource) Proxy.newProxyInstance(
                    DataSource.class.getClassLoader(),
                    new Class<?>[]{DataSource.class},
                    (proxy, method, args) -> null);
            Configuration mybatisConfig = MyBatisConfigurationGuard
                    .buildGuardedSessionFactory(stubDataSource, List.of(DashboardQueryMapper.class))
                    .getConfiguration();
            assertMapperSqlContains(mybatisConfig, "countOrdersCreatedPlatform",
                    new Class<?>[]{LocalDateTime.class, LocalDateTime.class},
                    "AWAITING_FREIGHT_QUOTE", "AWAITING_FREIGHT_CONFIRM");
            assertMapperSqlContains(mybatisConfig, "countOrdersCreatedByMerchant",
                    new Class<?>[]{String.class, LocalDateTime.class, LocalDateTime.class},
                    "AWAITING_FREIGHT_QUOTE", "AWAITING_FREIGHT_CONFIRM");
            assertMapperSqlContains(mybatisConfig, "countOrdersByStatePlatform",
                    new Class<?>[]{},
                    "AWAITING_FREIGHT_QUOTE", "AWAITING_FREIGHT_CONFIRM");
            assertMapperSqlContains(mybatisConfig, "countOrdersByStateByBuyer",
                    new Class<?>[]{String.class, LocalDateTime.class, LocalDateTime.class},
                    "AWAITING_FREIGHT_QUOTE", "AWAITING_FREIGHT_CONFIRM");
            assertMapperSqlContains(mybatisConfig, "countBuyerPendingAppointments",
                    new Class<?>[]{String.class, LocalDateTime.class},
                    "clearance_lot", "inventory_item", "requested_at > ?");
            Method afterSalesMethod = DashboardQueryMapper.class.getMethod("countBuyerPendingAfterSales", String.class);
            String afterSalesSql = mybatisConfig
                    .getMappedStatement(DashboardQueryMapper.class.getName() + "." + afterSalesMethod.getName())
                    .getBoundSql(null)
                    .getSql();
            assertFalse(afterSalesSql.contains("'REJECTED'"),
                    "countBuyerPendingAfterSales must NOT exclude REJECTED: " + afterSalesSql);
        }
    }

    private static void assertMapperSqlContains(
            Configuration mybatisConfig,
            String methodName,
            Class<?>[] paramTypes,
            String... tokens)
            throws Exception {
        Method method = DashboardQueryMapper.class.getMethod(methodName, paramTypes);
        String sql = mybatisConfig
                .getMappedStatement(DashboardQueryMapper.class.getName() + "." + method.getName())
                .getBoundSql(null)
                .getSql();
        for (String token : tokens) {
            assertTrue(sql.contains(token), methodName + " SQL must contain " + token + ":\n" + sql);
        }
    }
}
