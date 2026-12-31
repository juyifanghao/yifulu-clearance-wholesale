package com.yifulu.market.cases;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.StatementRowRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.cases.merchant.SupplierReconciliationQueryService;
import com.yifulu.market.cases.payment.ReconciliationCases;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.verification.MarketTestWorld;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.annotation.Transactional;

/** 验证 #15 对账平台侧时间窗下推、零 PII 异常订单投影与供应商代发时间窗下推/事务外 CSV 拼装等价性。 */
class ReconciliationAndDashboardPushdownEquivalenceTest {

    @Test
    void platformWindowedReconciliationUsesPushedPaymentRefundAndZeroPiiExceptionProjection() {
        try (var f = new MarketTestWorld()) {
            Instant start = f.time.instant();
            Instant end = start.plusSeconds(3600);
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 1);
            var payment = f.pay.create(MarketTestWorld.BUYER, f.key(), new PaymentCreateRequestDTO(order.id(), "TEST"));
            var paid = f.pay.testConfirm(MarketTestWorld.FINANCE, f.key(),
                    new TestPaymentRequestDTO(payment.id(), payment.amountCents(), payment.payeeRef(), "plat-tx-1"));

            var pushedPayCalls = new AtomicInteger();
            var pushedRefCalls = new AtomicInteger();
            var pushedExceptionalOrderCalls = new AtomicInteger();
            var tradeOrderFindAllCalls = new AtomicInteger();
            var paymentScanCalls = new AtomicInteger();

            UnitOfWork pushedUow = new MemoryUnitOfWork.DelegatingUnitOfWork(f.db) {
                @Override
                public <T> T readOnly(Function<ReadRepository, T> work) {
                    return f.db.readOnly(tx -> work.apply((ReadRepository) Proxy.newProxyInstance(
                            ReadRepository.class.getClassLoader(),
                            new Class<?>[]{ReadRepository.class},
                            (proxy, method, args) -> switch (method.getName()) {
                                case "findSucceededPaymentIdsInWindow" -> {
                                    pushedPayCalls.incrementAndGet();
                                    assertEquals(null, args[0], "Platform reconciliation must pass null merchantId");
                                    yield Optional.of(List.of(paid.id()));
                                }
                                case "findSucceededRefundIdsForReconciliation" -> {
                                    pushedRefCalls.incrementAndGet();
                                    assertEquals(null, args[0], "Platform reconciliation must pass null merchantId");
                                    yield Optional.of(List.of());
                                }
                                case "findExceptionalOrderIds" -> {
                                    pushedExceptionalOrderCalls.incrementAndGet();
                                    @SuppressWarnings("unchecked")
                                    Collection<String> orderIds = (Collection<String>) args[0];
                                    assertTrue(orderIds.contains(order.id()));
                                    yield Optional.of(Set.of());
                                }
                                case "findAll" -> {
                                    if (args[0] == TradeOrder.class) {
                                        tradeOrderFindAllCalls.incrementAndGet();
                                    }
                                    yield method.invoke(tx, args);
                                }
                                case "query" -> {
                                    if (args[0] == PaymentOrder.class || args[0] == RefundOrder.class) {
                                        paymentScanCalls.incrementAndGet();
                                    }
                                    yield method.invoke(tx, args);
                                }
                                default -> method.invoke(tx, args);
                            })));
                }
            };

            var pushedCases = new ReconciliationCases(
                    new CaseSupport(pushedUow, f.json, f.s.security(), f.time, f.s.settings()));
            var request = new ReconcileRequestDTO(
                    "",
                    "stmt-platform-windowed",
                    List.of(new StatementRowRequestDTO(
                            paid.providerTradeNo(), paid.amountCents(), 0, "PAYMENT",
                            "TEST", paid.payeeRef(), null, paid.paidAt())),
                    start, end, "TEST", paid.payeeRef());

            Reconciliation baseline = f.reconciliation.reconcile(MarketTestWorld.FINANCE, f.key(), request);
            Reconciliation pushed = pushedCases.reconcile(MarketTestWorld.FINANCE, f.key(), request);

            assertEquals(baseline.status(), pushed.status());
            assertEquals(baseline.comparedPayments(), pushed.comparedPayments());
            assertEquals(baseline.comparedRefunds(), pushed.comparedRefunds());
            assertEquals(baseline.mismatches(), pushed.mismatches());
            assertEquals(1, pushedPayCalls.get());
            assertEquals(1, pushedRefCalls.get());
            assertEquals(1, pushedExceptionalOrderCalls.get());
            assertEquals(0, tradeOrderFindAllCalls.get(), "Zero-PII projection must avoid loading TradeOrder");
            assertEquals(0, paymentScanCalls.get(), "Platform windowed reconciliation must not scan payment/refund");
        }
    }

    @Test
    void supplierReconciliationPushesWindowToDispatchQueryAndFormatsCsvOutsideTransactionalAnnotation()
            throws NoSuchMethodException {
        var csvMethod = SupplierReconciliationQueryService.class.getMethod(
                "reportCsv",
                com.yifulu.market.domain.shared.model.valobj.Actor.class,
                String.class,
                String.class,
                Instant.class,
                Instant.class);
        assertFalse(
                csvMethod.isAnnotationPresent(Transactional.class),
                "reportCsv must NOT hold a Spring @Transactional boundary while formatting large CSV");

        try (var f = new MarketTestWorld()) {
            var supplier = f.suppliers.create(MarketTestWorld.SELLER, f.key(), new SupplierCreateRequestDTO(
                    f.merchant.id(), "Window Supplier", "Alice", "13900002222", "note"));
            var offer = f.listings.wholesale(MarketTestWorld.SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "SPU-WIN", "SKU-WIN", "代发商品", "GENERAL", "BOX",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 1000L)), "",
                    Set.of(DeliveryMethod.SHIP), 0L, "desc",
                    List.of(f.proof(MarketTestWorld.SELLER, "PRODUCT").id()), 10, Map.of(),
                    FulfillmentMode.SUPPLIER_DROPSHIP, supplier.id(), "SUP-WIN", 600L));
            Listing listing = f.db.readOnly(tx -> tx.query(Listing.class, Repository.Query.all())).stream()
                    .filter(item -> item.targetId().equals(offer.id()))
                    .findFirst()
                    .orElseThrow();
            f.listings.reviewListing(MarketTestWorld.REVIEWER, f.key(),
                    new ListingReviewRequestDTO(listing.id(), listing.contentVersion(), true, "ok"));

            Instant from = f.time.instant();
            var order = f.order(listing.id(), 2);
            f.paid(order);
            Instant to = f.time.instant().plusSeconds(60);

            var pushedDispatchWindowCalls = new AtomicInteger();
            var dispatchScanCalls = new AtomicInteger();
            var inReadOnly = new AtomicBoolean(false);

            UnitOfWork pushedUow = new MemoryUnitOfWork.DelegatingUnitOfWork(f.db) {
                @Override
                public <T> T readOnly(Function<ReadRepository, T> work) {
                    inReadOnly.set(true);
                    try {
                        return f.db.readOnly(tx -> work.apply((ReadRepository) Proxy.newProxyInstance(
                                ReadRepository.class.getClassLoader(),
                                new Class<?>[]{ReadRepository.class},
                                (proxy, method, args) -> {
                                    if ("findDispatchesInWindow".equals(method.getName())) {
                                        pushedDispatchWindowCalls.incrementAndGet();
                                        String mId = (String) args[0];
                                        String sId = (String) args[1];
                                        Instant fTime = (Instant) args[2];
                                        Instant tTime = (Instant) args[3];
                                        var all = tx.query(FulfillmentDispatch.class,
                                                new Repository.Query(sId, mId, null, null, 200));
                                        var filtered = new ArrayList<FulfillmentDispatch>();
                                        for (FulfillmentDispatch d : all) {
                                            if ((fTime == null || !d.createdAt().isBefore(fTime))
                                                    && (tTime == null || d.createdAt().isBefore(tTime))) {
                                                filtered.add(d);
                                            }
                                        }
                                        return Optional.of(List.copyOf(filtered));
                                    }
                                    if ("query".equals(method.getName()) && args[0] == FulfillmentDispatch.class) {
                                        dispatchScanCalls.incrementAndGet();
                                    }
                                    return method.invoke(tx, args);
                                })));
                    } finally {
                        inReadOnly.set(false);
                    }
                }
            };

            var baselineService = new SupplierReconciliationQueryService(f.s);
            var pushedService = new SupplierReconciliationQueryService(
                    new CaseSupport(pushedUow, f.json, f.s.security(), f.time, f.s.settings()));

            String baselineCsv = baselineService.reportCsv(
                    MarketTestWorld.SELLER, f.merchant.id(), supplier.id(), from, to);
            String pushedCsv = pushedService.reportCsv(
                    MarketTestWorld.SELLER, f.merchant.id(), supplier.id(), from, to);

            assertEquals(baselineCsv, pushedCsv, "Pushed dispatch window CSV must match baseline byte-for-byte");
            assertEquals(1, pushedDispatchWindowCalls.get());
            assertEquals(0, dispatchScanCalls.get(), "Window pushdown must avoid generic FulfillmentDispatch scan");
            assertFalse(inReadOnly.get());
        }
    }
}
