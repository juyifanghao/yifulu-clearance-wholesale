package com.yifulu.market.verification;

import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.VoucherSubmitRequestDTO;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.cases.trade.OrderShipments;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 锁定 {@link com.yifulu.market.cases.operations.ReliabilityJobs#expire()} 的全部订单超时分支、锁获取顺序与单单异常隔离：
 * 1) 无支付单 / TEST 待支付（非 live）/ 银行转账无回单 → 关支付单并取消释放库存；
 * 2) 银行转账已传回单 / 微信待支付 → 进入 CLOSING 并发 ORDER_CLOSE_REQUESTED，不提前释放库存，二次扫描保持 CLOSING；
 * 3) 锁序严格保持 TradeOrder -> PaymentOrder；单笔异常不影响同批其余超时订单处理。
 */
class ReliabilityJobsExpiryComplexityBehaviorTest {

    @Test
    void expireCoversAllPaymentBranchesLockOrderAndSecondPassIdempotency() {
        List<String> lockLog = new ArrayList<>();
        AtomicReference<String> failOrderId = new AtomicReference<>();
        var memory = new MemoryUnitOfWork();
        CatalogUnitOfWork uow = instrument(memory, lockLog, failOrderId);

        try (var f = new MarketTestWorld(uow, Settings.local())) {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 20);
            String stockId = f.get(Listing.class, offer.id()).stockId();

            TradeOrder noPayOrder = f.order(offer.id(), 2);
            TradeOrder testPayOrder = f.order(offer.id(), 2);
            TradeOrder bankNoVoucherOrder = f.order(offer.id(), 2);
            TradeOrder bankWithVoucherOrder = f.order(offer.id(), 2);
            TradeOrder wechatOrder = f.order(offer.id(), 2);

            f.pay.create(MarketTestWorld.BUYER, f.key(),
                    new PaymentCreateRequestDTO(testPayOrder.id(), "TEST"));
            f.pay.create(MarketTestWorld.BUYER, f.key(),
                    new PaymentCreateRequestDTO(bankNoVoucherOrder.id(), "BANK"));
            PaymentOrder bankPayWithVoucher = f.pay.create(MarketTestWorld.BUYER, f.key(),
                    new PaymentCreateRequestDTO(bankWithVoucherOrder.id(), "BANK"));
            var voucherProof = f.proof(MarketTestWorld.BUYER, "PAYMENT");
            f.pay.voucher(MarketTestWorld.BUYER, f.key(),
                    new VoucherSubmitRequestDTO(bankPayWithVoucher.id(), List.of(voucherProof.id()), "已转账回单"));
            f.db.transact(tx -> {
                tx.save(new PaymentOrder("pay_" + wechatOrder.id(), 0, MarketTestWorld.BUYER.userId(),
                        wechatOrder.merchantId(), wechatOrder.id(), "WECHAT", wechatOrder.payeeRef(),
                        wechatOrder.totalCents(), "PENDING", null, null, 0), -1);
                return null;
            });

            assertEquals(10, f.get(InventoryItem.class, stockId).reserved());

            // 推进时间超过订单及银行水单预占超时窗口
            f.time.add(10 * 24 * 3600);
            lockLog.clear();

            int firstChanged = f.jobs.expire();
            assertEquals(5, firstChanged);

            // 锁序守恒：每笔超时订单必须先锁 TradeOrder 再锁 PaymentOrder
            for (TradeOrder order : List.of(
                    noPayOrder, testPayOrder, bankNoVoucherOrder, bankWithVoucherOrder, wechatOrder)) {
                int orderLockIdx = lockLog.indexOf("TradeOrder:" + order.id());
                int payLockIdx = lockLog.indexOf("PaymentOrder:pay_" + order.id());
                assertTrue(orderLockIdx >= 0, "expected TradeOrder lock for " + order.id());
                assertTrue(payLockIdx > orderLockIdx,
                        "expected PaymentOrder lock strictly after TradeOrder lock for " + order.id());
            }

            // 3 笔应取消并释放 6 件预占库存
            assertEquals(TradeOrderState.CANCELLED, f.get(TradeOrder.class, noPayOrder.id()).stateEnum());
            assertEquals(TradeOrderState.CANCELLED, f.get(TradeOrder.class, testPayOrder.id()).stateEnum());
            assertTrue(f.get(PaymentOrder.class, "pay_" + testPayOrder.id()).isClosed());
            assertEquals(TradeOrderState.CANCELLED, f.get(TradeOrder.class, bankNoVoucherOrder.id()).stateEnum());
            assertTrue(f.get(PaymentOrder.class, "pay_" + bankNoVoucherOrder.id()).isClosed());

            // 2 笔存在外部待确认风险（银行已传回单 / 微信待支付）：转 CLOSING 且保持预占库存 4 件
            assertEquals(TradeOrderState.CLOSING, f.get(TradeOrder.class, bankWithVoucherOrder.id()).stateEnum());
            assertTrue(f.get(PaymentOrder.class, "pay_" + bankWithVoucherOrder.id()).isPending());
            assertEquals(TradeOrderState.CLOSING, f.get(TradeOrder.class, wechatOrder.id()).stateEnum());
            assertTrue(f.get(PaymentOrder.class, "pay_" + wechatOrder.id()).isPending());
            assertEquals(4, f.get(InventoryItem.class, stockId).reserved());

            // 校验 ORDER_CLOSE_REQUESTED 事件对两笔 CLOSING 订单均已直写站内信
            List<String> closeRequestedOrderIds = memory.allInboxEntries()
                    .stream()
                    .filter(evt -> OutboxEventType.ORDER_CLOSE_REQUESTED.eventCode().equals(evt.eventType()))
                    .map(InboxEntry::targetId)
                    .toList();
            assertTrue(closeRequestedOrderIds.contains(bankWithVoucherOrder.id()));
            assertTrue(closeRequestedOrderIds.contains(wechatOrder.id()));

            // 二次扫描：两笔 CLOSING 订单外部结果未知，不得误取消或重复释放
            int secondChanged = f.jobs.expire();
            assertEquals(0, secondChanged);
            assertEquals(TradeOrderState.CLOSING, f.get(TradeOrder.class, bankWithVoucherOrder.id()).stateEnum());
            assertEquals(TradeOrderState.CLOSING, f.get(TradeOrder.class, wechatOrder.id()).stateEnum());
            assertEquals(4, f.get(InventoryItem.class, stockId).reserved());
        }
    }

    @Test
    void expireIsolatesPerOrderExceptionSoOtherExpiredOrdersStillReleaseStock() {
        List<String> lockLog = new ArrayList<>();
        AtomicReference<String> failOrderId = new AtomicReference<>();
        var memory = new MemoryUnitOfWork();
        CatalogUnitOfWork uow = instrument(memory, lockLog, failOrderId);

        try (var f = new MarketTestWorld(uow, Settings.local())) {
            var offer = f.offer(1, 1, 10);
            String stockId = f.get(Listing.class, offer.id()).stockId();

            TradeOrder brokenOrder = f.order(offer.id(), 3);
            TradeOrder healthyOrder = f.order(offer.id(), 2);
            assertEquals(5, f.get(InventoryItem.class, stockId).reserved());

            f.time.add(48 * 3600);
            failOrderId.set(brokenOrder.id());

            int changed = f.jobs.expire();
            assertEquals(1, changed);
            assertEquals(TradeOrderState.PENDING_PAYMENT, f.get(TradeOrder.class, brokenOrder.id()).stateEnum());
            assertEquals(TradeOrderState.CANCELLED, f.get(TradeOrder.class, healthyOrder.id()).stateEnum());
            assertEquals(3, f.get(InventoryItem.class, stockId).reserved());
        }
    }

    @Test
    void expireAdvancesKeysetCursorPastFrozenHeadBatchAndUsesIndexedOrderLookups() {
        var memory = new MemoryUnitOfWork();
        try (var f = new MarketTestWorld(memory, Settings.local())) {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 20);
            TradeOrder frozenOrder = f.order(offer.id(), 2);
            f.paid(frozenOrder);
            f.refund(frozenOrder, 1);
            TradeOrder healthyOrder = f.order(offer.id(), 2);
            f.paid(healthyOrder);
            f.time.add(3600);
            Shipment trailing = f.ship(healthyOrder, 2);
            Instant baseShipped = trailing.shippedAt().minusSeconds(1000);
            String lineId = frozenOrder.lines().get(0).lineId();
            f.db.transact(tx -> {
                for (int i = 0; i < 200; i++) {
                    tx.save(new Shipment("shp_frozen_" + String.format("%03d", i), 0L, frozenOrder.ownerId(),
                            frozenOrder.merchantId(), frozenOrder.id(), DeliveryMethod.SHIP, Map.of(lineId, 1),
                            Map.of(), "SF", "TRK" + i, "", null, "", ShipmentState.SHIPPED.name(),
                            FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL", "SF", "", 0, "", "",
                            Map.of(), Set.of(), baseShipped.plusSeconds(i)), -1);
                }
                return null;
            });
            f.time.add(16 * 24 * 3600);
            f.jobs.expire();
            assertEquals(ShipmentState.RECEIVED, f.get(Shipment.class, trailing.id()).stateEnum());
            assertEquals(ShipmentState.SHIPPED, f.get(Shipment.class, "shp_frozen_000").stateEnum());
            TradeOrder bankOrder = f.order(offer.id(), 1);
            PaymentOrder bankPay = f.pay.create(
                    MarketTestWorld.BUYER, f.key(), new PaymentCreateRequestDTO(bankOrder.id(), "BANK"));
            f.pay.voucher(MarketTestWorld.BUYER, f.key(), new VoucherSubmitRequestDTO(
                    bankPay.id(), List.of(f.proof(MarketTestWorld.BUYER, "PAYMENT").id()), "bank-ref"));
            memory.readOnly(tx -> {
                ReadRepository noScan = (ReadRepository) Proxy.newProxyInstance(ReadRepository.class.getClassLoader(),
                        new Class<?>[]{ReadRepository.class}, (p, m, a) -> {
                            if ("query".equals(m.getName()))
                                throw new AssertionError("unexpected query()");
                            return m.invoke(tx, a);
                        });
                assertEquals(1, OrderShipments.list(noScan, healthyOrder).size());
                assertTrue(f.pay.hasSubmittedVoucher(noScan, bankPay));
                return null;
            });
        }
    }

    private static CatalogUnitOfWork instrument(
            CatalogUnitOfWork delegate, List<String> lockLog, AtomicReference<String> failOrderId) {
        return new MemoryUnitOfWork.DelegatingUnitOfWork(delegate) {
            @Override
            public <T> T transact(Function<Repository, T> work) {
                return delegate.transact(tx -> work.apply(proxyRepo(tx, lockLog, failOrderId)));
            }
        };
    }

    private static Repository proxyRepo(
            Repository delegate, List<String> lockLog, AtomicReference<String> failOrderId) {
        return (Repository) Proxy.newProxyInstance(
                Repository.class.getClassLoader(),
                new Class<?>[]{Repository.class},
                (proxy, method, args) -> {
                    String name = method.getName();
                    if (("getForUpdate".equals(name) || "findForUpdate".equals(name))
                            && args != null && args.length == 2 && args[0] instanceof Class<?> type) {
                        String key = type.getSimpleName() + ":" + args[1];
                        lockLog.add(key);
                        if (type == TradeOrder.class && String.valueOf(args[1]).equals(failOrderId.get())) {
                            throw new IllegalStateException("synthetic per-order lock failure");
                        }
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (InvocationTargetException ex) {
                        throw ex.getTargetException();
                    }
                });
    }
}
