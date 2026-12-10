package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class RefundShipmentSelectionTest {
    @Test
    void twoParcelsRequireSelectionAndOnlySelectedParcelLosesReceivableQuantity() {
        try (var fixture = new MarketTestWorld()) {
            var offer = fixture.offer(1, 1, 20);
            var order = fixture.order(offer.id(), 4);
            fixture.paid(order);
            var first = fixture.ship(order, 2);
            var second = fixture.ship(order, 2);
            String lineId = order.lines().get(0).lineId();
            var quantities = Map.of(lineId, 1);
            var evidence = List.of(fixture.proof(BUYER, "AFTERSALES").id());
            var unspecified = new AfterSalesOpenRequestDTO(order.id(), "REFUND_ONLY", quantities, false, "途中破损",
                    evidence);
            assertEquals("REFUND_SHIPMENT_REQUIRED", assertThrows(BusinessException.class,
                    () -> fixture.after.open(BUYER, fixture.key(), unspecified)).code());
            var wrong = new AfterSalesOpenRequestDTO(order.id(), "REFUND_ONLY", quantities, false, "途中破损", evidence,
                    null,
                    "unrelated");
            assertEquals("INVALID_REFUND_SHIPMENT", assertThrows(BusinessException.class,
                    () -> fixture.after.open(BUYER, fixture.key(), wrong)).code());
            assertEquals(0, fixture.get(TradeOrder.class, order.id()).refundBudget().held());
            String key = fixture.key();
            var selected = new AfterSalesOpenRequestDTO(order.id(), "REFUND_ONLY", quantities, false, "途中破损", evidence,
                    null,
                    second.id());
            var after = fixture.after.open(BUYER, key, selected);
            assertEquals(second.id(), after.refundTarget().shipmentByLine().get(lineId));
            assertEquals(after, fixture.after.open(BUYER, key, selected));
            var changed = new AfterSalesOpenRequestDTO(order.id(), "REFUND_ONLY", quantities, false, "途中破损", evidence,
                    null,
                    first.id());
            assertEquals("IDEMPOTENCY_CONFLICT", assertThrows(BusinessException.class,
                    () -> fixture.after.open(BUYER, key, changed)).code());
            fixture.after.review(SELLER, fixture.key(), new AfterSalesReviewRequestDTO(after.id(), true, "核实"));
            var refund = fixture.after.requestRefund(SELLER, fixture.key(), new AfterSalesIdRequestDTO(after.id()));
            fixture.after.confirmRefund(FINANCE, fixture.key(),
                    new RefundConfirmRequestDTO(refund.id(), "RF-PARCEL", refund.amountCents()));
            assertEquals(Map.of(), fixture.get(Shipment.class, first.id()).inTransitRefunded());
            assertEquals(quantities, fixture.get(Shipment.class, second.id()).inTransitRefunded());
            assertEquals("OVER_RECEIPT", assertThrows(BusinessException.class,
                    () -> fixture.fulfill.receive(BUYER, fixture.key(),
                            new ReceiveRequestDTO(second.id(), Map.of(lineId, 2))))
                    .code());
            fixture.fulfill.receive(BUYER, fixture.key(), new ReceiveRequestDTO(first.id(), Map.of(lineId, 2)));
            assertEquals("RECEIVED",
                    fixture.fulfill.receive(BUYER, fixture.key(), new ReceiveRequestDTO(second.id(), quantities))
                            .state());
            assertEquals("COMPLETED", fixture.get(TradeOrder.class, order.id()).state());
        }
    }
}
