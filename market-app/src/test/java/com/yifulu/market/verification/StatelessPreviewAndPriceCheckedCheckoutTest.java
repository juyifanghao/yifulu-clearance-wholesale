package com.yifulu.market.verification;

import com.yifulu.market.api.dto.cart.CartBatchChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartItemMutationRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingResubmitRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.delivery;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * Phase B PR B-2 核心回归测试：
 * 1) checkout.preview 纯内存只读试算：零写库（0 CheckoutQuote、0 CommandReceipt、0 AuditEntry、0 写事务）、
 *    零 Outbox 事件、零商家/买家站内信通知；
 * 2) 预览后商家改价 -> 买家携旧 expectedTotalCents 下单（直接调用与 HTTP 入口、提价与降价、含进货车场景）->
 *    严格回滚并返回 409 PRICE_CHANGED，零库存扣减、零预占、零订单创建、进货车不被扣减；
 * 3) Listing 审核/下架/重送审生命周期直接驱动 ClearanceLot 与 WholesaleOffer 聚合状态流转。
 */
class StatelessPreviewAndPriceCheckedCheckoutTest {

    @Test
    void checkoutPreviewWritesZeroQuotesZeroReceiptsZeroOutboxAndZeroMerchantInboxNotifications() {
        var mem = new MemoryUnitOfWork();
        var writeTxCount = new AtomicInteger();
        var readOnlyTxCount = new AtomicInteger();
        var countingDb = new MemoryUnitOfWork.DelegatingUnitOfWork(mem) {
            @Override
            public <T> T transact(Function<Repository, T> work) {
                writeTxCount.incrementAndGet();
                return super.transact(work);
            }

            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                readOnlyTxCount.incrementAndGet();
                return super.readOnly(work);
            }
        };

        try (var f = new MarketTestWorld(countingDb, Settings.local())) {
            var buyerSession = f.identity.register("b2_preview_buyer", "PreviewPass#1234");
            var buyerActor = new Actor(buyerSession.userId());
            var api = MockMvcApiDriver.of(f);

            var offer = f.offer(1, 1, 25);
            var lot = f.lot("PIECE", 5);
            f.cart.batchCart(buyerActor, f.key(), new CartBatchChangeRequestDTO(
                    List.of(new CartItemMutationRequestDTO(offer.id(), 3, null, true)), null));

            // Drain any setup events so baseline inbox/outbox counts are exact
            f.jobs.dispatch();

            long quotesBefore = f.count(CheckoutQuote.class);
            long receiptsBefore = f.count(CommandReceipt.class);
            long outboxBefore = f.count(OutboxEvent.class);
            long inboxBefore = mem.allInboxEntries().size();
            long auditBefore = mem.allAuditEntries().size();
            long ordersBefore = f.count(TradeOrder.class);
            long reservationsBefore = f.count(StockReservation.class);
            InventoryItem offerStockBefore = f.get(InventoryItem.class, offer.stockId());
            InventoryItem lotStockBefore = f.get(InventoryItem.class, lot.stockId());

            writeTxCount.set(0);
            readOnlyTxCount.set(0);

            // 1. Direct Java previews (wholesale direct, wholesale fromCart, clearance direct)
            var directPreview = f.checkout.preview(buyerActor, new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 2, "")), delivery("SHIP")));
            assertEquals(2000L, directPreview.goodsCents());
            assertEquals(300L, directPreview.freightCents());
            assertEquals(2300L, directPreview.totalCents());
            assertTrue(directPreview.id().startsWith("preview_"));

            var cartPreview = f.checkout.preview(buyerActor, f.key(), new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 3, "")), delivery("SHIP"), null, true));
            assertEquals(3300L, cartPreview.totalCents());
            assertTrue(cartPreview.fromCart());

            var clearancePreview = f.checkout.preview(buyerActor, f.key(), new Commands.Preview(
                    List.of(new Commands.Selection(lot.id(), 1, "")), delivery("SHIP")));
            assertEquals(10500L, clearancePreview.totalCents());

            // 2. HTTP POST /api/commands/checkout.preview (with and without Idempotency-Key)
            var httpWithKey = api.command("checkout.preview", buyerSession.token(), f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")), delivery("SHIP")));
            assertEquals(200, httpWithKey.status(), httpWithKey::bodyText);
            var httpWithKeyData = httpWithKey.dataMap(f.json);
            assertEquals(directPreview.id(), httpWithKeyData.get("id"));
            assertEquals(2300L, ((Number) httpWithKeyData.get("totalCents")).longValue());

            var httpNoKey = api.send("POST", "/api/commands/checkout.preview", Map.of(),
                    Map.of("authorization", "Bearer " + buyerSession.token()),
                    f.json.encode(new Commands.Preview(
                            List.of(new Commands.Selection(offer.id(), 2, "")), delivery("SHIP"))),
                    "127.0.0.1");
            assertEquals(200, httpNoKey.status(), httpNoKey::bodyText);

            // Strictly read-only execution: 0 write transactions opened during all 5 previews!
            assertEquals(0, writeTxCount.get(), "checkout.preview must NEVER open a write transaction");
            assertTrue(readOnlyTxCount.get() >= 5, "checkout.preview must execute inside readOnly()");

            // Dispatch outbox worker to prove zero merchant/buyer inbox notifications were queued
            f.jobs.dispatch();

            assertEquals(0L, quotesBefore);
            assertEquals(0L, f.count(CheckoutQuote.class), "checkout.preview must persist 0 CheckoutQuote records");
            assertEquals(receiptsBefore, f.count(CommandReceipt.class),
                    "checkout.preview must persist 0 CommandReceipt records");
            assertEquals(outboxBefore, f.count(OutboxEvent.class),
                    "checkout.preview must emit 0 OutboxEvent records");
            assertEquals(inboxBefore, mem.allInboxEntries().size(),
                    "checkout.preview must trigger 0 merchant or buyer inbox notifications");
            assertEquals(auditBefore, mem.allAuditEntries().size(),
                    "checkout.preview must write 0 audit entries");
            assertEquals(ordersBefore, f.count(TradeOrder.class));
            assertEquals(reservationsBefore, f.count(StockReservation.class));
            assertEquals(offerStockBefore, f.get(InventoryItem.class, offer.stockId()));
            assertEquals(lotStockBefore, f.get(InventoryItem.class, lot.stockId()));
        }
    }

    @Test
    void staleExpectedTotalCentsAfterSellerRepriceReturnsPriceChangedWithZeroStockDeductedAndZeroOrders() {
        try (var f = new MarketTestWorld()) {
            var buyerSession = f.identity.register("b2_reprice_buyer", "RepricePass#1234");
            var buyerActor = new Actor(buyerSession.userId());
            var api = MockMvcApiDriver.of(f);

            var offer = f.offer(1, 1, 20);
            var previewCmd = new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 3, "")), delivery("SHIP"));

            // Step 1: Buyer previews at original tier price (1000 * 3 + 300 freight = 3300)
            CheckoutQuote staleQuote = f.checkout.preview(buyerActor, previewCmd);
            assertEquals(3000L, staleQuote.goodsCents());
            assertEquals(300L, staleQuote.freightCents());
            assertEquals(3300L, staleQuote.totalCents());
            assertEquals(0L, f.count(CheckoutQuote.class));

            // Step 2: Seller reprices tier 1 upward (1000 -> 1200) and reviewer publishes new price (new total = 3900)
            WholesaleOffer repricedUp = f.listings.reprice(SELLER, f.key(), new Commands.Reprice(
                    offer.id(), offer.version(), 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 1200), new WholesaleOffer.Tier(50, 1100))));
            assertEquals(offer.version() + 1, repricedUp.version());
            assertEquals(ListingState.PENDING_REVIEW.name(), repricedUp.state());
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(offer.id(), repricedUp.version(), true, "调价审核通过"));
            WholesaleOffer publishedUp = f.get(WholesaleOffer.class, offer.id());
            assertEquals(ListingState.PUBLISHED.name(), publishedUp.state());

            long receiptsBefore = f.count(CommandReceipt.class);
            long outboxBefore = f.count(OutboxEvent.class);
            InventoryItem stockBefore = f.get(InventoryItem.class, offer.stockId());
            assertEquals(20, stockBefore.onHand());
            assertEquals(0, stockBefore.reserved());
            assertEquals(20, stockBefore.available());

            // Step 3a: Direct Java place with stale expectedTotalCents=3300 -> PRICE_CHANGED, 0 stock, 0 orders
            BusinessException directUpEx = assertThrows(BusinessException.class,
                    () -> f.checkout.place(buyerActor, f.key(), Commands.PlaceOrder.fromQuote(staleQuote)));
            assertSame(TradeErrorCode.PRICE_CHANGED, directUpEx.errorCode().orElseThrow());
            assertEquals("PRICE_CHANGED", directUpEx.code());

            // Step 3b: HTTP POST /api/commands/order.place with stale expectedTotalCents=3300 -> 409 PRICE_CHANGED + REJECTED
            var httpUpResp = api.command("order.place", buyerSession.token(), f.key(),
                    Commands.PlaceOrder.fromPreview(previewCmd, staleQuote));
            assertEquals(409, httpUpResp.status(), httpUpResp::bodyText);
            var httpUpBody = httpUpResp.jsonMap(f.json);
            assertEquals("PRICE_CHANGED", httpUpBody.get("code"));
            assertEquals("REJECTED", httpUpBody.get("txOutcome"));
            assertFalse(httpUpBody.containsKey("data"));

            // Verify zero side effects across orders, reservations, inventory, receipts, outbox
            assertEquals(0L, f.count(TradeOrder.class), "PRICE_CHANGED must create 0 TradeOrder");
            assertEquals(0L, f.count(StockReservation.class), "PRICE_CHANGED must create 0 StockReservation");
            assertEquals(stockBefore, f.get(InventoryItem.class, offer.stockId()),
                    "PRICE_CHANGED must deduct 0 stock and keep InventoryItem unchanged");
            assertEquals(receiptsBefore, f.count(CommandReceipt.class),
                    "Rejected PRICE_CHANGED must persist 0 CommandReceipt");
            assertEquals(outboxBefore, f.count(OutboxEvent.class),
                    "Rejected PRICE_CHANGED must emit 0 OutboxEvent");

            // Step 4: Seller reprices downward (1200 -> 900) and publishes (new total = 3000) -> stale higher expectedTotalCents=3900 also rejected
            WholesaleOffer repricedDown = f.listings.reprice(SELLER, f.key(), new Commands.Reprice(
                    offer.id(), publishedUp.version(), 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 900), new WholesaleOffer.Tier(50, 850))));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(offer.id(), repricedDown.version(), true, "降价审核通过"));
            var staleHigherPlace = new Commands.PlaceOrder(previewCmd.selections(), previewCmd.delivery(), 3900L);
            BusinessException directDownEx = assertThrows(BusinessException.class,
                    () -> f.checkout.place(buyerActor, f.key(), staleHigherPlace));
            assertSame(TradeErrorCode.PRICE_CHANGED, directDownEx.errorCode().orElseThrow());
            assertEquals(0L, f.count(TradeOrder.class));
            assertEquals(0L, f.count(StockReservation.class));
            assertEquals(0, f.get(InventoryItem.class, offer.stockId()).reserved());

            // Step 5: Buyer refreshes preview (3000) and places order -> succeeds atomically with exact stock deduction
            CheckoutQuote refreshedQuote = f.checkout.preview(buyerActor, previewCmd);
            assertEquals(3000L, refreshedQuote.totalCents());
            var okResp = api.command("order.place", buyerSession.token(), f.key(),
                    Commands.PlaceOrder.fromPreview(previewCmd, refreshedQuote));
            assertEquals(200, okResp.status(), okResp::bodyText);
            var okBody = okResp.jsonMap(f.json);
            assertEquals("COMMITTED", okBody.get("txOutcome"));
            var orderData = okResp.dataMap(f.json);
            assertEquals(3000L, ((Number) orderData.get("totalCents")).longValue());
            assertEquals(1L, f.count(TradeOrder.class));
            assertEquals(1L, f.count(StockReservation.class));
            InventoryItem stockAfterOk = f.get(InventoryItem.class, offer.stockId());
            assertEquals(20, stockAfterOk.onHand());
            assertEquals(3, stockAfterOk.reserved());
            assertEquals(17, stockAfterOk.available());
        }
    }

    @Test
    void staleExpectedTotalCentsFromCartReturnsPriceChangedAndLeavesCartAndStockUntouched() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 15);
            f.cart.batchCart(BUYER, f.key(), new CartBatchChangeRequestDTO(
                    List.of(new CartItemMutationRequestDTO(offer.id(), 4, null, true)), null));

            var cartPreviewCmd = new Commands.Preview(
                    List.of(new Commands.Selection(offer.id(), 4, "")), delivery("SHIP"), null, true);
            CheckoutQuote quote = f.checkout.preview(BUYER, cartPreviewCmd);
            assertEquals(4300L, quote.totalCents());

            // Seller reprices 1000 -> 1150 and publishes (new total = 4900)
            WholesaleOffer repriced = f.listings.reprice(SELLER, f.key(), new Commands.Reprice(
                    offer.id(), offer.version(), 1, 1, List.of(new WholesaleOffer.Tier(1, 1150))));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(offer.id(), repriced.version(), true, "进货车调价审核通过"));

            BusinessException ex = assertThrows(BusinessException.class,
                    () -> f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromPreview(cartPreviewCmd, quote)));
            assertSame(TradeErrorCode.PRICE_CHANGED, ex.errorCode().orElseThrow());

            // Cart item, inventory, and orders must remain completely untouched
            Cart cartAfter = f.get(Cart.class, BUYER.userId());
            assertEquals(1, cartAfter.items().size());
            assertEquals(4, cartAfter.items().get(0).quantity());
            assertEquals(0, f.get(InventoryItem.class, offer.stockId()).reserved());
            assertEquals(0L, f.count(TradeOrder.class));
            assertEquals(0L, f.count(StockReservation.class));
        }
    }

    @Test
    void foldedListingLifecycleDrivesClearanceLotAndWholesaleOfferStateDirectly() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 10);
            assertEquals(ListingState.PUBLISHED.name(), offer.state());
            assertNotNull(offer.publishedAt());
            assertEquals(1L, offer.version());

            Listing suspendedOfferView = f.listings.suspendListing(SELLER, f.key(),
                    new ListingSuspendRequestDTO(offer.id(), "临时盘点"));
            WholesaleOffer suspendedOffer = f.get(WholesaleOffer.class, offer.id());
            assertEquals(ListingState.SUSPENDED.name(), suspendedOffer.state());
            assertEquals("临时盘点", suspendedOffer.reviewReason());
            assertEquals(2L, suspendedOffer.version());
            assertEquals(suspendedOffer.toListing(), suspendedOfferView);
            assertEquals(suspendedOffer.toListing(), f.get(Listing.class, offer.id()));

            Listing resubmittedOfferView = f.listings.resubmitListing(SELLER, f.key(),
                    new ListingResubmitRequestDTO(offer.id()));
            WholesaleOffer resubmittedOffer = f.get(WholesaleOffer.class, offer.id());
            assertEquals(ListingState.PENDING_REVIEW.name(), resubmittedOffer.state());
            assertEquals(3L, resubmittedOffer.version());
            assertEquals(resubmittedOffer.toListing(), resubmittedOfferView);

            var lot = f.lot("PIECE", 5);
            assertEquals(ListingState.PUBLISHED.name(), lot.state());
            assertEquals(1L, lot.version());
            Listing suspendedLotView = f.listings.suspendListing(SELLER, f.key(),
                    new ListingSuspendRequestDTO(lot.id(), "更新清仓图"));
            ClearanceLot suspendedLot = f.get(ClearanceLot.class, lot.id());
            assertEquals(ListingState.SUSPENDED.name(), suspendedLot.state());
            assertEquals(2L, suspendedLot.version());
            assertEquals(suspendedLot.toListing(), suspendedLotView);
            assertEquals(suspendedLot.toListing(), f.get(Listing.class, lot.id()));
        }
    }
}
