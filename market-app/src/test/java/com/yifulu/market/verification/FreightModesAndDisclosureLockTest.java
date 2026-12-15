package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.OTHER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.delivery;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.FreightPolicyRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontFreightPolicySaveRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.OrderConfirmFreightRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.api.dto.trade.OrderQuoteFreightRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.FreightSettlement;
import com.yifulu.market.domain.trade.model.valobj.PurchasePurpose;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * Slice-2B 端到端验收测试：
 * 1) 六模式运费试算（FIXED / FREE / PER_UNIT / BY_WEIGHT / FREIGHT_COLLECT / NEGOTIATED_FREIGHT）、
 *    门店自提免运费以及店铺运费策略变更触发 CHECKOUT_CHANGED_REPREVIEW；
 * 2) 大宗协商运费前置锁单全生命周期：AWAITING_FREIGHT_QUOTE -> 商家核价 -> AWAITING_FREIGHT_CONFIRM
 *    -> 买家确认解锁 PENDING_PAYMENT / 买家拒绝释放库存 / 超时自动关单释放库存；
 * 3) 多购买用途（PERSONAL_USE / STORE_RESTOCK / ENTERPRISE_PROCUREMENT）与清仓瑕疵强制知情确认留痕。
 */
class FreightModesAndDisclosureLockTest {

    @Test
    void allSixFreightModesPickupFreeAndStorefrontVersionDriftWorkDeterministically() {
        try (var f = new MarketTestWorld()) {
            WholesaleOffer offerA = f.offer(1, 1, 50);
            WholesaleOffer offerB = f.offer(1, 1, 50);

            // 1. Default FIXED fallback (offerA=300, offerB=300 across distinct SPUs -> sum 600)
            CheckoutQuote defaultFixed = f.checkout.preview(BUYER, new Commands.Preview(
                    List.of(new Commands.Selection(offerA.id(), 2, ""), new Commands.Selection(offerB.id(), 2, "")),
                    delivery("SHIP")));
            assertEquals(600L, defaultFixed.freightCents());
            assertEquals("FIXED", defaultFixed.freightMode());
            assertEquals(FreightSettlement.PREPAID_ONLINE.name(), defaultFixed.freightSettlement());
            assertFalse(defaultFixed.freightPendingConfirmation());

            // 2. Store default FREE -> 0 cents
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(),
                    new FreightPolicyRequestDTO("FREE", null, null, null, null, null, null, null, null, null, null,
                            null, null, null),
                    null, null, null, null));
            CheckoutQuote freeQuote = f.checkout.preview(BUYER, new Commands.Preview(
                    List.of(new Commands.Selection(offerA.id(), 3, "")), delivery("SHIP")));
            assertEquals(0L, freeQuote.freightCents());
            assertEquals("FREE", freeQuote.freightMode());
            assertEquals(FreightSettlement.PREPAID_ONLINE.name(), freeQuote.freightSettlement());

            // 3. Listing override PER_UNIT: first 2 units = 1000, every next 3 units = +500
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(),
                    null,
                    null,
                    offerA.id(),
                    new FreightPolicyRequestDTO("PER_UNIT", null, 2, 1000L, 3, 500L, null, null, null, null, null,
                            null, null, null),
                    null));
            assertEquals(1000L, f.preview(BUYER, offerA.id(), 2).freightCents());
            assertEquals(1500L, f.preview(BUYER, offerA.id(), 3).freightCents());
            assertEquals(1500L, f.preview(BUYER, offerA.id(), 5).freightCents());
            CheckoutQuote perUnit6 = f.preview(BUYER, offerA.id(), 6);
            assertEquals(2000L, perUnit6.freightCents());
            assertEquals("PER_UNIT", perUnit6.freightMode());

            // 4. Listing override BY_WEIGHT: 600g/unit, first 1000g=1200, step 500g=+400
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(),
                    null,
                    null,
                    offerA.id(),
                    new FreightPolicyRequestDTO("BY_WEIGHT", null, null, 1200L, null, null, 600, 1000, 500, 400L, null,
                            null, null, null),
                    null));
            assertEquals(1200L, f.preview(BUYER, offerA.id(), 1).freightCents());
            assertEquals(1600L, f.preview(BUYER, offerA.id(), 2).freightCents());
            CheckoutQuote byWeight4 = f.preview(BUYER, offerA.id(), 4);
            assertEquals(2400L, byWeight4.freightCents());
            assertEquals("BY_WEIGHT", byWeight4.freightMode());

            // 5. Storefront.version drift guard: changing policy after preview invalidates stale expectedPreviewId
            Storefront sfBeforeChange = f.get(Storefront.class, f.merchant.id());
            assertEquals(sfBeforeChange.version(), byWeight4.boundVersions().get("storefront:" + f.merchant.id()));
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(),
                    null,
                    null,
                    offerA.id(),
                    new FreightPolicyRequestDTO("FIXED", 2400L, null, null, null, null, null, null, null, null, null,
                            null, null, null),
                    null));
            BusinessException driftEx = assertThrows(BusinessException.class,
                    () -> f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(byWeight4)));
            assertSame(TradeErrorCode.CHECKOUT_CHANGED_REPREVIEW, driftEx.errorCode().orElseThrow());
            assertEquals(0, f.get(InventoryItem.class, offerA.stockId()).reserved());

            // 6. FREIGHT_COLLECT: online freight = 0, COLLECT_ON_DELIVERY + estimated range + logisticsNote frozen
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(),
                    null,
                    null,
                    offerA.id(),
                    new FreightPolicyRequestDTO("FREIGHT_COLLECT", null, null, null, null, null, null, null, null, null,
                            8000L, 15000L, "德邦专线到付，卸货后线下付给承运物流商", null),
                    null));
            CheckoutQuote collectQuote = f.preview(BUYER, offerA.id(), 2);
            assertEquals(0L, collectQuote.freightCents());
            assertEquals("FREIGHT_COLLECT", collectQuote.freightMode());
            assertEquals(FreightSettlement.COLLECT_ON_DELIVERY.name(), collectQuote.freightSettlement());
            assertEquals(8000L, collectQuote.estimatedFreightMinCents());
            assertEquals(15000L, collectQuote.estimatedFreightMaxCents());
            assertTrue(collectQuote.freightNote().contains("德邦专线到付"));
            assertFalse(collectQuote.freightPendingConfirmation());

            TradeOrder collectOrder = f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(collectQuote));
            assertEquals(TradeOrderState.PENDING_PAYMENT.name(), collectOrder.state());
            assertEquals(0L, collectOrder.freightCents());
            assertEquals("FREIGHT_COLLECT", collectOrder.freightMode());
            assertEquals(FreightSettlement.COLLECT_ON_DELIVERY.name(), collectOrder.freightSettlement());
            assertTrue(collectOrder.freightNote().contains("德邦专线到付"));

            // 7. DeliveryMethod.PICKUP ALWAYS overrides to PICKUP_FREE with 0 freight and no negotiated lock
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(),
                    null,
                    null,
                    offerB.id(),
                    new FreightPolicyRequestDTO("NEGOTIATED_FREIGHT", null, null, null, null, null, null, null, null,
                            null, null, null, null, "整车发运，买家负责卸货"),
                    null));
            CheckoutQuote pickupQuote = f.previewPickup(offerB.id(), 2);
            assertEquals(0L, pickupQuote.freightCents());
            assertEquals("PICKUP_FREE", pickupQuote.freightMode());
            assertEquals(FreightSettlement.PREPAID_ONLINE.name(), pickupQuote.freightSettlement());
            assertFalse(pickupQuote.freightPendingConfirmation());
        }
    }

    @Test
    void negotiatedFreightLocksStockBlocksPaymentUntilQuotedAndBuyerConfirmed() {
        var mem = new MemoryUnitOfWork();
        try (var f = new MarketTestWorld(mem)) {
            var buyerSession = f.identity.register("neg_freight_buyer", "FreightPass#1234");
            var buyerActor = new Actor(buyerSession.userId());
            var sellerSession = f.identity.register("neg_freight_seller_op", "SellerPass#1234");
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), sellerSession.userId(), Set.of("FULFILLMENT")));
            var api = MockMvcApiDriver.of(f);

            WholesaleOffer offer = f.offer(1, 1, 10);

            // Unauthorized buyer cannot configure merchant freight policy
            var unauthPolicyResp = api.command("merchant.freightPolicy", buyerSession.token(), f.key(),
                    new StorefrontFreightPolicySaveRequestDTO(
                            f.merchant.id(),
                            null,
                            null,
                            offer.id(),
                            new FreightPolicyRequestDTO("NEGOTIATED_FREIGHT", null, null, null, null, null, null, null,
                                    null, null, null, null, null, "整车物流，买方负责卸货与叉车"),
                            null));
            assertEquals(403, unauthPolicyResp.status(), unauthPolicyResp::bodyText);

            // Merchant owner configures NEGOTIATED_FREIGHT for listing
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(),
                    null,
                    null,
                    offer.id(),
                    new FreightPolicyRequestDTO("NEGOTIATED_FREIGHT", null, null, null, null, null, null, null, null,
                            null, null, null, null, "整车物流，买方负责卸货与叉车"),
                    null));

            // 1. Preview returns freightPendingConfirmation=true
            var previewCmd = new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 3, "")), delivery("SHIP"));
            CheckoutQuote quote = f.checkout.preview(buyerActor, previewCmd);
            assertEquals("NEGOTIATED_FREIGHT", quote.freightMode());
            assertTrue(quote.freightPendingConfirmation());
            assertEquals(0L, quote.freightCents());
            assertEquals(3000L, quote.goodsCents());
            assertEquals(3000L, quote.totalCents());
            assertEquals("整车物流，买方负责卸货与叉车", quote.handlingTerms());

            // 2. Place order -> AWAITING_FREIGHT_QUOTE, stock atomically reserved
            var placeResp = api.command("order.place", buyerSession.token(), f.key(),
                    Commands.PlaceOrder.fromPreview(previewCmd, quote));
            assertEquals(200, placeResp.status(), placeResp::bodyText);
            String orderId = String.valueOf(placeResp.dataMap(f.json).get("id"));
            TradeOrder locked = f.get(TradeOrder.class, orderId);
            assertEquals(TradeOrderState.AWAITING_FREIGHT_QUOTE.name(), locked.state());
            assertFalse(locked.stateEnum().isPayableWindow());
            assertEquals(0L, locked.freightCents());
            assertEquals(3000L, locked.totalCents());
            assertEquals(3, f.get(InventoryItem.class, offer.stockId()).reserved());
            assertEquals(7, f.get(InventoryItem.class, offer.stockId()).available());

            // 3. Payment is strictly blocked in AWAITING_FREIGHT_QUOTE
            BusinessException payBeforeQuote = assertThrows(BusinessException.class,
                    () -> f.pay.create(buyerActor, f.key(), new PaymentCreateRequestDTO(orderId, "TEST")));
            assertSame(TradeErrorCode.ORDER_NOT_PAYABLE, payBeforeQuote.errorCode().orElseThrow());

            // Buyer cannot confirm before merchant quotes
            BusinessException confirmBeforeQuote = assertThrows(BusinessException.class,
                    () -> f.checkout.confirmFreight(buyerActor, f.key(),
                            new OrderConfirmFreightRequestDTO(orderId, true, 3000L)));
            assertSame(TradeErrorCode.ORDER_FREIGHT_NOT_CONFIRMABLE, confirmBeforeQuote.errorCode().orElseThrow());

            // Unauthorized buyer cannot quote freight
            var unauthQuoteResp = api.command("order.quoteFreight", buyerSession.token(), f.key(),
                    new OrderQuoteFreightRequestDTO(orderId, 1200L, "非法报价", ""));
            assertEquals(403, unauthQuoteResp.status(), unauthQuoteResp::bodyText);

            // 4. Merchant operator (with MERCHANT_ORDER_SHIP) quotes freight via HTTP -> AWAITING_FREIGHT_CONFIRM
            var quoteResp1 = api.command("order.quoteFreight", sellerSession.token(), f.key(),
                    new OrderQuoteFreightRequestDTO(orderId, 1500L, "专车直达，买方自备叉车", "48小时内发车"));
            assertEquals(200, quoteResp1.status(), quoteResp1::bodyText);
            TradeOrder quoted = f.get(TradeOrder.class, orderId);
            assertEquals(TradeOrderState.AWAITING_FREIGHT_CONFIRM.name(), quoted.state());
            assertFalse(quoted.stateEnum().isPayableWindow());
            assertEquals(1500L, quoted.freightCents());
            assertEquals(4500L, quoted.totalCents());
            assertTrue(quoted.freightNote().contains("专车直达，买方自备叉车"));
            assertTrue(mem.allInboxEntries().stream().anyMatch(e -> e.ownerId().equals(buyerActor.userId())
                    && e.targetId().equals(orderId)
                    && OutboxEventType.ORDER_FREIGHT_QUOTED.eventCode().equals(e.eventType())));

            // 5. Payment is STILL strictly blocked in AWAITING_FREIGHT_CONFIRM
            BusinessException payBeforeConfirm = assertThrows(BusinessException.class,
                    () -> f.pay.create(buyerActor, f.key(), new PaymentCreateRequestDTO(orderId, "TEST")));
            assertSame(TradeErrorCode.ORDER_NOT_PAYABLE, payBeforeConfirm.errorCode().orElseThrow());

            // 6. Merchant revises quote downward (1500 -> 1200) before buyer confirms; stale expectedTotalCents rejected
            var quoteResp2 = api.command("order.quoteFreight", sellerSession.token(), f.key(),
                    new OrderQuoteFreightRequestDTO(orderId, 1200L, "专车直达含卸货", "优惠 300 分"));
            assertEquals(200, quoteResp2.status(), quoteResp2::bodyText);
            assertEquals(4200L, f.get(TradeOrder.class, orderId).totalCents());

            var staleConfirmResp = api.command("order.confirmFreight", buyerSession.token(), f.key(),
                    new OrderConfirmFreightRequestDTO(orderId, true, 4500L));
            assertEquals(409, staleConfirmResp.status(), staleConfirmResp::bodyText);
            assertEquals("PRICE_CHANGED", staleConfirmResp.jsonMap(f.json).get("code"));

            // 7. Buyer confirms exact total (4200) -> PENDING_PAYMENT -> payment now succeeds!
            var confirmResp = api.command("order.confirmFreight", buyerSession.token(), f.key(),
                    new OrderConfirmFreightRequestDTO(orderId, true, 4200L));
            assertEquals(200, confirmResp.status(), confirmResp::bodyText);
            TradeOrder payable = f.get(TradeOrder.class, orderId);
            assertEquals(TradeOrderState.PENDING_PAYMENT.name(), payable.state());
            assertTrue(payable.stateEnum().isPayableWindow());

            // Re-quoting after buyer confirmed is rejected with ORDER_FREIGHT_NOT_QUOTABLE
            BusinessException lateQuote = assertThrows(BusinessException.class,
                    () -> f.checkout.quoteFreight(SELLER, f.key(),
                            new OrderQuoteFreightRequestDTO(orderId, 900L, "晚报", "")));
            assertSame(TradeErrorCode.ORDER_FREIGHT_NOT_QUOTABLE, lateQuote.errorCode().orElseThrow());

            PaymentOrder payment = f.paid(payable);
            assertEquals(4200L, payment.amountCents());
            assertEquals(TradeOrderState.ACTIVE.name(), f.get(TradeOrder.class, orderId).state());
        }
    }

    @Test
    void negotiatedFreightRejectCancelAndTimeoutReleaseReservedStockAtomically() {
        try (var f = new MarketTestWorld()) {
            WholesaleOffer offer = f.offer(1, 1, 10);
            f.merchantCases.saveFreightPolicy(SELLER, f.key(), new StorefrontFreightPolicySaveRequestDTO(
                    f.merchant.id(),
                    null,
                    null,
                    offer.id(),
                    new FreightPolicyRequestDTO("NEGOTIATED_FREIGHT", null, null, null, null, null, null, null, null,
                            null, null, null, null, "大宗设备协商运费"),
                    null));

            // 1. Buyer rejects quoted freight -> CANCELLED + stock released
            TradeOrder ordReject = f.order(offer.id(), 2);
            assertEquals(TradeOrderState.AWAITING_FREIGHT_QUOTE.name(), ordReject.state());
            f.checkout.quoteFreight(SELLER, f.key(),
                    new OrderQuoteFreightRequestDTO(ordReject.id(), 50000L, "高额专车运费", ""));
            TradeOrder rejected = f.checkout.confirmFreight(BUYER, f.key(),
                    new OrderConfirmFreightRequestDTO(ordReject.id(), false, null));
            assertEquals(TradeOrderState.CANCELLED.name(), rejected.state());
            assertTrue(f.get(StockReservation.class, ordReject.id()).isReleased());
            assertEquals(0, f.get(InventoryItem.class, offer.stockId()).reserved());
            assertEquals(10, f.get(InventoryItem.class, offer.stockId()).available());

            // 2. Buyer cancels directly while in AWAITING_FREIGHT_QUOTE -> CANCELLED + stock released
            TradeOrder ordCancel = f.order(offer.id(), 3);
            assertEquals(3, f.get(InventoryItem.class, offer.stockId()).reserved());
            TradeOrder cancelled = f.pay.cancel(BUYER, f.key(), new OrderIdRequestDTO(ordCancel.id()));
            assertEquals(TradeOrderState.CANCELLED.name(), cancelled.state());
            assertTrue(f.get(StockReservation.class, ordCancel.id()).isReleased());
            assertEquals(0, f.get(InventoryItem.class, offer.stockId()).reserved());

            // 3. Scheduler expires stale AWAITING_FREIGHT_QUOTE and AWAITING_FREIGHT_CONFIRM orders -> stock released
            TradeOrder ordExpireQuote = f.order(offer.id(), 2);
            TradeOrder ordExpireConfirm = f.order(offer.id(), 3);
            f.checkout.quoteFreight(SELLER, f.key(),
                    new OrderQuoteFreightRequestDTO(ordExpireConfirm.id(), 800L, "待确认超时测试", ""));
            assertEquals(5, f.get(InventoryItem.class, offer.stockId()).reserved());

            f.time.add(7200);
            int expiredCount = f.jobs.expire();
            assertEquals(2, expiredCount);
            assertEquals(TradeOrderState.CANCELLED.name(), f.get(TradeOrder.class, ordExpireQuote.id()).state());
            assertEquals(TradeOrderState.CANCELLED.name(), f.get(TradeOrder.class, ordExpireConfirm.id()).state());
            assertTrue(f.get(StockReservation.class, ordExpireQuote.id()).isReleased());
            assertTrue(f.get(StockReservation.class, ordExpireConfirm.id()).isReleased());
            assertEquals(0, f.get(InventoryItem.class, offer.stockId()).reserved());
            assertEquals(10, f.get(InventoryItem.class, offer.stockId()).available());
        }
    }

    @Test
    void purchasePurposeAndClearanceDefectDisclosureAckLockEnforcedAndFrozen() {
        try (var f = new MarketTestWorld()) {
            var buyerSession = f.identity.register("disc_lock_buyer", "DisclosurePass#1234");
            var buyerActor = new Actor(buyerSession.userId());
            var api = MockMvcApiDriver.of(f);

            // 1. Defective clearance lot (USED_EQUIPMENT + defects) -> requiresDisclosureAck = true
            ClearanceLot defectiveLot = f.lot("PIECE", 5);
            var previewCmd = new Commands.Preview(
                    List.of(new Commands.Selection(defectiveLot.id(), 1, "")), delivery("SHIP"));
            CheckoutQuote defectivePreview = f.checkout.preview(buyerActor, previewCmd);
            assertTrue(defectivePreview.requiresDisclosureAck());
            assertTrue(defectivePreview.disclosureSummaryDigest().startsWith("disc_"));

            // 2. Brand-new overstock clearance lot with no defects -> requiresDisclosureAck = false
            var img = f.proof(SELLER, "PRODUCT");
            ClearanceLot brandNewLot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    f.merchant.id(),
                    "全新库存未拆封清仓货",
                    "GENERAL",
                    "PIECE",
                    List.of(new ClearanceLot.AssetLine(f.key(), "全新收纳盒", 5, "箱")),
                    4000,
                    false,
                    new Disclosure("NEW_OVERSTOCK", "无", 2026, "杭州", List.of(img.id()),
                            "按标准快递交付", "7天质量保障", "policy-v2"),
                    Set.of(DeliveryMethod.SHIP),
                    200,
                    f.clock.instant().plusSeconds(86400)));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(brandNewLot.id(), brandNewLot.version(), true, "全新尾货审核通过"));
            CheckoutQuote brandNewPreview = f.checkout.preview(buyerActor, new Commands.Preview(
                    List.of(new Commands.Selection(brandNewLot.id(), 1, "")), delivery("SHIP")));
            assertFalse(brandNewPreview.requiresDisclosureAck());

            // 3. Explicit purchasePurpose=PERSONAL_USE without disclosureAcknowledged=true -> HTTP 422 rejected, 0 stock reserved
            var unackedFalseResp = api.command("order.place", buyerSession.token(), f.key(),
                    new Commands.PlaceOrder(
                            previewCmd.selections(),
                            previewCmd.delivery(),
                            previewCmd.pickupPointId(),
                            false,
                            defectivePreview.totalCents(),
                            defectivePreview.id(),
                            PurchasePurpose.PERSONAL_USE.name(),
                            false));
            assertEquals(422, unackedFalseResp.status(), unackedFalseResp::bodyText);
            assertEquals("CLEARANCE_DISCLOSURE_ACK_REQUIRED", unackedFalseResp.jsonMap(f.json).get("code"));

            var unackedNullResp = api.command("order.place", buyerSession.token(), f.key(),
                    new Commands.PlaceOrder(
                            previewCmd.selections(),
                            previewCmd.delivery(),
                            previewCmd.pickupPointId(),
                            false,
                            defectivePreview.totalCents(),
                            defectivePreview.id(),
                            PurchasePurpose.PERSONAL_USE.name(),
                            null));
            assertEquals(422, unackedNullResp.status(), unackedNullResp::bodyText);
            assertEquals("CLEARANCE_DISCLOSURE_ACK_REQUIRED", unackedNullResp.jsonMap(f.json).get("code"));
            assertEquals(0, f.get(InventoryItem.class, defectiveLot.stockId()).reserved());

            // 4. Invalid purchasePurpose -> HTTP 422 INVALID_PURCHASE_PURPOSE
            var badPurposeResp = api.command("order.place", buyerSession.token(), f.key(),
                    new Commands.PlaceOrder(
                            previewCmd.selections(),
                            previewCmd.delivery(),
                            previewCmd.pickupPointId(),
                            false,
                            defectivePreview.totalCents(),
                            defectivePreview.id(),
                            "UNKNOWN_PURPOSE",
                            true));
            assertEquals(422, badPurposeResp.status(), badPurposeResp::bodyText);
            assertEquals("INVALID_PURCHASE_PURPOSE", badPurposeResp.jsonMap(f.json).get("code"));

            // 5. Explicit PERSONAL_USE + disclosureAcknowledged=true -> succeeds and freezes digest & timestamp
            var ackedResp = api.command("order.place", buyerSession.token(), f.key(),
                    new Commands.PlaceOrder(
                            previewCmd.selections(),
                            previewCmd.delivery(),
                            previewCmd.pickupPointId(),
                            false,
                            defectivePreview.totalCents(),
                            defectivePreview.id(),
                            PurchasePurpose.PERSONAL_USE.name(),
                            true));
            assertEquals(200, ackedResp.status(), ackedResp::bodyText);
            Map<String, Object> ackedData = ackedResp.dataMap(f.json);
            assertEquals("PERSONAL_USE", ackedData.get("purchasePurpose"));
            assertEquals(defectivePreview.disclosureSummaryDigest(), ackedData.get("disclosureAckDigest"));
            assertNotNull(ackedData.get("disclosureAckAt"));

            TradeOrder frozenOrder = f.get(TradeOrder.class, String.valueOf(ackedData.get("id")));
            assertEquals(PurchasePurpose.PERSONAL_USE.name(), frozenOrder.purchasePurpose());
            assertEquals(defectivePreview.disclosureSummaryDigest(), frozenOrder.disclosureAckDigest());
            assertEquals(f.clock.instant(), frozenOrder.disclosureAckAt());

            // 6. Omitting both purchasePurpose & disclosureAcknowledged on defective lot MUST still be rejected (#651)
            var omittedBothDefectiveResp = api.command("order.place", buyerSession.token(), f.key(),
                    new Commands.PlaceOrder(
                            previewCmd.selections(),
                            previewCmd.delivery(),
                            previewCmd.pickupPointId(),
                            false,
                            defectivePreview.totalCents(),
                            defectivePreview.id()));
            assertEquals(422, omittedBothDefectiveResp.status(), omittedBothDefectiveResp::bodyText);
            assertEquals("CLEARANCE_DISCLOSURE_ACK_REQUIRED",
                    omittedBothDefectiveResp.jsonMap(f.json).get("code"));

            // Brand-new lot (requiresDisclosureAck=false) still allows omitting purchasePurpose & disclosureAcknowledged
            var brandNewResp = api.command("order.place", buyerSession.token(), f.key(),
                    Commands.PlaceOrder.fromQuote(brandNewPreview));
            assertEquals(200, brandNewResp.status(), brandNewResp::bodyText);
            TradeOrder brandNewOrder = f.get(TradeOrder.class, String.valueOf(brandNewResp.dataMap(f.json).get("id")));
            assertEquals(PurchasePurpose.ENTERPRISE_PROCUREMENT.name(), brandNewOrder.purchasePurpose());
            assertEquals("", brandNewOrder.disclosureAckDigest());
            assertNull(brandNewOrder.disclosureAckAt());

            // Verify non-owner cannot confirm another buyer's freight (anti-IDOR NOT_FOUND)
            BusinessException otherConfirm = assertThrows(BusinessException.class,
                    () -> f.checkout.confirmFreight(OTHER, f.key(),
                            new OrderConfirmFreightRequestDTO(frozenOrder.id(), true, frozenOrder.totalCents())));
            assertSame(CommonErrorCode.NOT_FOUND, otherConfirm.errorCode().orElseThrow());
            assertNotEquals(brandNewOrder.id(), frozenOrder.id());
        }
    }
}
