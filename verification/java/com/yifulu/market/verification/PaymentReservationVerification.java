package com.yifulu.market.verification;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.List;
import static com.yifulu.market.verification.CoreVerification.*;

final class PaymentReservationVerification {
    static void deadlineAndReversal(Fixture f) {
        var offer = f.offer(1, 1, 5);
        var onTime = f.order(offer.id(), 2);
        var late = f.order(offer.id(), 2);
        var first = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(onTime.id(), "TEST"));
        var second = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(late.id(), "TEST"));
        f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(onTime.id()));
        f.pay.cancel(BUYER, f.key(), new ScalarRequests.OrderId(late.id()));
        f.time.value = onTime.expiresAt();
        var timelyFact = new ScalarRequests.TestPayment(first.id(), first.amountCents(), first.payeeRef(), f.key());
        f.pay.testConfirm(FINANCE, f.key(), timelyFact);
        f.pay.testConfirm(FINANCE, f.key(), timelyFact);
        eq(f.get(StockReservation.class, onTime.id()).state(), "CONFIRMED");
        eq(f.get(TradeOrder.class, onTime.id()).paymentState(), "PAID");
        f.time.value = late.expiresAt().plusNanos(1);
        var lateFact = new ScalarRequests.TestPayment(second.id(), second.amountCents(), second.payeeRef(), f.key());
        f.pay.testConfirm(FINANCE, f.key(), lateFact);
        eq(f.get(TradeOrder.class, late.id()).state(), "PAYMENT_EXCEPTION");
        eq(f.get(StockReservation.class, late.id()).state(), "RELEASED");
        var stock = f.get(InventoryItem.class, offer.id());
        eq(stock.reserved(), 0);
        eq(stock.sold(), 2);
        var refund = f.after.resolveLatePayment(FINANCE, f.key(),
                new ScalarRequests.LatePaymentRefund(late.id(), "late"));
        var confirm = new ScalarRequests.RefundConfirm(refund.id(), f.key(), refund.amountCents());
        f.after.confirmRefund(FINANCE_CHECKER, f.key(), confirm);
        f.after.confirmRefund(FINANCE_CHECKER, f.key(), confirm);
        eq(f.get(PaymentOrder.class, second.id()).refundedCents(), late.totalCents());
        eq(f.get(StockReservation.class, late.id()).state(), "RELEASED");
        var finalStock = f.get(InventoryItem.class, offer.id());
        eq(finalStock.reserved(), 0);
        eq(finalStock.sold(), 2);
        eq(finalStock.available(), 3);
    }

    static void secondLineFailure(Fixture f) {
        var first = f.offer(1, 1, 5);
        var second = f.offer(1, 1, 5);
        var quote = f.checkout.preview(BUYER, f.key(), new Commands.Preview(List.of(
                new Commands.Selection(first.id(), 2, ""), new Commands.Selection(second.id(), 2, "")),
                delivery("SHIP")));
        var order = f.checkout.place(BUYER, f.key(), new ScalarRequests.PlaceOrder(quote.id()));
        var payment = f.pay.create(BUYER, f.key(), new ScalarRequests.PaymentCreate(order.id(), "TEST"));
        var ids = order.lines().stream().map(OrderLine::stockId).sorted().toList();
        var firstBefore = f.get(InventoryItem.class, ids.get(0));
        f.db.transact(tx -> {
            var stock = tx.getForUpdate(InventoryItem.class, ids.get(1));
            tx.save(stock.release(2), stock.version());
            return null;
        });
        String key = f.key();
        var fact = new ScalarRequests.TestPayment(payment.id(), payment.amountCents(), payment.payeeRef(), f.key());
        reject("RESERVATION_MISMATCH", () -> f.pay.testConfirm(FINANCE, key, fact));
        eq(f.get(InventoryItem.class, ids.get(0)), firstBefore);
        eq(f.get(PaymentOrder.class, payment.id()), payment);
        eq(f.get(TradeOrder.class, order.id()), order);
        eq(f.get(StockReservation.class, order.id()).state(), "RESERVED");
        var claimKey = f.s.security.hash("TEST:" + payment.payeeRef() + ":" + fact.providerTradeNo());
        yes(f.db.transact(tx -> tx.claimOwner("paymentProvider", claimKey)).isEmpty());
        f.db.transact(tx -> {
            var stock = tx.getForUpdate(InventoryItem.class, ids.get(1));
            tx.save(stock.reserve(2), stock.version());
            return null;
        });
        f.pay.testConfirm(FINANCE, key, fact);
        f.pay.testConfirm(FINANCE, key, fact);
        for (var id : ids) {
            var stock = f.get(InventoryItem.class, id);
            eq(stock.reserved(), 0);
            eq(stock.available(), 3);
            eq(stock.sold(), 2);
        }
    }
}
