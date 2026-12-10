package com.yifulu.market.verification;

import com.yifulu.market.api.dto.fulfillment.WaybillIssueRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import java.util.Set;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class WaybillIdempotencyIT {
    @Test
    void concurrentReplaysAndRevocationDoNotCreateOrDiscloseAnotherLabel() throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            var order = f.order(f.offer(1, 1, 3).id(), 2);
            f.paid(order);
            var operator = new Actor(f.identity.register("waybill_staff", "ContractPass#1234").userId());
            String shop = f.merchant.id();
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(shop, operator.userId(), Set.of("FULFILLMENT")));
            var entered = new CountDownLatch(1);
            var release = new CountDownLatch(1);
            var calls = new AtomicInteger();
            WaybillPort provider = new WaybillPort() {
                public boolean configured() {
                    return true;
                }
                public String providerName() {
                    return "TEST";
                }
                public WaybillResult create(WaybillRequest request) {
                    throw new AssertionError("missing correlation");
                }
                public WaybillResult create(WaybillRequest request, String reference) {
                    assertFalse(reference.isBlank());
                    calls.incrementAndGet();
                    entered.countDown();
                    try {
                        assertTrue(release.await(15, TimeUnit.SECONDS));
                    } catch (InterruptedException e) {
                        throw new AssertionError(e);
                    }
                    if (request.carrierCode().equals("LOST"))
                        throw new IllegalStateException("lost channel response");
                    return new WaybillResult("TEST", "verified-label", "SF", "SF-LABEL", "private-label");
                }
                public void cancel(String id, String reason) {
                    throw new AssertionError();
                }
            };
            var logistics = new LogisticsQueryCases(f.s, null, provider);
            String key = f.key();
            var command = new WaybillIssueRequestDTO(shop, order.id(), "", "", "SF");
            var other = new WaybillIssueRequestDTO(shop, order.id(), "", "", "LOST");
            var worker = Executors.newSingleThreadExecutor();
            try {
                var first = worker.submit(() -> logistics.issueWaybill(operator, key, command));
                assertTrue(entered.await(10, TimeUnit.SECONDS));
                reject("WAYBILL_OUTCOME_UNKNOWN", () -> logistics.issueWaybill(operator, key, command));
                reject("IDEMPOTENCY_CONFLICT", () -> logistics.issueWaybill(operator, key, other));
                f.merchantCases.member(SELLER, f.key(), new MemberChangeRequestDTO(shop, operator.userId(), Set.of()));
                release.countDown();
                var denied = assertThrows(ExecutionException.class, () -> first.get(15, TimeUnit.SECONDS));
                assertEquals("FORBIDDEN", ((BusinessException) denied.getCause()).code());
                reject("FORBIDDEN", () -> logistics.issueWaybill(operator, key, command));
                f.merchantCases.member(SELLER, f.key(),
                        new MemberChangeRequestDTO(shop, operator.userId(), Set.of("FULFILLMENT")));
                assertEquals("verified-label", logistics.issueWaybill(operator, key, command).waybillId());
                assertEquals(1, calls.get());
                String unknownKey = f.key();
                reject("WAYBILL_OUTCOME_UNKNOWN", () -> logistics.issueWaybill(operator, unknownKey, other));
                reject("WAYBILL_OUTCOME_UNKNOWN", () -> logistics.issueWaybill(operator, unknownKey, other));
                assertEquals(2, calls.get());
            } finally {
                release.countDown();
                worker.shutdownNow();
            }
        });
    }
}
