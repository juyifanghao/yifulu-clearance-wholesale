package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnGoodsRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class ReturnShipmentDeadlineTest {
    @Test
    void releasesOnlyUnshippedReturnsExactlySevenDaysAfterApproval() {
        try (var fixture = new MarketTestWorld()) {
            var offer = fixture.offer(1, 1, 20);
            var order = fixture.order(offer.id(), 2);
            fixture.paid(order);
            var shipment = fixture.ship(order, 2);
            String lineId = order.lines().get(0).lineId();
            fixture.fulfill.receive(BUYER, fixture.key(), new ReceiveRequestDTO(shipment.id(), Map.of(lineId, 2)));
            var request = new AfterSalesOpenRequestDTO(order.id(), "RETURN_REFUND", Map.of(lineId, 1), false, "退货",
                    List.of(fixture.proof(BUYER, "AFTERSALES").id()));
            var late = fixture.after.open(BUYER, fixture.key(), request);
            var timely = fixture.after.open(BUYER, fixture.key(), request);
            // Advance 3 days (still within 7-day review window) to prove the 7-day return clock starts at approval, not open.
            fixture.time.add(Duration.ofDays(3).toSeconds());
            fixture.jobs.expire();
            assertEquals("APPLIED", fixture.get(AfterSalesCase.class, late.id()).state());
            for (var application : List.of(late, timely))
                fixture.after.review(SELLER, fixture.key(),
                        new AfterSalesReviewRequestDTO(application.id(), true, "同意退货"));
            var deadline = fixture.time.instant().plus(Duration.ofDays(7));
            fixture.time.value = deadline.minusNanos(1);
            fixture.jobs.expire();
            assertEquals("RETURN_REQUIRED", fixture.get(AfterSalesCase.class, late.id()).state());
            fixture.after.returnGoods(BUYER, fixture.key(), new ReturnGoodsRequestDTO(timely.id(), "顺丰", "SF-TIMELY"));
            fixture.time.value = deadline;
            var error = assertThrows(BusinessException.class, () -> fixture.after.returnGoods(BUYER, fixture.key(),
                    new ReturnGoodsRequestDTO(late.id(), "顺丰", "SF-LATE")));
            assertEquals("RETURN_SHIPMENT_WINDOW_EXPIRED", error.code());
            fixture.jobs.expire();
            var closed = fixture.get(AfterSalesCase.class, late.id());
            assertEquals("CLOSED", closed.state());
            assertEquals("RETURN_TIMEOUT_CLOSED", closed.timeline().get(closed.timeline().size() - 1).action());
            assertEquals("RETURN_IN_TRANSIT", fixture.get(AfterSalesCase.class, timely.id()).state());
            assertEquals(timely.allocation().total(), fixture.get(TradeOrder.class, order.id()).refundBudget().held());
            fixture.jobs.expire();
            assertEquals(closed, fixture.get(AfterSalesCase.class, late.id()));
            assertEquals(timely.allocation().total(), fixture.get(TradeOrder.class, order.id()).refundBudget().held());
        }
    }
}
