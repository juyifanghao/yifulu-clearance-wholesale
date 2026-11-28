package com.yifulu.market.cases;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.operations.model.aggregate.Records.*;
import java.util.*;
import java.util.function.Consumer;
/** 可信调度器入口，不接受客户端操作者伪造。持久化本地通知，不冒充已集成 MQ。 */
public final class ReliabilityJobs {
    private final CaseSupport s;
    private final PaymentCases payments;
    private final Consumer<OutboxEvent> beforeDelivery;
    private WechatShippingSyncCases wechatShipping;
    public void attachWechatShipping(WechatShippingSyncCases service) {
        this.wechatShipping = service;
    }
    private static final Actor SYSTEM = new Actor("system-scheduler");
    public ReliabilityJobs(CaseSupport s, PaymentCases payments) {
        this(s, payments, e -> {
        });
    }
    public ReliabilityJobs(CaseSupport s, PaymentCases payments, Consumer<OutboxEvent> beforeDelivery) {
        this.s = s;
        this.payments = payments;
        this.beforeDelivery = beforeDelivery;
    }
    private String dispatchCursor = null;
    public synchronized int dispatch() {
        var page = s.uow.readOnly(
                tx -> tx.query(OutboxEvent.class, new Repository.Query(null, null, "NEW", dispatchCursor, 100)));
        dispatchCursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        var ids = page.stream().filter(e -> !e.nextAttemptAt().isAfter(s.now())).map(OutboxEvent::id).toList();
        int delivered = 0;
        for (String id : ids) {
            try {
                s.uow.transact(tx -> {
                    var e = tx.getForUpdate(OutboxEvent.class, id);
                    if (!e.state().equals("NEW") || e.nextAttemptAt().isAfter(s.now()))
                        return null;
                    beforeDelivery.accept(e);
                    var recipients = new TreeSet<String>();
                    String buyer = e.payload().getOrDefault("ownerId", "");
                    if (!buyer.isBlank())
                        recipients.add(buyer);
                    if (!e.merchantId().isBlank())
                        tx.find(Merchant.class, e.merchantId()).ifPresent(m -> recipients.add(m.ownerId()));
                    for (String user : recipients) {
                        String inboxId = s.security.hash(e.id() + ":" + user);
                        if (tx.find(InboxEntry.class, inboxId).isEmpty())
                            tx.save(new InboxEntry(inboxId, 0, user, e.merchantId(), e.eventType(), e.aggregateId(),
                                    e.occurredAt()), -1);
                    }
                    if (wechatShipping != null)
                        wechatShipping.enqueueFromOutbox(tx, e);
                    tx.save(e.sent(), e.version());
                    return null;
                });
                delivered++;
            } catch (RuntimeException error) {
                s.log.error("job.outbox.delivery_failed", Map.of("outboxEventId", id), error);
                try {
                    s.uow.transact(tx -> {
                        var e = tx.getForUpdate(OutboxEvent.class, id);
                        if (e.state().equals("NEW"))
                            tx.save(e.failed(s.now()), e.version());
                        return null;
                    });
                } catch (RuntimeException markError) {
                    s.log.error("job.outbox.mark_failed_error", Map.of("outboxEventId", id), markError);
                }
            }
        }
        return delivered;
    }
    public synchronized int expire() {
        int changed = 0;
        for (String targetState : List.of("PENDING_PAYMENT", "CLOSING")) {
            String cursor = null;
            do {
                final String after = cursor;
                var page = s.uow.readOnly(tx -> tx.query(TradeOrder.class,
                        new Repository.Query(null, null, targetState, after, 100)));
                var ids = page.stream().filter(o -> !s.now().isBefore(o.expiresAt())).map(TradeOrder::id).toList();
                for (String id : ids) {
                    try {
                        boolean did = s.uow.transact(tx -> {
                            var order = tx.getForUpdate(TradeOrder.class, id);
                            if (!order.state().equals(targetState) || s.now().isBefore(order.expiresAt()))
                                return false;
                            var p = tx.findForUpdate(PaymentOrder.class, "pay_" + order.id());
                            if (p.isEmpty() || p.get().state().equals("CLOSED")) {
                                payments.cancelAndRelease(tx, SYSTEM, order);
                                return true;
                            }
                            if (p.get().channel().equals("TEST") && !s.settings.liveMode()
                                    && p.get().state().equals("PENDING")) {
                                tx.save(p.get().close(), p.get().version());
                                payments.cancelAndRelease(tx, SYSTEM, order);
                                return true;
                            }
                            if (p.get().channel().equals("BANK") && p.get().state().equals("PENDING")
                                    && !payments.hasVoucherSubmitted(tx, p.get())) {
                                tx.save(p.get().close(), p.get().version());
                                payments.cancelAndRelease(tx, SYSTEM, order);
                                return true;
                            }
                            if (targetState.equals("PENDING_PAYMENT") && p.get().state().equals("PENDING")) {
                                var closing = order.closing();
                                tx.save(closing, order.version());
                                s.emit(tx, SYSTEM, "OrderCloseRequested", closing);
                                return true;
                            }
                            return false;
                        });
                        if (did)
                            changed++;
                    } catch (RuntimeException error) {
                        s.log.error("job.expire.order_failed", Map.of("orderId", id), error);
                    }
                }
                cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
            } while (cursor != null);
        }
        // 只对已驳回、申诉期届满的申请释放额度；商家未受理的申请不能自动判买家失败。
        String afterId = null;
        do {
            final String after = afterId;
            var page = s.uow.readOnly(
                    tx -> tx.query(AfterSalesCase.class, new Repository.Query(null, null, "REJECTED", after, 100)));
            var ids = page.stream().filter(a -> !s.now().isBefore(a.reviewDeadline())).map(AfterSalesCase::id)
                    .toList();
            for (String id : ids)
                try {
                    s.uow.transact(tx -> {
                        var peek = tx.get(AfterSalesCase.class, id);
                        var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                        var a = tx.getForUpdate(AfterSalesCase.class, id);
                        if (a.state().equals("REJECTED") && !s.now().isBefore(a.reviewDeadline())) {
                            tx.save(order.budget(order.refundBudget().release(a.allocation())), order.version());
                            var entry = new AfterSalesCase.TimelineEntry(s.now(), SYSTEM.userId(), "SYSTEM",
                                    "APPEAL_TIMEOUT_CLOSED", "CLOSED", "申诉期届满自动关闭并释放退款预算");
                            var closed = a.withdraw(entry);
                            tx.save(closed, a.version());
                            s.emit(tx, SYSTEM, "AfterSalesClosed", closed);
                        }
                        return null;
                    });
                } catch (RuntimeException error) {
                    s.log.error("job.expire.aftersales_failed", Map.of("afterSalesId", id), error);
                }
            afterId = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (afterId != null);
        return changed;
    }
}
