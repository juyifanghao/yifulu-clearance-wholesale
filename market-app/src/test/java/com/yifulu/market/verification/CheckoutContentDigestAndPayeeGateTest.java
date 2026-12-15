package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.OTHER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.delivery;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;

/**
 * P0-01（下单商品内容与逐行版本摘要校验）与 P0-02（商家可用收款渠道前置门禁）验收测试。
 */
class CheckoutContentDigestAndPayeeGateTest {

    @Test
    void samePriceClearanceDisclosureRevisionRejectsStaleExpectedPreviewIdWithZeroReservedStock() {
        try (var f = new MarketTestWorld()) {
            var buyerSession = f.identity.register("p001_clearance_buyer", "ClearancePass#1234");
            var buyerActor = new Actor(buyerSession.userId());
            var api = MockMvcApiDriver.of(f);

            ClearanceLot lot = f.lot("TAKE_ALL", 1);
            var previewCmd = new Commands.Preview(
                    List.of(new Commands.Selection(lot.id(), 1, "")), delivery("SHIP"));

            // 1. 买家首次试算清仓整批商品（10000 + 500 运费 = 10500）
            CheckoutQuote originalQuote = f.checkout.preview(buyerActor, previewCmd);
            assertEquals(10500L, originalQuote.totalCents());
            assertTrue(originalQuote.id().startsWith("preview_"));

            // 2. 商家保持同价（10000）与同运费（500）修改瑕疵披露并重审上架
            Disclosure updatedDisclosure = new Disclosure(
                    lot.disclosure().condition(),
                    "主板严重进水腐蚀，无法开机仅供拆件",
                    lot.disclosure().manufactureYear(),
                    lot.disclosure().publicLocation(),
                    lot.disclosure().images(),
                    lot.disclosure().handoverTerms(),
                    lot.disclosure().afterSalesTerms(),
                    lot.disclosure().policyVersion(),
                    lot.disclosure().ownershipDeclaration());
            ClearanceLot revised = f.listings.reviseClearance(SELLER, f.key(), new Commands.ClearanceRevise(
                    lot.id(),
                    lot.version(),
                    lot.title(),
                    lot.unitOrLotPriceCents(),
                    lot.negotiable(),
                    updatedDisclosure,
                    lot.deliveryMethods(),
                    lot.deliveryFeeCents(),
                    lot.expiresAt()));
            assertEquals(ListingState.PENDING_REVIEW.name(), revised.state());
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(lot.id(), revised.version(), true, "新瑕疵披露重审通过"));
            ClearanceLot republished = f.get(ClearanceLot.class, lot.id());
            assertEquals(ListingState.PUBLISHED.name(), republished.state());

            long receiptsBefore = f.count(CommandReceipt.class);

            // 3a. Java 直接携原 expectedPreviewId 下单 -> 必须抛 CHECKOUT_CHANGED_REPREVIEW，零库存预占、零建单
            BusinessException directEx = assertThrows(BusinessException.class,
                    () -> f.checkout.place(buyerActor, f.key(), new Commands.PlaceOrder(
                            previewCmd.selections(),
                            previewCmd.delivery(),
                            previewCmd.pickupPointId(),
                            previewCmd.fromCart(),
                            originalQuote.totalCents(),
                            originalQuote.id(),
                            null,
                            true)));
            assertSame(TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW, directEx.errorCode().orElseThrow());
            assertEquals("CHECKOUT_CHANGED_REPREVIEW", directEx.code());

            // 3b. HTTP POST /api/commands/order.place 携原 expectedPreviewId -> 409 CHECKOUT_CHANGED_REPREVIEW + REJECTED
            var httpResp = api.command("order.place", buyerSession.token(), f.key(),
                    new Commands.PlaceOrder(
                            previewCmd.selections(),
                            previewCmd.delivery(),
                            previewCmd.pickupPointId(),
                            previewCmd.fromCart(),
                            originalQuote.totalCents(),
                            originalQuote.id(),
                            null,
                            true));
            assertEquals(409, httpResp.status(), httpResp::bodyText);
            var httpBody = httpResp.jsonMap(f.json);
            assertEquals("CHECKOUT_CHANGED_REPREVIEW", httpBody.get("code"));
            assertEquals("REJECTED", httpBody.get("txOutcome"));

            InventoryItem stockAfterReject = f.get(InventoryItem.class, lot.stockId());
            assertEquals(1, stockAfterReject.onHand());
            assertEquals(0, stockAfterReject.reserved());
            assertEquals(1, stockAfterReject.available());
            assertEquals(0L, f.count(TradeOrder.class));
            assertEquals(0L, f.count(StockReservation.class));
            assertEquals(receiptsBefore, f.count(CommandReceipt.class));

            // 4. 买家重新 preview 确认新瑕疵后，新 expectedPreviewId 正常成交且快照包含最新瑕疵披露
            CheckoutQuote refreshedQuote = f.checkout.preview(buyerActor, previewCmd);
            assertEquals(originalQuote.totalCents(), refreshedQuote.totalCents());
            assertNotEquals(originalQuote.id(), refreshedQuote.id());

            var placedResp = api.command("order.place", buyerSession.token(), f.key(),
                    new Commands.PlaceOrder(
                            previewCmd.selections(),
                            previewCmd.delivery(),
                            previewCmd.pickupPointId(),
                            previewCmd.fromCart(),
                            refreshedQuote.totalCents(),
                            refreshedQuote.id(),
                            null,
                            true));
            assertEquals(200, placedResp.status(), placedResp::bodyText);
            String placedOrderId = String.valueOf(placedResp.dataMap(f.json).get("id"));
            TradeOrder placedOrder = f.get(TradeOrder.class, placedOrderId);
            assertTrue(placedOrder.lines().get(0).disclosureSnapshot().contains("主板严重进水腐蚀"));
            assertEquals(1, f.get(InventoryItem.class, lot.stockId()).reserved());
        }
    }

    @Test
    void wholesaleOffsettingRepriceWithIdenticalExpectedTotalCentsRejectsStaleExpectedPreviewId() {
        try (var f = new MarketTestWorld()) {
            var buyerSession = f.identity.register("p001_wholesale_buyer", "WholesalePass#1234");
            var buyerActor = new Actor(buyerSession.userId());
            var api = MockMvcApiDriver.of(f);

            WholesaleOffer offerA = f.offer(1, 1, 20);
            WholesaleOffer offerB = f.offer(1, 1, 20);

            var previewCmd = new Commands.Preview(
                    List.of(
                            new Commands.Selection(offerA.id(), 2, ""),
                            new Commands.Selection(offerB.id(), 2, "")),
                    delivery("SHIP"));

            // 1. 买家试算两款批发商品：A(1000*2) + B(1000*2) + 运费(300+300) = 4600
            CheckoutQuote originalQuote = f.checkout.preview(buyerActor, previewCmd);
            assertEquals(4000L, originalQuote.goodsCents());
            assertEquals(600L, originalQuote.freightCents());
            assertEquals(4600L, originalQuote.totalCents());

            // 2. 商家将 A 上调 +250（1000 -> 1250）、将 B 下调 -250（1000 -> 750）并重审通过，总价仍为 4600！
            WholesaleOffer repricedA = f.listings.reprice(SELLER, f.key(), new Commands.Reprice(
                    offerA.id(), offerA.version(), 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1250), new WholesaleOffer.Tier(50, 1200))));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(offerA.id(), repricedA.version(), true, "A 上调审核通过"));

            WholesaleOffer repricedB = f.listings.reprice(SELLER, f.key(), new Commands.Reprice(
                    offerB.id(), offerB.version(), 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 750), new WholesaleOffer.Tier(50, 700))));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(offerB.id(), repricedB.version(), true, "B 下调审核通过"));

            // 3a. Java 直接携原 expectedPreviewId 下单 -> 总价虽恰为 4600，仍必须抛 CHECKOUT_CHANGED_REPREVIEW
            BusinessException directEx = assertThrows(BusinessException.class,
                    () -> f.checkout.place(buyerActor, f.key(), Commands.PlaceOrder.fromQuote(originalQuote)));
            assertSame(TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW, directEx.errorCode().orElseThrow());

            // 3b. HTTP POST /api/commands/order.place 携原 expectedPreviewId -> 409 CHECKOUT_CHANGED_REPREVIEW
            var httpResp = api.command("order.place", buyerSession.token(), f.key(),
                    Commands.PlaceOrder.fromPreview(previewCmd, originalQuote));
            assertEquals(409, httpResp.status(), httpResp::bodyText);
            assertEquals("CHECKOUT_CHANGED_REPREVIEW", httpResp.code(f.json));
            assertEquals("REJECTED", httpResp.txOutcome(f.json));

            assertEquals(0, f.get(InventoryItem.class, offerA.stockId()).reserved());
            assertEquals(0, f.get(InventoryItem.class, offerB.stockId()).reserved());
            assertEquals(0L, f.count(TradeOrder.class));
            assertEquals(0L, f.count(StockReservation.class));

            // 4. 对照不变量：若总价亦发生变化（B 再改价使总价 != 4600），仍优先返回 PRICE_CHANGED
            WholesaleOffer repricedBAgain = f.listings.reprice(SELLER, f.key(), new Commands.Reprice(
                    offerB.id(), f.get(WholesaleOffer.class, offerB.id()).version(), 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 900), new WholesaleOffer.Tier(50, 850))));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(offerB.id(), repricedBAgain.version(), true, "B 二次调价通过"));

            BusinessException priceChangedEx = assertThrows(BusinessException.class,
                    () -> f.checkout.place(buyerActor, f.key(), Commands.PlaceOrder.fromQuote(originalQuote)));
            assertSame(TradeErrorCode.PRICE_CHANGED, priceChangedEx.errorCode().orElseThrow());
        }
    }

    @Test
    void normalConcurrentStockFluctuationWithSufficientRemainingStockAllowsExpectedPreviewIdToCommit() {
        try (var f = new MarketTestWorld()) {
            var buyerASession = f.identity.register("p001_stock_buyer_a", "StockBuyerA#1234");
            var buyerAActor = new Actor(buyerASession.userId());
            var api = MockMvcApiDriver.of(f);

            WholesaleOffer offer = f.offer(1, 1, 10);
            var previewCmdA = new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 3, "")), delivery("SHIP"));

            // 1. 买家 A 先完成 preview（库存 onHand=10, reserved=0, available=10）
            CheckoutQuote quoteA = f.checkout.preview(buyerAActor, previewCmdA);
            long stockVersionAtPreview = f.get(InventoryItem.class, offer.stockId()).version();

            // 2. 另一买家 OTHER 先买走 4 件并完成付款，导致 InventoryItem 版本递增、reserved/sold 变化（剩余可用 6 >= 3）
            CheckoutQuote quoteOther = f.checkout.preview(OTHER, new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 4, "")), delivery("SHIP")));
            TradeOrder otherOrder = f.checkout.place(OTHER, f.key(), Commands.PlaceOrder.fromQuote(quoteOther));
            f.paid(otherOrder);

            InventoryItem stockAfterOther = f.get(InventoryItem.class, offer.stockId());
            assertTrue(stockAfterOther.version() > stockVersionAtPreview);
            assertEquals(6, stockAfterOther.available());

            // 3. 买家 A 仍携原 quoteA.id() (expectedPreviewId) 提交下单 -> 绝不误报 CHECKOUT_CHANGED_REPREVIEW，正常成交！
            var placeRespA = api.command("order.place", buyerASession.token(), f.key(),
                    Commands.PlaceOrder.fromPreview(previewCmdA, quoteA));
            assertEquals(200, placeRespA.status(), placeRespA::bodyText);
            assertEquals("COMMITTED", placeRespA.txOutcome(f.json));

            InventoryItem finalStock = f.get(InventoryItem.class, offer.stockId());
            assertEquals(3, finalStock.reserved());
            assertEquals(4, finalStock.sold());
            assertEquals(3, finalStock.available());
        }
    }

    @Test
    void nonSelfOperatedMerchantWithoutConfiguredWechatPayIsBlockedAtPreviewAndPlaceWithoutLockingStock() {
        var noTestPaySettings = new Settings(
                false,
                Set.of("GENERAL", "EQUIPMENT", "PACKAGING"),
                true,
                false,
                "FIN-APPROVAL-P002",
                "CAT-APPROVAL-P002",
                Duration.ofMinutes(30),
                Duration.ofMinutes(5),
                Duration.ofDays(7),
                Duration.ofHours(72),
                Duration.ofHours(24),
                EnumSet.allOf(MarketScene.class),
                EnumSet.allOf(SellerType.class),
                true,
                "杭州易富路自营对公户",
                "招商银行杭州分行",
                "57190000123456");

        var merchantConfiguredInWechat = new AtomicBoolean(false);
        WechatPayPort selectiveWechatPort = new FakeWechatPayPort() {
            @Override
            public boolean enabled() {
                return true;
            }

            @Override
            public boolean configured(String merchantId, String payeeRef) {
                return merchantConfiguredInWechat.get();
            }
        };

        try (var f = new MarketTestWorld(
                new MemoryUnitOfWork(), noTestPaySettings, new MarketTestWorld.Time(), selectiveWechatPort)) {
            assertEquals(SellerType.MERCHANT, f.merchant.sellerType());
            var buyerSession = f.identity.register("p002_payee_buyer", "PayeeGatePass#1234");
            var buyerActor = new Actor(buyerSession.userId());
            var api = MockMvcApiDriver.of(f);

            // 唯一孤品整批清仓（onHand = 1, reserved = 0）
            ClearanceLot uniqueLot = f.lot("TAKE_ALL", 1);
            var previewCmd = new Commands.Preview(
                    List.of(new Commands.Selection(uniqueLot.id(), 1, "")), delivery("SHIP"));
            var directPlaceCmd = new Commands.PlaceOrder(
                    List.of(new Commands.Selection(uniqueLot.id(), 1, "")),
                    delivery("SHIP"),
                    null,
                    false,
                    10500L,
                    null);

            // 1. testPaymentEnabled=false，全局开启微信与对公，但入驻 MERCHANT 未配置微信收款账户：
            //    preview 与 place（Java 直接调用 + HTTP 端点）均前置拒绝 WECHAT_PAY_NOT_CONFIGURED (503)
            BusinessException previewEx = assertThrows(BusinessException.class,
                    () -> f.checkout.preview(buyerActor, previewCmd));
            assertSame(PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED, previewEx.errorCode().orElseThrow());

            var httpPreviewResp = api.command("checkout.preview", buyerSession.token(), f.key(), previewCmd);
            assertEquals(503, httpPreviewResp.status(), httpPreviewResp::bodyText);
            assertEquals("WECHAT_PAY_NOT_CONFIGURED", httpPreviewResp.code(f.json));
            assertEquals("REJECTED", httpPreviewResp.txOutcome(f.json));

            BusinessException placeEx = assertThrows(BusinessException.class,
                    () -> f.checkout.place(buyerActor, f.key(), directPlaceCmd));
            assertSame(PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED, placeEx.errorCode().orElseThrow());

            var httpPlaceResp = api.command("order.place", buyerSession.token(), f.key(), directPlaceCmd);
            assertEquals(503, httpPlaceResp.status(), httpPlaceResp::bodyText);
            assertEquals("WECHAT_PAY_NOT_CONFIGURED", httpPlaceResp.code(f.json));
            assertEquals("REJECTED", httpPlaceResp.txOutcome(f.json));

            // 验证绝未产生不可支付死单、绝未预占唯一孤品清仓库存
            InventoryItem untouchedStock = f.get(InventoryItem.class, uniqueLot.stockId());
            assertEquals(1, untouchedStock.onHand());
            assertEquals(0, untouchedStock.reserved());
            assertEquals(1, untouchedStock.available());
            assertEquals(0L, f.count(TradeOrder.class));
            assertEquals(0L, f.count(StockReservation.class));

            // 2. 该入驻 MERCHANT 完成微信收款账户映射配置后，preview 与 place 恢复正常放行
            merchantConfiguredInWechat.set(true);
            CheckoutQuote validQuote = f.checkout.preview(buyerActor, previewCmd);
            assertEquals(10500L, validQuote.totalCents());
            TradeOrder validOrder = f.checkout.place(
                    buyerActor, f.key(), new Commands.PlaceOrder(
                            previewCmd.selections(),
                            previewCmd.delivery(),
                            previewCmd.pickupPointId(),
                            previewCmd.fromCart(),
                            validQuote.totalCents(),
                            validQuote.id(),
                            null,
                            true));
            assertEquals("PENDING_PAYMENT", validOrder.state());
            assertEquals(1, f.get(InventoryItem.class, uniqueLot.stockId()).reserved());
        }

        // 3. 对照分支：当全局微信支付亦未启用（enabled=false）且 testPaymentEnabled=false 时：
        //    非自营 MERCHANT 返回 PAYMENT_CHANNEL_NOT_ENABLED；而 SELF_OPERATED 因拥有 BANK 渠道可正常下单并走对公支付
        WechatPayPort disabledWechatPort = new FakeWechatPayPort() {
            @Override
            public boolean enabled() {
                return false;
            }

            @Override
            public boolean configured(String merchantId, String payeeRef) {
                return false;
            }
        };
        try (var f = new MarketTestWorld(
                new MemoryUnitOfWork(), noTestPaySettings, new MarketTestWorld.Time(), disabledWechatPort)) {
            WholesaleOffer offer = f.offer(1, 1, 5);
            var previewCmd = new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP"));

            BusinessException noChannelPreview = assertThrows(BusinessException.class,
                    () -> f.checkout.preview(BUYER, previewCmd));
            assertSame(PaymentErrorCode.PAYMENT_CHANNEL_NOT_ENABLED, noChannelPreview.errorCode().orElseThrow());

            BusinessException noChannelPlace = assertThrows(BusinessException.class,
                    () -> f.checkout.place(BUYER, f.key(),
                            new Commands.PlaceOrder(previewCmd.selections(), previewCmd.delivery(), 1300L)));
            assertSame(PaymentErrorCode.PAYMENT_CHANNEL_NOT_ENABLED, noChannelPlace.errorCode().orElseThrow());
            assertEquals(0, f.get(InventoryItem.class, offer.stockId()).reserved());

            // 切为自营（SELF_OPERATED）后，因 bankTransferEnabled=true，preview -> place -> BANK payment.create 全链路畅通
            f.makeSelfOperated();
            CheckoutQuote selfQuote = f.checkout.preview(BUYER, previewCmd);
            TradeOrder selfOrder = f.checkout.place(
                    BUYER, f.key(), Commands.PlaceOrder.fromPreview(previewCmd, selfQuote));
            PaymentOrder bankPay = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(selfOrder.id(), "BANK"));
            assertEquals("BANK", bankPay.channel());
        }
    }
}
