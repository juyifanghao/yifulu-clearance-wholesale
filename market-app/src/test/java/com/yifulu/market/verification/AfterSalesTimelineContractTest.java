package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesDisputeRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnGoodsRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnInspectRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class AfterSalesTimelineContractTest {
    @Test
    void inspectionRejectionAndPlatformReturnRulingsEmitCanonicalTimelineActions() {
        try (var fixture = new MarketTestWorld()) {
            var offer = fixture.offer(1, 1, 20);
            var order = fixture.order(offer.id(), 2);
            fixture.paid(order);
            var shipment = fixture.ship(order, 2);
            String lineId = order.lines().get(0).lineId();
            fixture.fulfill.receive(BUYER, fixture.key(), new ReceiveRequestDTO(shipment.id(), Map.of(lineId, 2)));

            var acceptCase = fixture.after.open(BUYER, fixture.key(),
                    new AfterSalesOpenRequestDTO(order.id(), "RETURN_REFUND",
                            Map.of(lineId, 1), false, "包装破损", List.of(fixture.proof(BUYER, "AFTERSALES").id())));
            var reshipCase = fixture.after.open(BUYER, fixture.key(),
                    new AfterSalesOpenRequestDTO(order.id(), "RETURN_REFUND",
                            Map.of(lineId, 1), false, "规格不符", List.of(fixture.proof(BUYER, "AFTERSALES").id())));

            for (var item : List.of(acceptCase, reshipCase)) {
                fixture.after.review(SELLER, fixture.key(), new AfterSalesReviewRequestDTO(item.id(), true, "同意退货"));
                fixture.after.returnGoods(BUYER, fixture.key(),
                        new ReturnGoodsRequestDTO(item.id(), "顺丰速运", "SF-" + item.id()));
                var rejected = fixture.after.inspect(SELLER, fixture.key(),
                        new ReturnInspectRequestDTO(item.id(), false, "外箱破损拒收"));
                assertEquals(AfterSalesCase.ACTION_RETURN_INSPECT_REJECTED,
                        rejected.timeline().get(rejected.timeline().size() - 1).action());
                fixture.after.dispute(BUYER, fixture.key(), new AfterSalesDisputeRequestDTO(item.id(), "申请客服介入"));
            }

            var accepted = fixture.after.review(SUPPORT, fixture.key(),
                    new AfterSalesReviewRequestDTO(acceptCase.id(), true, "认定原退货有效", "ACCEPT_RETURN"));
            assertEquals(AfterSalesCase.ACTION_PLATFORM_ACCEPTED_RETURN,
                    accepted.timeline().get(accepted.timeline().size() - 1).action());

            var reship = fixture.after.review(SUPPORT, fixture.key(),
                    new AfterSalesReviewRequestDTO(reshipCase.id(), true, "要求买家七日内重新寄回", "REQUIRE_RESHIP"));
            assertEquals(AfterSalesCase.ACTION_PLATFORM_REQUIRED_RESHIP,
                    reship.timeline().get(reship.timeline().size() - 1).action());

            fixture.time.add(Duration.ofDays(7).toSeconds());
            fixture.jobs.expire();
            var timedOut = fixture.get(AfterSalesCase.class, reshipCase.id());
            assertEquals(AfterSalesCase.ACTION_RETURN_TIMEOUT_CLOSED,
                    timedOut.timeline().get(timedOut.timeline().size() - 1).action());

            for (var item : List.of(accepted, timedOut)) {
                for (var entry : item.timeline()) {
                    assertTrue(AfterSalesCase.TIMELINE_ACTIONS.contains(entry.action()),
                            "Unregistered timeline action: " + entry.action());
                }
            }
        }
    }
}
