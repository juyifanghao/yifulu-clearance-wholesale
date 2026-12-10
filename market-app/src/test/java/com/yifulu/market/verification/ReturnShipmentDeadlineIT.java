package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class ReturnShipmentDeadlineIT {
    @Test
    void concurrentSchedulersReleaseTheSameReturnOnlyOnce() throws Exception {
        IsolatedFulfillmentDatabase.verify(fixture -> {
            var offer = fixture.offer(1, 1, 10);
            var order = fixture.order(offer.id(), 2);
            fixture.paid(order);
            String lineId = order.lines().get(0).lineId();
            var shipment = fixture.ship(order, 2);
            fixture.fulfill.receive(BUYER, fixture.key(), new ReceiveRequestDTO(shipment.id(), Map.of(lineId, 2)));
            var request = new AfterSalesOpenRequestDTO(order.id(), "RETURN_REFUND", Map.of(lineId, 1), false,
                    "退货", List.of(fixture.proof(BUYER, "AFTERSALES").id()));
            var pending = fixture.after.open(BUYER, fixture.key(), request);
            var due = fixture.after.open(BUYER, fixture.key(), request);
            var approved = fixture.after.review(SELLER, fixture.key(),
                    new AfterSalesReviewRequestDTO(due.id(), true, "同意"));
            fixture.time.add(Duration.ofDays(7).toSeconds());
            var barrier = new CyclicBarrier(2);
            var threads = Executors.newFixedThreadPool(2);
            try {
                Callable<Integer> scan = () -> {
                    var scheduler = new ReliabilityJobs(fixture.s, fixture.pay);
                    barrier.await(10, TimeUnit.SECONDS);
                    return scheduler.expire();
                };
                var first = threads.submit(scan);
                var second = threads.submit(scan);
                assertEquals(0, first.get(30, TimeUnit.SECONDS));
                assertEquals(0, second.get(30, TimeUnit.SECONDS));
            } finally {
                threads.shutdownNow();
            }
            var closed = fixture.get(AfterSalesCase.class, due.id());
            assertEquals("CLOSED", closed.state());
            assertEquals(approved.version() + 1, closed.version());
            assertEquals(1,
                    closed.timeline().stream().filter(e -> e.action().equals("RETURN_TIMEOUT_CLOSED")).count());
            assertEquals("DISPUTED", fixture.get(AfterSalesCase.class, pending.id()).state());
            assertEquals(pending.allocation().total(),
                    fixture.get(TradeOrder.class, order.id()).refundBudget().held());
        });
    }
}
