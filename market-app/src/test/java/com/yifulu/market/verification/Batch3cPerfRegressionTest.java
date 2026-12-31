package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.cart.CartBatchChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartItemMutationRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.identity.AccountDeleteRequestDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRejectRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatPaySimulator;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.types.BusinessException;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.cache.Cache;
import org.springframework.cache.concurrent.ConcurrentMapCacheManager;

/**
 * Wave 2 / PR-E2 回归测试：覆盖精准缓存驱逐、batchCart、微信补偿跳过未 prepay 但保留 CLOSING、账号注销阻断边界。
 */
class Batch3cPerfRegressionTest {

    @Test
    void targetedCacheEvictionPreservesListAndPortalHomeUntilStockFlips() {
        try (var f = new MarketTestWorld()) {
            var target = f.offer(1, 1, 20);
            var unrelated = f.offer(1, 1, 20);
            var cacheManager = new ConcurrentMapCacheManager(
                    MarketCacheNames.CATEGORIES,
                    MarketCacheNames.SHOP,
                    MarketCacheNames.CATALOG_DETAIL,
                    MarketCacheNames.CATALOG_LIST,
                    MarketCacheNames.PORTAL_HOME);
            Cache detailCache = cacheManager.getCache(MarketCacheNames.CATALOG_DETAIL);
            Cache listCache = cacheManager.getCache(MarketCacheNames.CATALOG_LIST);
            Cache portalHomeCache = cacheManager.getCache(MarketCacheNames.PORTAL_HOME);
            assertNotNull(detailCache);
            assertNotNull(listCache);
            assertNotNull(portalHomeCache);

            detailCache.put(target.id(), "detail-target");
            detailCache.put(unrelated.id(), "detail-unrelated");
            listCache.put("list-key", "list-val");
            portalHomeCache.put("home-key", "home-val");

            // 1) 未触发售罄翻转的库存扣减（20 -> 15）：仅精准驱逐 target 详情，保留无关详情、列表与首页缓存
            InventoryItem before = f.get(InventoryItem.class, target.id());
            var adjustCmd = new StockAdjustRequestDTO(target.id(), before.version(), -5, "盘点微调");
            InventoryItem afterPartial = f.inventory.stock(SELLER, f.key(), adjustCmd);
            var partialHint = f.db.readOnly(tx -> MarketCacheNames.resolveEvictionHint(
                    tx, CommandId.INVENTORY_ADJUST.receiptAction(), afterPartial, adjustCmd,
                    afterPartial.id(), f.clock.instant()));
            MarketCacheNames.evictAfterCommand(
                    cacheManager, CommandId.INVENTORY_ADJUST.receiptAction(), afterPartial, afterPartial.id(),
                    afterPartial.merchantId(), partialHint);

            assertNull(detailCache.get(target.id()), "受影响商品详情必须被精准驱逐");
            assertNotNull(detailCache.get(unrelated.id()), "无关商品详情不应被误清空");
            assertNotNull(listCache.get("list-key"), "未翻转可售态时 CATALOG_LIST 应保留");
            assertNotNull(portalHomeCache.get("home-key"), "未翻转可售态时 PORTAL_HOME 应保留");

            // 2) 触发售罄翻转的库存扣减（15 -> 0）：必须同时清空 CATALOG_LIST 与 PORTAL_HOME
            detailCache.put(target.id(), "detail-target-2");
            var soldOutCmd = new StockAdjustRequestDTO(target.id(), afterPartial.version(), -15, "售罄清零");
            InventoryItem afterSoldOut = f.inventory.stock(SELLER, f.key(), soldOutCmd);
            var soldOutHint = f.db.readOnly(tx -> MarketCacheNames.resolveEvictionHint(
                    tx, CommandId.INVENTORY_ADJUST.receiptAction(), afterSoldOut, soldOutCmd,
                    afterSoldOut.id(), f.clock.instant()));
            MarketCacheNames.evictAfterCommand(
                    cacheManager, CommandId.INVENTORY_ADJUST.receiptAction(), afterSoldOut, afterSoldOut.id(),
                    afterSoldOut.merchantId(), soldOutHint);

            assertNull(detailCache.get(target.id()));
            assertNull(listCache.get("list-key"), "售罄翻转必须清空 CATALOG_LIST");
            assertNull(portalHomeCache.get("home-key"), "售罄翻转必须清空 PORTAL_HOME");
        }
    }

    @Test
    void paymentConfirmEvictsListAndPortalHomeWhenReservedFlipsToSoldOut() {
        try (var f = new MarketTestWorld()) {
            var soldOutOffer = f.offer(1, 1, 5);
            var remainingOffer = f.offer(1, 1, 10);
            var cacheManager = new ConcurrentMapCacheManager(
                    MarketCacheNames.CATEGORIES,
                    MarketCacheNames.SHOP,
                    MarketCacheNames.CATALOG_DETAIL,
                    MarketCacheNames.CATALOG_LIST,
                    MarketCacheNames.PORTAL_HOME);
            Cache detailCache = cacheManager.getCache(MarketCacheNames.CATALOG_DETAIL);
            Cache listCache = cacheManager.getCache(MarketCacheNames.CATALOG_LIST);
            Cache portalHomeCache = cacheManager.getCache(MarketCacheNames.PORTAL_HOME);
            assertNotNull(detailCache);
            assertNotNull(listCache);
            assertNotNull(portalHomeCache);

            // 1) 仍有剩余可售库存的订单确认付款：保留 CATALOG_LIST 与 PORTAL_HOME，仅驱逐详情
            TradeOrder partialOrder = f.order(remainingOffer.id(), 5);
            detailCache.put(remainingOffer.id(), "detail-remaining");
            listCache.put("list-key", "list-val");
            portalHomeCache.put("home-key", "home-val");
            PaymentOrder partialPaid = f.paid(partialOrder);
            var partialHint = f.db.readOnly(tx -> MarketCacheNames.resolveEvictionHint(
                    tx, CommandId.PAYMENT_TEST_CONFIRM.receiptAction(), partialPaid, null,
                    partialPaid.id(), f.clock.instant()));
            MarketCacheNames.evictAfterCommand(
                    cacheManager, CommandId.PAYMENT_TEST_CONFIRM.receiptAction(), partialPaid, partialPaid.id(),
                    partialPaid.merchantId(), partialHint);
            assertNull(detailCache.get(remainingOffer.id()));
            assertNotNull(listCache.get("list-key"), "仍有足够可售库存时不应清空 CATALOG_LIST");
            assertNotNull(portalHomeCache.get("home-key"), "仍有足够可售库存时不应清空 PORTAL_HOME");

            // 2) 全量预占（RESERVED）后确认付款翻转至 SOLD_OUT（available==0 && reserved==0）：必须同步清空列表与首页
            TradeOrder exhaustOrder = f.order(soldOutOffer.id(), 5);
            detailCache.put(soldOutOffer.id(), "detail-sold-out");
            listCache.put("list-key", "list-val-2");
            portalHomeCache.put("home-key", "home-val-2");
            PaymentOrder exhaustPaid = f.paid(exhaustOrder);
            var soldOutHint = f.db.readOnly(tx -> MarketCacheNames.resolveEvictionHint(
                    tx, CommandId.PAYMENT_TEST_CONFIRM.receiptAction(), exhaustPaid, null,
                    exhaustPaid.id(), f.clock.instant()));
            MarketCacheNames.evictAfterCommand(
                    cacheManager, CommandId.PAYMENT_TEST_CONFIRM.receiptAction(), exhaustPaid, exhaustPaid.id(),
                    exhaustPaid.merchantId(), soldOutHint);
            assertNull(detailCache.get(soldOutOffer.id()));
            assertNull(listCache.get("list-key"), "RESERVED -> SOLD_OUT 付款确认必须清空 CATALOG_LIST");
            assertNull(portalHomeCache.get("home-key"), "RESERVED -> SOLD_OUT 付款确认必须清空 PORTAL_HOME");
        }
    }

    @Test
    void batchCartMutatesMultipleListingsAtomically() {
        try (var f = new MarketTestWorld()) {
            var o1 = f.offer(1, 1, 50);
            var o2 = f.offer(2, 1, 50);
            var o3 = f.offer(1, 1, 50);

            var added = f.cart.batchCart(BUYER, f.key(), new CartBatchChangeRequestDTO(
                    List.of(
                            new CartItemMutationRequestDTO(o1.id(), 3, null, true),
                            new CartItemMutationRequestDTO(o2.id(), 4, null, false),
                            new CartItemMutationRequestDTO(o3.id(), 2, null, true)),
                    null));
            assertEquals(3, added.items().size());

            var updated = f.cart.batchCart(BUYER, f.key(), new CartBatchChangeRequestDTO(
                    List.of(
                            new CartItemMutationRequestDTO(o1.id(), 5, null, true),
                            new CartItemMutationRequestDTO(o2.id(), 0, null, false)),
                    added.version()));
            assertEquals(2, updated.items().size());
            var qtyById = Map.of(
                    updated.items().get(0).listingId(), updated.items().get(0).quantity(),
                    updated.items().get(1).listingId(), updated.items().get(1).quantity());
            assertEquals(5, qtyById.get(o1.id()));
            assertEquals(2, qtyById.get(o3.id()));
        }
    }

    @Test
    void wechatCompensationSkipsUnpreparedPendingPaymentButStillClosesClosingOrder(@TempDir Path tempDir) {
        try (var f = new MarketTestWorld()) {
            var simulator = new WechatPaySimulator(tempDir.resolve("wx-sim.json"), f.json, f.clock);
            Set<String> queriedOutTradeNos = ConcurrentHashMap.newKeySet();
            WechatPayPort spyPort = new WechatPayPort() {
                @Override
                public boolean configured(String merchantId, String payeeRef) {
                    return simulator.configured(merchantId, payeeRef);
                }

                @Override
                public Prepay prepay(PayRequest request) {
                    return simulator.prepay(request);
                }

                @Override
                public NativePrepay prepayNative(NativePayRequest request) {
                    return simulator.prepayNative(request);
                }

                @Override
                public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
                    queriedOutTradeNos.add(outTradeNo);
                    return simulator.query(merchantId, payeeRef, outTradeNo);
                }

                @Override
                public void close(String merchantId, String payeeRef, String outTradeNo) {
                    simulator.close(merchantId, payeeRef, outTradeNo);
                }

                @Override
                public RefundFact refund(RefundRequest request) {
                    return simulator.refund(request);
                }

                @Override
                public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
                    return simulator.queryRefund(merchantId, payeeRef, outRefundNo);
                }

                @Override
                public Notification notification(String accountKey, Map<String, String> headers, String rawBody) {
                    return simulator.notification(accountKey, headers, rawBody);
                }
            };
            var payWithSpy = new PaymentCases(f.s, spyPort, TransactionalPaymentReservationRepository::new);
            var wechat = new WechatPaymentCases(f.s, payWithSpy, f.after, spyPort);

            var offer = f.offer(1, 1, 20);
            TradeOrder unpreparedPending = f.order(offer.id(), 1);
            TradeOrder preparedPending = f.order(offer.id(), 1);
            TradeOrder closingUnprepared = f.order(offer.id(), 1);

            PaymentOrder payUnprepared = payWithSpy.create(
                    BUYER, f.key(), new PaymentCreateRequestDTO(unpreparedPending.id(), "WECHAT"));
            PaymentOrder payPrepared = payWithSpy.create(
                    BUYER, f.key(), new PaymentCreateRequestDTO(preparedPending.id(), "WECHAT"));
            PaymentOrder payClosing = payWithSpy.create(
                    BUYER, f.key(), new PaymentCreateRequestDTO(closingUnprepared.id(), "WECHAT"));

            // 仅对 preparedPending 发起微信 Native 预下单
            wechat.prepareNative(BUYER, payPrepared.id());

            // 将 closingUnprepared 置为 CLOSING（保持 prepayRequestedAt == null，模拟超时关单前未预下单）
            f.db.transact(tx -> {
                TradeOrder current = tx.get(TradeOrder.class, closingUnprepared.id());
                tx.save(current.closing(), current.version());
                return null;
            });

            String outUnprepared = f.s.security().hash(payUnprepared.id()).substring(0, 32);
            String outPrepared = f.s.security().hash(payPrepared.id()).substring(0, 32);
            String outClosing = f.s.security().hash(payClosing.id()).substring(0, 32);

            Map<String, Integer> result = wechat.sweep();
            assertEquals(2, result.get("checked"), "应仅检查已 prepay 的 PENDING 订单与 CLOSING 订单");
            assertEquals(0, result.get("failures"));
            assertTrue(!queriedOutTradeNos.contains(outUnprepared),
                    "PENDING_PAYMENT 且 prepayRequestedAt==null 必须跳过微信外呼");
            assertTrue(queriedOutTradeNos.contains(outPrepared),
                    "已 prepay 的 PENDING_PAYMENT 必须外呼微信查单");
            assertTrue(queriedOutTradeNos.contains(outClosing),
                    "CLOSING 订单即使 prepayRequestedAt==null 也必须走完整微信查单/关单闭环");
            assertEquals(TradeOrderState.CANCELLED, f.get(TradeOrder.class, closingUnprepared.id()).stateEnum(),
                    "CLOSING 订单经微信双查确认未创建后应安全关闭并释放库存");
        }
    }

    @Test
    void deleteAccountBlocksActiveObligationsAndAllowsTerminalOnlyHistory() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            var offer = f.offer(1, 1, 20);

            // 1) 完成一笔历史订单（终态 COMPLETED）
            TradeOrder completedOrder = f.order(offer.id(), 1);
            f.paid(completedOrder);
            String lineId = completedOrder.lines().get(0).lineId();
            var shp = f.ship(completedOrder, 1);
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shp.id(), Map.of(lineId, 1)));
            assertEquals(TradeOrderState.COMPLETED, f.get(TradeOrder.class, completedOrder.id()).stateEnum());

            // 2) 存在在途待支付订单 -> 阻断注销
            TradeOrder activeOrder = f.order(offer.id(), 1);
            BusinessException orderBlock = assertThrows(BusinessException.class, () -> f.identity.deleteAccount(
                    BUYER, f.key(), new AccountDeleteRequestDTO("DELETE")));
            assertEquals(IdentityErrorCode.ACCOUNT_HAS_ACTIVE_OBLIGATIONS.code(), orderBlock.code());

            // 取消在途订单后，发起待开票申请（REQUESTED） -> 仍应阻断注销
            f.pay.cancel(BUYER, f.key(), new OrderIdRequestDTO(activeOrder.id()));
            var invProf = f.invoices.saveProfile(BUYER, f.key(), new InvoiceProfileSaveRequestDTO(
                    null, "NORMAL", "PERSONAL", "测试个人", "", "buyer@example.com", "", "", "", ""));
            var invReq = f.invoices.request(BUYER, f.key(),
                    InvoiceRequestCreateRequestDTO.fromProfile(completedOrder.id(), invProf.id()));
            BusinessException invoiceBlock = assertThrows(BusinessException.class, () -> f.identity.deleteAccount(
                    BUYER, f.key(), new AccountDeleteRequestDTO("DELETE")));
            assertEquals(IdentityErrorCode.ACCOUNT_HAS_ACTIVE_OBLIGATIONS.code(), invoiceBlock.code());

            // 3) 财务驳回开票使其进入终态 REJECTED 后，仅剩终态历史记录 -> 允许注销
            f.invoices.reject(FINANCE, f.key(), new InvoiceRejectRequestDTO(invReq.id(), "测试驳回"));
            var deleted = f.identity.deleteAccount(BUYER, f.key(), new AccountDeleteRequestDTO("DELETE"));
            assertTrue(deleted.login().startsWith("deleted_"));
        }
    }
}
