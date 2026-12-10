package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesDisputeRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnGoodsRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnInspectRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import java.time.Duration;
import java.util.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class ReturnDispositionTest {
    @ParameterizedTest
    @ValueSource(strings = {"ACCEPT_RETURN", "REQUIRE_RESHIP"})
    void arbitratesRejectedInspectionAndReauthorizesReceipt(String disposition) {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 2).id(), 1);
            f.paid(order);
            var shipment = f.ship(order, 1);
            var quantities = Map.of(order.lines().get(0).lineId(), 1);
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shipment.id(), quantities));
            var after = f.after.open(BUYER, f.key(),
                    new AfterSalesOpenRequestDTO(order.id(), "RETURN_REFUND", quantities,
                            false, "退货", List.of(f.proof(BUYER, "AFTERSALES").id())));
            var decision = new AfterSalesReviewRequestDTO(after.id(), true, "核对退货证据", disposition);
            reject("INVALID_RETURN_DISPOSITION", () -> f.after.review(SELLER, f.key(), decision));
            var merchantReview = new AfterSalesReviewRequestDTO(after.id(), true, "允许寄回");
            assertEquals(f.json.encode(Map.of("afterSalesId", after.id(), "approve", true, "reason", "允许寄回")),
                    f.json.encode(merchantReview.fingerprintFields()));
            f.after.review(SELLER, f.key(), merchantReview);
            f.after.returnGoods(BUYER, f.key(), new ReturnGoodsRequestDTO(after.id(), "SF", "OLD-TRACK"));
            f.after.inspect(SELLER, f.key(), new ReturnInspectRequestDTO(after.id(), false, "未收到货"));
            f.after.dispute(BUYER, f.key(), new AfterSalesDisputeRequestDTO(after.id(), "请复核"));
            f.time.add(Duration.ofDays(4).toSeconds());
            reject("INVALID_RETURN_DISPOSITION", () -> f.after.review(SUPPORT, f.key(),
                    new AfterSalesReviewRequestDTO(after.id(), false, decision.reason(), disposition)));
            reject("INVALID_RETURN_DISPOSITION", () -> f.after.review(SUPPORT, f.key(),
                    new AfterSalesReviewRequestDTO(after.id(), true, decision.reason(), "OTHER")));
            String key = f.key();
            var result = f.after.review(SUPPORT, key, decision);
            boolean accept = disposition.equals("ACCEPT_RETURN");
            assertEquals(accept ? "APPROVED" : "RETURN_REQUIRED", result.state());
            assertEquals(accept ? "OLD-TRACK" : null, result.returnTracking());
            assertEquals(accept ? "PLATFORM_ACCEPTED_RETURN" : "PLATFORM_REQUIRED_RESHIP",
                    result.timeline().get(result.timeline().size() - 1).action());
            assertTrue(result.timeline().stream().anyMatch(event -> event.note().contains("OLD-TRACK")));
            assertEquals(result, f.after.review(SUPPORT, key, decision));
            reject("IDEMPOTENCY_CONFLICT", () -> f.after.review(SUPPORT, key,
                    new AfterSalesReviewRequestDTO(after.id(), true, decision.reason(),
                            accept ? "REQUIRE_RESHIP" : "ACCEPT_RETURN")));
            if (accept) {
                f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(after.id()));
            } else {
                reject("AFTERSALES_NOT_APPROVED",
                        () -> f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(after.id())));
                f.time.add(Duration.ofDays(6).toSeconds());
                f.jobs.expire();
                assertEquals("RETURN_REQUIRED", f.get(AfterSalesCase.class, after.id()).state());
                assertEquals("NEW-TRACK", f.after.returnGoods(BUYER, f.key(),
                        new ReturnGoodsRequestDTO(after.id(), "SF", "NEW-TRACK")).returnTracking());
            }
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(SUPPORT.userId(), Set.of()));
            reject("FORBIDDEN", () -> f.after.review(SUPPORT, key, decision));
        }
    }
}
